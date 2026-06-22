import { v } from 'convex/values';
import { internalMutation, mutation, query, action } from './_generated/server';
import { api, internal } from './_generated/api';
import { paginationOptsValidator } from 'convex/server';

export const insertMessage = internalMutation({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
    role: v.union(v.literal('visitor'), v.literal('agent')),
    content: v.string(),
    timestamp: v.number(),
    intent: v.optional(v.union(v.literal('buying_signal'), v.literal('neutral_browse'), v.literal('disqualifier'))),
    thought: v.optional(v.string()),
    persona: v.optional(v.union(v.literal('active'), v.literal('neutral'), v.literal('passive'))),
    action: v.optional(v.union(v.literal('prob_preference'), v.literal('prob_category'), v.literal('suggestion'), v.literal('objection_handle'), v.literal('topic_transition'))),
    qualificationStage: v.optional(v.union(v.literal('icebreaker'), v.literal('preference_discovery'), v.literal('constraint_id'), v.literal('recommendation'), v.literal('objection_handling'), v.literal('commitment_building'), v.literal('disqualified'))),
    language: v.optional(v.string()),
    originalContent: v.optional(v.string()),
    policyCheck: v.optional(v.object({ passed: v.boolean(), violations: v.array(v.string()) })),
    uncertaintyReasons: v.optional(v.array(v.string())),
    hasUncertainty: v.optional(v.boolean()),
    ragChunks: v.optional(v.array(v.object({ content: v.string(), similarity: v.float64(), contentType: v.string() }))),
    productCards: v.optional(
      v.array(v.object({
        productId: v.string(),
        name: v.string(),
        price: v.string(),
        salePrice: v.optional(v.string()),
        image: v.string(),
        permalink: v.string(),
        stockStatus: v.string(),
        averageRating: v.optional(v.float64()),
        ratingCount: v.optional(v.number()),
        variants: v.array(v.object({
          label: v.string(),
          options: v.array(v.string()),
        })),
        attributes: v.record(v.string(), v.string()),
      })),
    ),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert('messages', args);
  },
});

export const listBySession = query({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const { sessionId, paginationOpts } = args;
    const result = await ctx.db
      .query('messages')
      .withIndex('by_session', q => q.eq('sessionId', sessionId))
      .order('asc')
      .paginate(paginationOpts);

    return {
      ...result,
      page: result.page.map(msg => ({
        ...msg,
        flagged: msg.flagged,
        correctionEntryId: msg.correctionEntryId,
        correctionType: msg.correctionType,
        uncertaintyReasons: msg.uncertaintyReasons,
        ragChunks: msg.ragChunks,
      })),
    };
  },
});

