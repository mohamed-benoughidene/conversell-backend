import { v } from 'convex/values';
import { internalMutation, mutation, query } from './_generated/server';
import { internal } from './_generated/api';

export const getConfig = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const config = await ctx.db
      .query('retentionConfigs')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();

    if (!config) return null;

    return {
      retentionDays: config.retentionDays,
      updatedAt: config.updatedAt,
    };
  },
});

export const updateConfig = mutation({
  args: {
    storeId: v.string(),
    retentionDays: v.number(),
  },
  handler: async (ctx, args) => {
    if (args.retentionDays < 30 || args.retentionDays > 365) {
      throw new Error('retentionDays must be between 30 and 365');
    }

    const existing = await ctx.db
      .query('retentionConfigs')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();

    const data = {
      storeId: args.storeId,
      retentionDays: args.retentionDays,
      updatedAt: Date.now(),
    };

    if (existing) {
      await ctx.db.patch(existing._id, data);
    } else {
      await ctx.db.insert('retentionConfigs', data);
    }

    return { success: true };
  },
});

async function deleteSessionAndRelated(ctx: any, session: any): Promise<void> {
  const messages = await ctx.db
    .query('messages')
    .withIndex('by_session', (q: any) => q.eq('sessionId', session.sessionId))
    .collect();

  for (const msg of messages) {
    await ctx.db.delete(msg._id);
  }

  const attributions = await ctx.db
    .query('revenueAttributions')
    .withIndex('by_sessionId', (q: any) => q.eq('sessionId', session.sessionId))
    .collect();

  for (const attr of attributions) {
    await ctx.db.patch(attr._id, {
      status: 'anonymized' as const,
      sessionId: '',
      conversationId: '',
    });
  }

  await ctx.db.delete(session._id);
}

export const autoDeleteBatch = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? 100;
    const now = Date.now();
    let deleted = 0;

    const transientSessions = await ctx.db
      .query('sessions')
      .filter(q => q.eq(q.field('transient'), true))
      .collect();

    for (const session of transientSessions.slice(0, batchSize)) {
      await deleteSessionAndRelated(ctx, session);
      deleted++;
    }

    if (transientSessions.length >= batchSize) {
      await ctx.scheduler.runAfter(0, internal.retention.autoDeleteBatch, {
        batchSize,
      });
      return { deleted };
    }

    const configs = await ctx.db.query('retentionConfigs').collect();

    for (const config of configs) {
      const cutoff = now - config.retentionDays * 24 * 60 * 60 * 1000;

      const storeSessions = await ctx.db
        .query('sessions')
        .withIndex('by_storeId', q => q.eq('storeId', config.storeId))
        .collect();

      const expiredSessions = storeSessions
        .filter(s => s.createdAt < cutoff && s.transient !== true)
        .slice(0, batchSize);

      for (const session of expiredSessions) {
        await deleteSessionAndRelated(ctx, session);
        deleted++;
      }

      if (expiredSessions.length >= batchSize) {
        await ctx.scheduler.runAfter(0, internal.retention.autoDeleteBatch, {
          batchSize,
        });
        break;
      }
    }

    return { deleted };
  },
});
