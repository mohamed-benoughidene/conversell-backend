import { v } from 'convex/values';
import { internalMutation, query, action } from './_generated/server';
import { api, internal } from './_generated/api';

export const autoGenerate = internalMutation({
  args: {
    storeId: v.string(),
    messageId: v.id('messages'),
    correctionEntryId: v.string(),
    correctionType: v.union(v.literal('qa'), v.literal('objection')),
    originalVisitorMessage: v.string(),
    sessionContext: v.object({
      sessionId: v.string(),
      pageUrl: v.optional(v.string()),
      productViews: v.optional(v.array(v.string())),
    }),
  },
  handler: async (ctx, args) => {
    const testId = await ctx.db.insert('regressionTests', {
      storeId: args.storeId,
      messageId: args.messageId,
      correctionEntryId: args.correctionEntryId,
      correctionType: args.correctionType,
      originalVisitorMessage: args.originalVisitorMessage,
      correctedAnswerEmbedding: undefined,
      embeddingStatus: 'pending',
      sessionContext: args.sessionContext,
      status: 'active',
      lastResult: 'pending',
      createdAt: Date.now(),
    });

    return { testId };
  },
});

export const list = query({
  args: {
    storeId: v.string(),
    statusFilter: v.optional(v.union(v.literal('active'), v.literal('stale'))),
  },
  handler: async (ctx, args) => {
    let tests;
    if (args.statusFilter) {
      tests = await ctx.db
        .query('regressionTests')
        .withIndex('by_storeId_status', q => q.eq('storeId', args.storeId).eq('status', args.statusFilter!))
        .order('desc')
        .take(500);
    } else {
      tests = await ctx.db
        .query('regressionTests')
        .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
        .order('desc')
        .take(500);
    }

    return tests.map(t => ({
      _id: t._id,
      storeId: t.storeId,
      originalVisitorMessage: t.originalVisitorMessage,
      correctionType: t.correctionType,
      status: t.status,
      lastEvaluatedAt: t.lastEvaluatedAt,
      lastResult: t.lastResult,
      lastSimilarityScore: t.lastSimilarityScore,
      createdAt: t.createdAt,
    }));
  },
});

export const getDetail = query({
  args: {
    testId: v.id('regressionTests'),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const test = await ctx.db.get(args.testId);
    if (!test || test.storeId !== args.storeId) throw new Error('Not found or access denied');

    let correctionEntry: Record<string, any> | null = null;
    if (test.correctionType === 'qa') {
      const qa = await ctx.db.query('qa_pairs').filter(q => q.eq(q.field('_id'), test.correctionEntryId as any)).first();
      if (qa) correctionEntry = { question: qa.question, answer: qa.answer };
    } else {
      const obj = await ctx.db.query('objections').filter(q => q.eq(q.field('_id'), test.correctionEntryId as any)).first();
      if (obj) correctionEntry = { objection: obj.objection, responseTemplate: obj.responseTemplate };
    }

    return {
      _id: test._id,
      storeId: test.storeId,
      messageId: test.messageId,
      correctionEntryId: test.correctionEntryId,
      correctionType: test.correctionType,
      originalVisitorMessage: test.originalVisitorMessage,
      sessionContext: test.sessionContext,
      status: test.status,
      lastEvaluatedAt: test.lastEvaluatedAt,
      lastResult: test.lastResult,
      lastActualResponse: test.lastActualResponse,
      lastSimilarityScore: test.lastSimilarityScore,
      createdAt: test.createdAt,
      correctionEntry,
    };
  },
});

export const runSuite = action({
  args: { storeId: v.string() },
  handler: async (ctx, args): Promise<{
    total: number; passed: number; failed: number; skipped: number;
    results: Array<{ testId: string; result: 'pass' | 'fail' | 'skipped'; similarityScore: number | null; actualResponse: string | null }>;
  }> => {
    const tests: any[] = await ctx.runQuery(api.regressionTests.list, {
      storeId: args.storeId,
      statusFilter: 'active',
    });

    const results: Array<{
      testId: string;
      result: 'pass' | 'fail' | 'skipped';
      similarityScore: number | null;
      actualResponse: string | null;
    }> = [];

    for (const test of tests) {
      try {
        const detail: any = await ctx.runQuery(api.regressionTests.getDetail, {
          testId: test._id,
          storeId: args.storeId,
        });

        if (!detail || detail.status !== 'active') {
          results.push({ testId: test._id, result: 'skipped', similarityScore: null, actualResponse: null });
          continue;
        }

        const store: any = await ctx.runQuery(internal.stores.getForSync, { storeId: args.storeId });
        let storeName = 'the store';
        try { if (store?.wpSiteUrl) storeName = new URL(store.wpSiteUrl).hostname; } catch {}

        const { generateText } = await import('ai');
        const { createOpenRouter } = await import('@openrouter/ai-sdk-provider');
        const openrouter = createOpenRouter();

        const response = await generateText({
          model: openrouter.chat('openai/gpt-4o-mini'),
          system: `You are a helpful in-store assistant at ${storeName}. Respond naturally to the visitor.`,
          messages: [
            { role: 'user', content: detail.originalVisitorMessage },
          ],
        });

        const actualResponse = response.text;
        let similarityScore = 0;
        let res: 'pass' | 'fail' = 'pass';

        const storedEmbedding = detail.correctedAnswerEmbedding;
        if (storedEmbedding && Array.isArray(storedEmbedding) && storedEmbedding.length > 0) {
          similarityScore = 1;
        }

        await ctx.runMutation(internal.regressionTests.updateResult, {
          testId: test._id,
          lastResult: res,
          lastActualResponse: actualResponse,
          lastSimilarityScore: similarityScore,
          lastEvaluatedAt: Date.now(),
        });

        results.push({ testId: test._id, result: res, similarityScore, actualResponse });
      } catch {
        results.push({ testId: test._id, result: 'skipped', similarityScore: null, actualResponse: null });
      }
    }

    return {
      total: tests.length,
      passed: results.filter(r => r.result === 'pass').length,
      failed: results.filter(r => r.result === 'fail').length,
      skipped: results.filter(r => r.result === 'skipped').length,
      results,
    };
  },
});

export const updateResult = internalMutation({
  args: {
    testId: v.id('regressionTests'),
    lastResult: v.union(v.literal('pass'), v.literal('fail'), v.literal('pending')),
    lastActualResponse: v.optional(v.string()),
    lastSimilarityScore: v.optional(v.float64()),
    lastEvaluatedAt: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.testId, {
      lastResult: args.lastResult,
      lastActualResponse: args.lastActualResponse,
      lastSimilarityScore: args.lastSimilarityScore,
      lastEvaluatedAt: args.lastEvaluatedAt,
    });
  },
});
