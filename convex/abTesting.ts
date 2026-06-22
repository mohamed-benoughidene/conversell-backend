import { v } from 'convex/values';
import { mutation, internalMutation, query, internalQuery } from './_generated/server';
import { twoProportionZTest } from './lib/abStats';

const BLOCKLIST_KEYWORDS = [
  'override', 'bypass', 'ignore policy', 'allow all', 'disable safety',
  'unlock', 'unrestrict',
];

const variantConfig = v.object({
  label: v.string(),
  systemPromptOverride: v.optional(v.string()),
  objectionStrategy: v.optional(v.string()),
  probeDelaySec: v.optional(v.number()),
});

export const createTest = mutation({
  args: {
    storeId: v.string(),
    name: v.string(),
    observationDays: v.optional(v.number()),
    variantA: variantConfig,
    variantB: variantConfig,
  },
  handler: async (ctx, args) => {
    const activeTest = await ctx.db
      .query('abTests')
      .withIndex('by_storeId_status', q => q.eq('storeId', args.storeId).eq('status', 'active'))
      .first();
    if (activeTest) throw new Error('An active test already exists for this store');

    for (const variant of [args.variantA, args.variantB]) {
      if (variant.systemPromptOverride) {
        const lower = variant.systemPromptOverride.toLowerCase();
        for (const kw of BLOCKLIST_KEYWORDS) {
          if (lower.includes(kw)) throw new Error('systemPromptOverride contains blocked keywords');
        }
      }
      if (variant.probeDelaySec !== undefined && (variant.probeDelaySec < 0 || variant.probeDelaySec > 300)) {
        throw new Error('probeDelaySec must be between 0 and 300');
      }
    }

    const observationDays = args.observationDays ?? 7;
    if (observationDays < 1 || observationDays > 90) {
      throw new Error('observationDays must be between 1 and 90');
    }

    const testId = await ctx.db.insert('abTests', {
      storeId: args.storeId,
      name: args.name,
      status: 'active',
      variantA: args.variantA,
      variantB: args.variantB,
      startedAt: Date.now(),
      observationDays,
      statsA: { totalSessions: 0, conversions: 0, engagedSessions: 0, probedSessions: 0 },
      statsB: { totalSessions: 0, conversions: 0, engagedSessions: 0, probedSessions: 0 },
    });

    return { testId };
  },
});

export const assignVariant = internalMutation({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
    testId: v.id('abTests'),
    variant: v.union(v.literal('A'), v.literal('B')),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('abVariantAssignments')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (existing) return { assignmentId: existing._id };

    const assignmentId = await ctx.db.insert('abVariantAssignments', {
      sessionId: args.sessionId,
      storeId: args.storeId,
      testId: args.testId,
      variant: args.variant,
      assignedAt: Date.now(),
    });

    const test = await ctx.db.get(args.testId);
    if (test) {
      const statsField = args.variant === 'A' ? 'statsA' : 'statsB';
      const current = test[statsField];
      await ctx.db.patch(args.testId, {
        [statsField]: { ...current, totalSessions: current.totalSessions + 1 },
      });
    }

    return { assignmentId };
  },
});

export const recordConversion = internalMutation({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const assignment = await ctx.db
      .query('abVariantAssignments')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!assignment) return { recorded: false };

    const test = await ctx.db.get(assignment.testId);
    if (!test || test.status !== 'active') return { recorded: false };

    const statsField = assignment.variant === 'A' ? 'statsA' : 'statsB';
    const current = test[statsField];
    await ctx.db.patch(test._id, {
      [statsField]: { ...current, conversions: current.conversions + 1 },
    });

    return { recorded: true };
  },
});

export const recordEngagement = internalMutation({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const assignment = await ctx.db
      .query('abVariantAssignments')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!assignment) return { recorded: false };

    const test = await ctx.db.get(assignment.testId);
    if (!test || test.status !== 'active') return { recorded: false };

    const statsField = assignment.variant === 'A' ? 'statsA' : 'statsB';
    const current = test[statsField];
    await ctx.db.patch(test._id, {
      [statsField]: { ...current, engagedSessions: current.engagedSessions + 1 },
    });

    return { recorded: true };
  },
});

export const concludeTest = mutation({
  args: {
    testId: v.id('abTests'),
    storeId: v.string(),
    winner: v.union(v.literal('A'), v.literal('B')),
  },
  handler: async (ctx, args) => {
    const test = await ctx.db.get(args.testId);
    if (!test || test.storeId !== args.storeId) throw new Error('Test not found or access denied');
    if (test.status !== 'active') throw new Error('Test is not active');

    const winnerConfig = args.winner === 'A' ? test.variantA : test.variantB;

    if (winnerConfig.systemPromptOverride) {
      const existing = await ctx.db
        .query('storeSettings')
        .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
        .first();
      if (existing) {
        await ctx.db.patch(existing._id, {
          personaTone: 'friendly',
          personaResponseLength: 'standard',
          updatedAt: Date.now(),
        });
      }
    }

    await ctx.db.patch(args.testId, {
      status: 'concluded',
      endedAt: Date.now(),
      winner: args.winner,
    });

    return { success: true };
  },
});

