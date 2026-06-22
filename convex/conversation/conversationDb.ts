import { v } from 'convex/values';
import { internalMutation } from '../_generated/server';
import { internal } from '../_generated/api';
import { validateTransition } from '../stateMachine';

export const storeLeadScore = internalMutation({
  args: {
    sessionId: v.string(),
    leadScore: v.object({
      total: v.number(),
      needClarity: v.number(),
      budgetFit: v.number(),
      timelineUrgency: v.number(),
      authorityLevel: v.number(),
      engagementScore: v.number(),
      classification: v.union(v.literal('hot'), v.literal('warm'), v.literal('cold')),
    }),
    currentStage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!session) throw new Error(`Session not found: ${args.sessionId}`);
    const patch: Record<string, any> = { leadScore: args.leadScore };
    if (args.currentStage) patch.currentStage = args.currentStage;
    await ctx.db.patch(session._id, patch);
  },
});

export const storeMessage = internalMutation({
  args: {
    sessionId: v.string(),
    message: v.object({
      role: v.union(v.literal('visitor'), v.literal('agent')),
      content: v.string(),
      thought: v.optional(v.string()),
      intent: v.optional(v.union(
        v.literal('buying_signal'),
        v.literal('neutral_browse'),
        v.literal('disqualifier'),
      )),
      action: v.optional(v.union(
        v.literal('prob_preference'),
        v.literal('prob_category'),
        v.literal('suggestion'),
        v.literal('objection_handle'),
        v.literal('topic_transition'),
      )),
      qualificationStage: v.optional(v.union(
        v.literal('icebreaker'),
        v.literal('preference_discovery'),
        v.literal('constraint_id'),
        v.literal('recommendation'),
        v.literal('objection_handling'),
        v.literal('commitment_building'),
        v.literal('disqualified'),
      )),
      persona: v.optional(v.union(
        v.literal('active'),
        v.literal('neutral'),
        v.literal('passive'),
      )),
      decisionStyle: v.optional(v.union(
        v.literal('rational'),
        v.literal('dependent'),
        v.literal('intuitive'),
      )),
      persuasionTechnique: v.optional(v.array(v.string())),
      language: v.optional(v.string()),
      originalContent: v.optional(v.string()),
      policyCheck: v.optional(v.object({
        passed: v.boolean(),
        violations: v.array(v.string()),
      })),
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
      timestamp: v.number(),
    }),
  },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!session) throw new Error(`Session not found: ${args.sessionId}`);

    const { uncertaintyReasons: _, hasUncertainty: __, ragChunks: ___, ...sessionMsg } = args.message;
    const messages = [...(session.messages || []), sessionMsg].slice(-10);
    const patch: Record<string, any> = { messages, messageCount: (session.messageCount ?? 0) + 1 };
    if (args.message.qualificationStage) {
      patch.currentStage = args.message.qualificationStage;
    }
    if (args.message.hasUncertainty) {
      patch.hasUncertainMessages = true;
    }
    await ctx.db.patch(session._id, patch);

    await ctx.db.insert('messages', {
      sessionId: args.sessionId,
      storeId: session.storeId,
      role: args.message.role,
      content: args.message.content,
      timestamp: args.message.timestamp,
      intent: args.message.intent,
      thought: args.message.thought,
      persona: args.message.persona,
      decisionStyle: args.message.decisionStyle,
      persuasionTechnique: args.message.persuasionTechnique,
      action: args.message.action,
      qualificationStage: args.message.qualificationStage,
      language: args.message.language,
      originalContent: args.message.originalContent,
      policyCheck: args.message.policyCheck,
      uncertaintyReasons: args.message.uncertaintyReasons,
      hasUncertainty: args.message.hasUncertainty,
      ragChunks: args.message.ragChunks,
      productCards: args.message.productCards,
    });
  },
});