export const listSessions = query({
  args: {
    storeId: v.string(),
    paginationOpts: paginationOptsValidator,
    filters: v.optional(v.object({
      dateFrom: v.optional(v.number()),
      dateTo: v.optional(v.number()),
      state: v.optional(v.union(v.literal('idle'), v.literal('probing'), v.literal('active'), v.literal('paused'), v.literal('dismissed'), v.literal('resolved'))),
      leadScoreMin: v.optional(v.number()),
      leadScoreMax: v.optional(v.number()),
      flaggedOnly: v.optional(v.boolean()),
      uncertainOnly: v.optional(v.boolean()),
    })),
  },
  handler: async (ctx, args) => {
    const { storeId, paginationOpts, filters } = args;

    const state = filters?.state;
    const dateFrom = filters?.dateFrom;
    const dateTo = filters?.dateTo;

    const dateFromVal = dateFrom ?? 0;
    const dateToVal = dateTo ?? 9e15;

    let sessions;
    if (state) {
      sessions = await ctx.db
        .query('sessions')
        .withIndex('by_storeId_state_createdAt', q =>
          q.eq('storeId', storeId).eq('state', state).gte('createdAt', dateFromVal).lte('createdAt', dateToVal)
        )
        .order('desc')
        .paginate(paginationOpts);
    } else {
      sessions = await ctx.db
        .query('sessions')
        .withIndex('by_storeId_createdAt', q =>
          q.eq('storeId', storeId).gte('createdAt', dateFromVal).lte('createdAt', dateToVal)
        )
        .order('desc')
        .paginate(paginationOpts);
    }

    const enriched = sessions.page.map((s) => {
      const outcome = s.orderId ? 'converted' as const
        : s.state === 'resolved' ? 'resolved' as const
        : s.state === 'dismissed' ? 'dismissed' as const
        : s.state as 'idle' | 'probing' | 'paused' | 'active';

      return {
        _id: s._id,
        sessionId: s.sessionId,
        conversationNumber: s.conversationNumber ?? 0,
        state: s.state,
        createdAt: s.createdAt,
        lastSeen: s.lastSeen,
        leadScore: s.leadScore,
        messageCount: s.messageCount ?? (s.messages?.length ?? 0),
        outcome,
        hasFlaggedMessages: s.hasFlaggedMessages ?? false,
        hasUncertainMessages: s.hasUncertainMessages ?? false,
      };
    });

    let filtered = enriched;

    if (filters) {
      const { leadScoreMin, leadScoreMax, flaggedOnly, uncertainOnly } = filters;
      if (leadScoreMin !== undefined) filtered = filtered.filter(s => (s.leadScore?.total ?? 0) >= leadScoreMin);
      if (leadScoreMax !== undefined) filtered = filtered.filter(s => (s.leadScore?.total ?? 0) <= leadScoreMax);
      if (flaggedOnly) filtered = filtered.filter(s => s.hasFlaggedMessages);
      if (uncertainOnly) filtered = filtered.filter(s => s.hasUncertainMessages);
    }

    return {
      ...sessions,
      page: filtered,
    };
  },
});

export const searchTranscripts = query({
  args: {
    storeId: v.string(),
    keyword: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const { storeId, keyword } = args;
    const messages = await ctx.db
      .query('messages')
      .withIndex('by_storeId_timestamp', q => q.eq('storeId', storeId))
      .order('desc')
      .take(200);

    const matchingSessionIds = new Map<string, { matchCount: number; firstMatchTimestamp: number }>();

    for (const msg of messages) {
      if (msg.content.toLowerCase().includes(keyword.toLowerCase())) {
        const existing = matchingSessionIds.get(msg.sessionId);
        if (existing) {
          existing.matchCount++;
          if (msg.timestamp < existing.firstMatchTimestamp) {
            existing.firstMatchTimestamp = msg.timestamp;
          }
        } else {
          matchingSessionIds.set(msg.sessionId, { matchCount: 1, firstMatchTimestamp: msg.timestamp });
        }
      }
    }

    const matchingIds = Array.from(matchingSessionIds.keys());
    const sessions = await Promise.all(
      matchingIds.map(sessionId =>
        ctx.db
          .query('sessions')
          .withIndex('by_sessionId', q => q.eq('sessionId', sessionId))
          .first()
      )
    );

    const sessionMap = new Map<string, { state: string; createdAt: number; leadScore?: { total: number; classification: string } }>();
    for (const s of sessions) {
      if (!s) continue;
      sessionMap.set(s.sessionId, {
        state: s.state,
        createdAt: s.createdAt,
        leadScore: s.leadScore ? { total: s.leadScore.total, classification: s.leadScore.classification } : undefined,
      });
    }

    const sessionData = Array.from(matchingSessionIds.entries()).map(([sessionId, info]) => {
      const session = sessionMap.get(sessionId);
      return {
        sessionId,
        matchCount: info.matchCount,
        firstMatchTimestamp: info.firstMatchTimestamp,
        session: session ?? { state: 'unknown', createdAt: 0, leadScore: undefined },
      };
    });

    return sessionData;
  },
});

