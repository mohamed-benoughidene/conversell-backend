import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { internal } from './_generated/api';

export const backfillSessionSignals = internalMutation({
  args: {},
  handler: async (ctx) => {
    const sessions = await ctx.db.query('sessions').collect();
    let migrated = 0;

    for (const session of sessions) {
      if (session.messageCount === undefined && session.messages) {
        await ctx.db.patch(session._id, {
          messageCount: session.messages.length,
          hasUncertainMessages: session.messages.some((m: any) => m.hasUncertainty === true),
        });
      }

      const embeddedSignals = (session as any).signals as Record<string, any> | undefined;
      if (!embeddedSignals || Object.keys(embeddedSignals).length === 0) continue;

      for (const [signalType, entry] of Object.entries(embeddedSignals)) {
        if (!entry || typeof entry !== 'object') continue;

        const existing = await ctx.db
          .query('sessionSignals')
          .withIndex('by_sessionId_signalType', q => q.eq('sessionId', session.sessionId).eq('signalType', signalType))
          .first();

        if (existing) continue;

        await ctx.db.insert('sessionSignals', {
          sessionId: session.sessionId,
          storeId: session.storeId,
          signalType,
          firstFiredAt: entry.firstFiredAt ?? 0,
          lastFiredAt: entry.lastFiredAt ?? 0,
          count: entry.count ?? 1,
          probeTriggered: entry.probeTriggered ?? false,
          ...(entry.stale !== undefined ? { stale: entry.stale } : {}),
          ...(entry.pageContext !== undefined ? { pageContext: entry.pageContext } : {}),
        });
        migrated++;
      }
    }

    return { migrated };
  },
});

export const backfillTierFields = internalMutation({
  args: {},
  handler: async (ctx) => {
    const stores = await ctx.db.query('stores').collect();
    let migrated = 0;

    for (const store of stores) {
      const patch: Record<string, any> = {};

      if (store.hasUsedTrial === undefined) {
        patch.hasUsedTrial = false;
      }
      if (store.emailSent80Percent === undefined) {
        patch.emailSent80Percent = false;
      }
      if (store.emailSent100Percent === undefined) {
        patch.emailSent100Percent = false;
      }
      if (store.conversationMonth === undefined) {
        patch.conversationMonth = new Date().toISOString().slice(0, 7);
        patch.conversationsThisMonth = 0;
      }

      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(store._id, patch);
        migrated++;
      }
    }

    return { migrated };
  },
});

export const backfillConversationNumbers = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? 20;
    const stores = await ctx.db.query('stores').collect();

    for (const store of stores) {
      const counter = await ctx.db
        .query('sessionCounters')
        .withIndex('by_storeId', q => q.eq('storeId', store.storeId))
        .first();

      let nextNumber = counter?.nextNumber ?? 1;

      const sessions = await ctx.db
        .query('sessions')
        .withIndex('by_storeId', q => q.eq('storeId', store.storeId))
        .order('asc')
        .take(2000);

      const unnumbered = sessions
        .filter(s => s.conversationNumber === undefined)
        .slice(0, batchSize);

      if (unnumbered.length === 0) continue;

      for (let i = 0; i < unnumbered.length; i++) {
        await ctx.db.patch(unnumbered[i]._id, {
          conversationNumber: nextNumber + i,
        });
      }

      const newNext = nextNumber + unnumbered.length;
      if (counter) {
        await ctx.db.patch(counter._id, { nextNumber: newNext });
      } else {
        await ctx.db.insert('sessionCounters', {
          storeId: store.storeId,
          nextNumber: newNext,
        });
      }

      const remaining = sessions.filter(s => s.conversationNumber === undefined).length - batchSize;
      if (remaining > 0 || unnumbered.length >= batchSize) {
        await ctx.scheduler.runAfter(0, internal.migrations.backfillConversationNumbers, {
          batchSize,
        });
        return { processed: unnumbered.length, remaining: true };
      }
    }

    return { processed: 0, remaining: false };
  },
});