export const saveAgentTurn = internalMutation({
  args: {
    sessionId: v.string(),
    message: v.object({
      role: v.union(v.literal('visitor'), v.literal('agent')),
      content: v.string(),
      thought: v.optional(v.string()),
      intent: v.optional(v.union(
        v.literal('buying_signal'),
        v.literal('neutral_browse'),
        v.literal('disqualifier'),
      )),
      action: v.optional(v.union(
        v.literal('prob_preference'),
        v.literal('prob_category'),
        v.literal('suggestion'),
        v.literal('objection_handle'),
        v.literal('topic_transition'),
      )),
      qualificationStage: v.optional(v.union(
        v.literal('icebreaker'),
        v.literal('preference_discovery'),
        v.literal('constraint_id'),
        v.literal('recommendation'),
        v.literal('objection_handling'),
        v.literal('commitment_building'),
        v.literal('disqualified'),
      )),
      persona: v.optional(v.union(
        v.literal('active'),
        v.literal('neutral'),
        v.literal('passive'),
      )),
      decisionStyle: v.optional(v.union(
        v.literal('rational'),
        v.literal('dependent'),
        v.literal('intuitive'),
      )),
      persuasionTechnique: v.optional(v.array(v.string())),
      language: v.optional(v.string()),
      originalContent: v.optional(v.string()),
      policyCheck: v.optional(v.object({
        passed: v.boolean(),
        violations: v.array(v.string()),
      })),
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
      timestamp: v.number(),
    }),
    currentStage: v.optional(v.string()),
    stageHistory: v.optional(v.array(v.string())),
    leadScore: v.object({
      total: v.number(),
      needClarity: v.number(),
      budgetFit: v.number(),
      timelineUrgency: v.number(),
      authorityLevel: v.number(),
      engagementScore: v.number(),
      classification: v.union(v.literal('hot'), v.literal('warm'), v.literal('cold')),
    }),
  },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!session) throw new Error(`Session not found: ${args.sessionId}`);

    const { uncertaintyReasons: _, hasUncertainty: __, ragChunks: ___, ...sessionMsg } = args.message;
    const messages = [...(session.messages || []), sessionMsg].slice(-10);
    const patch: Record<string, any> = {
      messages,
      messageCount: (session.messageCount ?? 0) + 1,
      leadScore: args.leadScore,
    };
    if (args.currentStage !== undefined) {
      patch.currentStage = args.currentStage;
    }
    if (args.stageHistory !== undefined) {
      patch.stageHistory = args.stageHistory;
    }
    if (args.message.hasUncertainty) {
      patch.hasUncertainMessages = true;
    }
    await ctx.db.patch(session._id, patch);

    await ctx.db.insert('messages', {
      sessionId: args.sessionId,
      storeId: session.storeId,
      role: args.message.role,
      content: args.message.content,
      timestamp: args.message.timestamp,
      intent: args.message.intent,
      thought: args.message.thought,
      persona: args.message.persona,
      decisionStyle: args.message.decisionStyle,
      persuasionTechnique: args.message.persuasionTechnique,
      action: args.message.action,
      qualificationStage: args.message.qualificationStage,
      language: args.message.language,
      originalContent: args.message.originalContent,
      policyCheck: args.message.policyCheck,
      uncertaintyReasons: args.message.uncertaintyReasons,
      hasUncertainty: args.message.hasUncertainty,
      ragChunks: args.message.ragChunks,
      productCards: args.message.productCards,
    });
  },
});

export const storeProbeMessage = internalMutation({
  args: {
    sessionId: v.string(),
    probeMessage: v.string(),
    signalType: v.string(),
    probeTriggerReason: v.optional(v.object({
      chosenSignal: v.string(),
      evidenceScore: v.number(),
      contenders: v.array(v.object({
        signalType: v.string(),
        score: v.number(),
      })),
    })),
  },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!session) return;
    if (session.probeAlreadyFired) return;

    const signalKey = args.signalType.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const signalKeyCamel = signalKey.charAt(0).toLowerCase() + signalKey.slice(1);
    const now = Date.now();

    const existingSignal = await ctx.db
      .query('sessionSignals')
      .withIndex('by_sessionId_signalType', q => q.eq('sessionId', args.sessionId).eq('signalType', signalKeyCamel))
      .first();

    if (existingSignal) {
      await ctx.db.patch(existingSignal._id, { probeTriggered: true, lastFiredAt: now });
    } else {
      await ctx.db.insert('sessionSignals', {
        sessionId: args.sessionId,
        storeId: session.storeId,
        signalType: signalKeyCamel,
        firstFiredAt: now,
        lastFiredAt: now,
        count: 1,
        probeTriggered: true,
      });
    }

    const patch: Record<string, any> = {
      messages: [...(session.messages || []), {
        role: 'agent' as const,
        content: args.probeMessage,
        timestamp: now,
      }].slice(-10),
      messageCount: (session.messageCount ?? 0) + 1,
      state: 'probing',
      probeAlreadyFired: true,
    };
    if (args.probeTriggerReason) {
      patch.probeTriggerReason = args.probeTriggerReason;
    }

    validateTransition(session.state, 'probing');
    await ctx.db.patch(session._id, patch);

    await ctx.db.insert('messages', {
      sessionId: args.sessionId,
      storeId: session.storeId,
      role: 'agent',
      content: args.probeMessage,
      timestamp: now,
    });

    await ctx.scheduler.runAfter(60_000, internal.sessions.autoDismissSingleProbe, {
      sessionId: args.sessionId,
      scheduledAt: Date.now(),
    });
  },
});

export const clearPersuasionDisabled = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!session) return;
    await ctx.db.patch(session._id, { persuasionDisabled: false });
  },
});

export const setPersuasionDisabled = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!session) return;
    await ctx.db.patch(session._id, { persuasionDisabled: true });
  },
});