export const exportTranscriptCsv = action({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const messages = await ctx.runQuery(api.messages.listBySession, {
      sessionId: args.sessionId,
      storeId: args.storeId,
        paginationOpts: { numItems: 500, cursor: null },
    });

    const rows = ['timestamp,role,content,intent'];
    for (const msg of messages.page) {
      const timestamp = new Date(msg.timestamp).toISOString();
      const sanitized = msg.content.replace(/^\s+/, '').replace(/^[=+\-@]/, "'$&");
      const content = `"${sanitized.replace(/"/g, '""')}"`;
      const intent = msg.intent || '';
      rows.push(`${timestamp},${msg.role},${content},${intent}`);
    }

    return rows.join('\n');
  },
});

export const flagMessage = mutation({
  args: {
    messageId: v.id('messages'),
    storeId: v.string(),
    correction: v.optional(v.object({
      type: v.union(v.literal('qa'), v.literal('objection')),
      question: v.optional(v.string()),
      answer: v.optional(v.string()),
      objection: v.optional(v.string()),
      triggerPhrases: v.optional(v.array(v.string())),
      responseTemplate: v.optional(v.string()),
      tags: v.optional(v.array(v.string())),
    })),
  },
  handler: async (ctx, args): Promise<{ success: boolean; correctionEntryId: string | undefined; regressionTestId: string | undefined }> => {
    const msg = await ctx.db.get(args.messageId);
    if (!msg || msg.storeId !== args.storeId) {
      throw new Error('Message not found or access denied');
    }

    let correctionEntryId: string | undefined;
    let correctionType: 'qa' | 'objection' | undefined;

    if (args.correction) {
      if (args.correction.type === 'qa') {
        if (!args.correction.question || !args.correction.answer) {
          throw new Error('Question and answer required for Q&A correction');
        }
        const result: { qaId: string } = await ctx.runMutation(internal.qa.upsertQAPair, {
          storeId: args.storeId,
          question: args.correction.question,
          answer: args.correction.answer,
          source: 'transcript_review',
          approvedBy: 'store_owner',
        });
        correctionEntryId = result.qaId;
        correctionType = 'qa';
      } else {
        if (!args.correction.objection || !args.correction.responseTemplate) {
          throw new Error('Objection text and response template required for objection correction');
        }
        const result = await ctx.runMutation(internal.objections.upsertObjection, {
          storeId: args.storeId,
          objection: args.correction.objection,
          triggerPhrases: args.correction.triggerPhrases ?? [],
          responseTemplate: args.correction.responseTemplate,
          tags: args.correction.tags ?? [],
          variables: {},
        });
        correctionEntryId = result.objectionId;
        correctionType = 'objection';
      }
    }

    await ctx.db.patch(args.messageId, {
      flagged: true,
      ...(correctionEntryId ? { correctionEntryId, correctionType } : {}),
    });

    const sessionForFlag = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', msg.sessionId))
      .first();
    if (sessionForFlag && !sessionForFlag.hasFlaggedMessages) {
      await ctx.db.patch(sessionForFlag._id, { hasFlaggedMessages: true });
    }

    let regressionTestId: string | undefined;
    if (correctionEntryId && correctionType) {
      const session = await ctx.db
        .query('sessions')
        .withIndex('by_sessionId', q => q.eq('sessionId', msg.sessionId))
        .first();

      const visitorMsg = session?.messages
        ? [...session.messages].reverse().find(m => m.role === 'visitor')
        : null;

      const precedingMsg = await ctx.db
        .query('messages')
        .withIndex('by_session', q => q.eq('sessionId', msg.sessionId))
        .filter(q => q.lte(q.field('timestamp'), msg.timestamp))
        .filter(q => q.eq(q.field('role'), 'visitor'))
        .order('desc')
        .first();

      const originalText = precedingMsg?.content || visitorMsg?.content || '';
      if (originalText) {
        const hb = await ctx.db
          .query('sessionHeartbeats')
          .withIndex('by_sessionId', q => q.eq('sessionId', msg.sessionId))
          .first();
        const result: { testId: string } = await ctx.runMutation(internal.regressionTests.autoGenerate, {
          storeId: args.storeId,
          messageId: args.messageId,
          correctionEntryId,
          correctionType,
          originalVisitorMessage: originalText,
          sessionContext: {
            sessionId: msg.sessionId,
            pageUrl: hb?.pageUrl ?? session?.pageUrl,
            productViews: session?.productViews,
          },
        });
        regressionTestId = result.testId;
      }
    }

    return {
      success: true,
      correctionEntryId,
      regressionTestId,
    };
  },
});

