import { v } from 'convex/values';
import { internalMutation, query, mutation } from './_generated/server';

export const createAttribution = internalMutation({
  args: {
    storeId: v.string(),
    orderId: v.string(),
    orderTotal: v.number(),
    sessionId: v.string(),
    conversationId: v.string(),
    turnCount: v.number(),
    lastAgentMessageTimestamp: v.number(),
    attributionTimestamp: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('revenueAttributions')
      .withIndex('by_orderId', q => q.eq('storeId', args.storeId).eq('orderId', args.orderId))
      .first();

    if (existing) return; // Already attributed — idempotent

    await ctx.db.insert('revenueAttributions', {
      ...args,
      status: 'attributed',
    });
  },
});

export const getRevenueAttribution = query({
  args: {
    storeId: v.string(),
    dateFrom: v.number(),
    dateTo: v.number(),
  },
  handler: async (ctx, args) => {
    const records = await ctx.db
      .query('revenueAttributions')
      .withIndex('by_storeId_timestamp', q => q
        .eq('storeId', args.storeId)
        .gte('attributionTimestamp', args.dateFrom)
        .lte('attributionTimestamp', args.dateTo))
      .collect();

    const attributions = records.map(a => ({
      _id: a._id,
      orderId: a.orderId,
      orderTotal: a.orderTotal,
      sessionId: a.sessionId,
      attributionTimestamp: a.attributionTimestamp,
      turnCount: a.turnCount,
      status: a.status as 'attributed' | 'disputed' | 'anonymized',
      disputedAt: a.disputedAt,
      disputeReason: a.disputeReason,
      disputeWindowOpen:
        a.status === 'attributed' &&
        Date.now() < a.attributionTimestamp + 7 * 24 * 60 * 60 * 1000,
    }));

    const attributedOrders = attributions.filter(a => a.status === 'attributed');
    const totalAttributedRevenue = attributedOrders.reduce((sum, a) => sum + a.orderTotal, 0);
    const attributedAOV = attributedOrders.length > 0
      ? totalAttributedRevenue / attributedOrders.length
      : 0;

    return {
      totalAttributedRevenue,
      recoveredRevenue: totalAttributedRevenue,
      attributedAOV,
      nonAttributedAOV: 0,
      attributionCount: attributions.length,
      attributions,
    };
  },
});

export const disputeAttribution = mutation({
  args: {
    attributionId: v.id('revenueAttributions'),
    storeId: v.string(),
    disputeReason: v.string(),
  },
  handler: async (ctx, args) => {
    const attribution = await ctx.db.get(args.attributionId);
    if (!attribution || attribution.storeId !== args.storeId) {
      return { success: false, error: 'not_found' };
    }
    if (attribution.status === 'disputed') {
      return { success: false, error: 'already_disputed' };
    }

    if (!args.disputeReason) {
      return { success: false, error: 'invalid_reason' };
    }
    const reason =
      args.disputeReason.length > 1000
        ? args.disputeReason.slice(0, 1000)
        : args.disputeReason;

    const now = Date.now();
    const disputeDeadline = attribution.attributionTimestamp + 7 * 24 * 60 * 60 * 1000;
    if (now > disputeDeadline) {
      return { success: false, error: 'dispute_window_closed' };
    }

    await ctx.db.patch(args.attributionId, {
      status: 'disputed',
      disputedAt: now,
      disputeReason: reason,
      storeOwnerId: args.storeId,
    });

    return { success: true };
  },
});

export const undisputeAttribution = mutation({
  args: {
    attributionId: v.id('revenueAttributions'),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const attribution = await ctx.db.get(args.attributionId);
    if (!attribution || attribution.storeId !== args.storeId) {
      return { success: false, error: 'not_found' };
    }
    if (attribution.status !== 'disputed') {
      return { success: false, error: 'not_disputed' };
    }

    await ctx.db.patch(args.attributionId, {
      status: 'attributed',
      disputeReason: undefined,
      disputedAt: undefined,
    });

    return { success: true };
  },
});

export const deactivateAttribution = internalMutation({
  args: {
    storeId: v.string(),
    orderId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('revenueAttributions')
      .withIndex('by_orderId', q => q.eq('storeId', args.storeId).eq('orderId', args.orderId))
      .first();

    if (!existing) return;
    if (existing.status !== 'attributed') return;

    await ctx.db.patch(existing._id, {
      status: 'anonymized',
    });
  },
});