export const getVariantAssignment = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query('abVariantAssignments')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
  },
});

export const getTestById = internalQuery({
  args: { testId: v.id('abTests') },
  handler: async (ctx, args) => {
    return ctx.db.get(args.testId);
  },
});

export const cancelTest = mutation({
  args: {
    testId: v.id('abTests'),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const test = await ctx.db.get(args.testId);
    if (!test || test.storeId !== args.storeId) throw new Error('Test not found or access denied');
    if (test.status !== 'active') throw new Error('Test is not active');

    await ctx.db.patch(args.testId, {
      status: 'cancelled',
      endedAt: Date.now(),
    });

    return { success: true };
  },
});

export const getActiveTest = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const test = await ctx.db
      .query('abTests')
      .withIndex('by_storeId_status', q => q.eq('storeId', args.storeId).eq('status', 'active'))
      .first();
    if (!test) return null;

    return {
      _id: test._id,
      name: test.name,
      status: test.status,
      variantA: test.variantA,
      variantB: test.variantB,
      startedAt: test.startedAt,
      observationDays: test.observationDays,
      statsA: test.statsA,
      statsB: test.statsB,
    };
  },
});

export const getTestResults = query({
  args: {
    testId: v.id('abTests'),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const test = await ctx.db.get(args.testId);
    if (!test || test.storeId !== args.storeId) throw new Error('Test not found or access denied');

    const insufficientData = test.statsA.totalSessions < 30 || test.statsB.totalSessions < 30;

    const convRateA = test.statsA.totalSessions > 0 ? test.statsA.conversions / test.statsA.totalSessions : 0;
    const convRateB = test.statsB.totalSessions > 0 ? test.statsB.conversions / test.statsB.totalSessions : 0;

    const engRateA = test.statsA.probedSessions > 0 ? test.statsA.engagedSessions / test.statsA.probedSessions : 0;
    const engRateB = test.statsB.probedSessions > 0 ? test.statsB.engagedSessions / test.statsB.probedSessions : 0;

    const conversionAnalysis = insufficientData
      ? { variantA: convRateA, variantB: convRateB, lift: 0, pValue: 1, significant: false, zScore: 0 }
      : { variantA: convRateA, variantB: convRateB, ...twoProportionZTest(test.statsA.conversions, test.statsA.totalSessions, test.statsB.conversions, test.statsB.totalSessions) };

    const engagementAnalysis = insufficientData
      ? { variantA: engRateA, variantB: engRateB, lift: 0, pValue: 1, significant: false, zScore: 0 }
      : { variantA: engRateA, variantB: engRateB, ...twoProportionZTest(test.statsA.engagedSessions, test.statsA.probedSessions, test.statsB.engagedSessions, test.statsB.probedSessions) };

    let recommendation = 'Insufficient data to make a recommendation.';
    if (!insufficientData) {
      if (conversionAnalysis.significant) {
        recommendation = `Variant B shows significant conversion improvement (${(conversionAnalysis.lift * 100).toFixed(1)}% lift, p=${conversionAnalysis.pValue.toFixed(4)}).`;
      } else if (engagementAnalysis.significant) {
        recommendation = `Variant B shows significant engagement improvement (${(engagementAnalysis.lift * 100).toFixed(1)}% lift, p=${engagementAnalysis.pValue.toFixed(4)}).`;
      } else {
        recommendation = 'No statistically significant difference detected between variants.';
      }
    }

    return {
      test: {
        _id: test._id,
        storeId: test.storeId,
        name: test.name,
        status: test.status,
        variantA: test.variantA,
        variantB: test.variantB,
        startedAt: test.startedAt,
        endedAt: test.endedAt,
        observationDays: test.observationDays,
        winner: test.winner,
        statsA: test.statsA,
        statsB: test.statsB,
      },
      analysis: {
        conversionRate: conversionAnalysis,
        engagementRate: engagementAnalysis,
        insufficientData,
        recommendation,
      },
    };
  },
});

export const listTests = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const tests = await ctx.db
      .query('abTests')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .collect();

    return tests.map(t => ({
      _id: t._id,
      name: t.name,
      status: t.status,
      startedAt: t.startedAt,
      endedAt: t.endedAt,
      winner: t.winner,
      statsA: { totalSessions: t.statsA.totalSessions, conversions: t.statsA.conversions },
      statsB: { totalSessions: t.statsB.totalSessions, conversions: t.statsB.conversions },
    }));
  },
});