export const listUncertainSessions = query({
  args: {
    storeId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const uncertainMessages = await ctx.db
      .query('messages')
      .withIndex('by_storeId_hasUncertainty', q => q.eq('storeId', args.storeId).eq('hasUncertainty', true))
      .collect();
    const bySession = new Map<string, { count: number; reasons: Map<string, number>; createdAt: number; leadScore?: any }>();

    for (const msg of uncertainMessages) {
      const existing = bySession.get(msg.sessionId) || { count: 0, reasons: new Map(), createdAt: 0, leadScore: undefined };
      existing.count++;
      if (msg.uncertaintyReasons) {
        for (const reason of msg.uncertaintyReasons) {
          existing.reasons.set(reason, (existing.reasons.get(reason) || 0) + 1);
        }
      }
      if (msg.timestamp > existing.createdAt) {
        existing.createdAt = msg.timestamp;
      }
      bySession.set(msg.sessionId, existing);
    }

    const sessionIds = Array.from(bySession.keys());
    const sessions = await Promise.all(
      sessionIds.map(async (sid) => {
        const session = await ctx.db
          .query('sessions')
          .withIndex('by_sessionId', q => q.eq('sessionId', sid))
          .first();
        return { sessionId: sid, session };
      })
    );

    const page = sessions.map(({ sessionId, session }) => {
      const data = bySession.get(sessionId)!;
      const sortedReasons = Array.from(data.reasons.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([r]) => r);
      return {
        sessionId,
        conversationNumber: session?.conversationNumber ?? 0,
        createdAt: data.createdAt,
        uncertainMessageCount: data.count,
        topReasons: sortedReasons,
        leadScore: session?.leadScore,
      };
    });

    page.sort((a, b) => b.createdAt - a.createdAt);

    return {
      page,
      isDone: true,
      continueCursor: '',
    };
  },
});

export const migrateMessages = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    cursor: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? 20;
    const sessions = await ctx.db.query('sessions').collect();
    let migrated = 0;
    let processed = 0;

    for (const session of sessions) {
      const embeddedMessages = (session as any).messages as Array<{
        role: 'visitor' | 'agent';
        content: string;
        timestamp: number;
        thought?: string;
        intent?: string;
        action?: string;
        qualificationStage?: string;
        persona?: string;
        language?: string;
        originalContent?: string;
        policyCheck?: { passed: boolean; violations: string[] };
      }> | undefined;

      if (!embeddedMessages || embeddedMessages.length === 0) continue;

      for (const msg of embeddedMessages) {
        if (processed >= batchSize) {
          await ctx.scheduler.runAfter(0, internal.messages.migrateMessages, {
            batchSize,
            cursor: args.cursor ?? 0,
          });
          return { migrated };
        }

        const existing = await ctx.db
          .query('messages')
          .withIndex('by_session', q => q.eq('sessionId', session.sessionId))
          .filter(q => q.eq(q.field('timestamp'), msg.timestamp))
          .filter(q => q.eq(q.field('role'), msg.role))
          .first();

        processed++;
        if (existing) continue;

        await ctx.db.insert('messages', {
          sessionId: session.sessionId,
          storeId: session.storeId,
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp,
          intent: msg.intent as any,
          thought: msg.thought,
          action: msg.action as any,
          qualificationStage: msg.qualificationStage as any,
          persona: msg.persona as any,
          language: msg.language,
          originalContent: msg.originalContent,
          policyCheck: msg.policyCheck,
        });
        migrated++;
      }
    }

    return { migrated };
  },
});
