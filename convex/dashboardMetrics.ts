import { v } from 'convex/values';
import { internalAction, internalMutation, internalQuery, query } from './_generated/server';
import { internal } from './_generated/api';

export const computeSnapshots = internalAction({
  args: {},
  handler: async (ctx) => {
    const hasActive = await ctx.runQuery(internal.stores.hasActiveStores);
    if (!hasActive) return;
    const allStores = await ctx.runQuery(internal.monitoring.listAllStores);
    const windowEnd = Date.now();
    const windowStart = windowEnd - 10 * 60 * 1000;

    const BATCH_SIZE = 10;
    for (let i = 0; i < allStores.length; i += BATCH_SIZE) {
      const batch = allStores.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map(async (store) => {
        const sessions = await ctx.runQuery(internal.dashboardMetrics.getSessionsForStore, {
          storeId: store.storeId,
          windowStart,
          windowEnd,
        });

        if (sessions.length === 0) return;

        const totalSessions = sessions.length;
        const engagedSessions = sessions.filter(s => {
          const msgs = (s as any).messages || [];
          return msgs.some((m: any) => m.role === 'visitor');
        }).length;
        const engagementRate = totalSessions > 0 ? engagedSessions / totalSessions : 0;

        const turnLengths = sessions.map(s => {
          const msgs = (s as any).messages || [];
          return Math.floor(msgs.length / 2);
        });
        const avgTurnLength = turnLengths.length > 0
          ? turnLengths.reduce((a: number, b: number) => a + b, 0) / turnLengths.length
          : 0;

        const dropOffDistribution: Record<string, number> = {};
        for (const len of turnLengths) {
          const key = String(len);
          dropOffDistribution[key] = (dropOffDistribution[key] || 0) + 1;
        }

        const embeddingHealth = await ctx.runQuery(internal.monitoring.getActiveAlertByType, {
          alertType: 'high_unanswered_rate',
          storeId: store.storeId,
        });

        const ragHealthStatus = embeddingHealth ? 'yellow' : 'green';

        const attributions = await ctx.runQuery(internal.dashboardMetrics.getAttributionsForStore, {
          storeId: store.storeId,
          windowStart,
          windowEnd,
        });
        const totalAttributedRevenue = attributions.reduce((sum: number, a: any) => sum + a.orderTotal, 0);

        const objectionHandlingSessions = sessions.filter(s => s.currentStage === 'objection_handling');
        const successfulObjections = objectionHandlingSessions.filter(s => {
          const msgs = (s as any).messages || [];
          const firstObjectionIdx = msgs.findIndex((m: any) => m.qualificationStage === 'objection_handling' || m.action === 'objection_handle');
          if (firstObjectionIdx === -1) return false;
          return msgs.slice(firstObjectionIdx + 1).some((m: any) => m.role === 'visitor');
        }).length;
        const objectionSuccessRate = objectionHandlingSessions.length > 0
          ? successfulObjections / objectionHandlingSessions.length
          : 0;

        const exitIntentSessions = sessions.filter(s => (s as any).signals?.exitIntent?.count > 0);
        const recoveredSessions = exitIntentSessions.filter(s => s.state === 'active' || s.state === 'resolved').length;
        const recoveryRate = exitIntentSessions.length > 0
          ? recoveredSessions / exitIntentSessions.length
          : 0;

        let unansweredCount = 0;
        let totalVisitorMessages = 0;
        for (const session of sessions) {
          const msgs = (session as any).messages || [];
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].role === 'visitor') {
              totalVisitorMessages++;
              if (i === msgs.length - 1 || msgs[i + 1].role !== 'agent') {
                unansweredCount++;
              }
            }
          }
        }
        const unansweredRate = totalVisitorMessages > 0
          ? unansweredCount / totalVisitorMessages
          : 0;

        const sessionsWithAi = sessions.filter(s => (s as any).messages?.some((m: any) => m.role === 'agent'));
        const sessionsWithoutAi = sessions.filter(s => !(s as any).messages?.some((m: any) => m.role === 'agent'));
        const aovWithAi = sessionsWithAi.length > 0
          ? sessionsWithAi.filter(s => s.orderId).length / sessionsWithAi.length
          : 0;
        const aovWithoutAi = sessionsWithoutAi.length > 0
          ? sessionsWithoutAi.filter(s => s.orderId).length / sessionsWithoutAi.length
          : 0;
        const aovUplift = (sessionsWithAi.length > 0 && sessionsWithoutAi.length > 0)
          ? (aovWithAi / aovWithoutAi) - 1
          : null;

        const interactions = await ctx.runQuery(
          internal.dashboardMetrics.getCardInteractionsForStore,
          { storeId: store.storeId, windowStart, windowEnd }
        );
        const productCardImpressions = interactions.filter((i: any) => i.action === 'card_impression').length;
        const productCardClicks = interactions.filter(
          (i: any) => i.action === 'card_tap' || i.action === 'view_product_click'
        ).length;
        const productCardClickRate = productCardImpressions > 0
          ? productCardClicks / productCardImpressions
          : 0;

        const now = Date.now();
        await ctx.runMutation(internal.dashboardMetrics.upsertSnapshot, {
          storeId: store.storeId,
          windowStart,
          windowEnd,
          engagementRate,
          avgTurnLength,
          objectionSuccessRate,
          dropOffDistribution: JSON.stringify(dropOffDistribution),
          recoveryRate,
          unansweredRate,
          unfaithfulClaimRate: 0,
          totalSessions,
          totalAttributedRevenue,
          ragHealthStatus,
          computedAt: now,
          aovUplift,
          productCardImpressions,
          productCardClicks,
          productCardClickRate,
        });
      }));
    }
  },
});

export const upsertSnapshot = internalMutation({
  args: {
    storeId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    engagementRate: v.number(),
    avgTurnLength: v.number(),
    objectionSuccessRate: v.number(),
    dropOffDistribution: v.string(),
    recoveryRate: v.number(),
    unansweredRate: v.number(),
    unfaithfulClaimRate: v.number(),
    totalSessions: v.number(),
    totalAttributedRevenue: v.number(),
    ragHealthStatus: v.union(v.literal('green'), v.literal('yellow'), v.literal('red')),
    computedAt: v.number(),
    aovUplift: v.optional(v.union(v.number(), v.null())),
    productCardImpressions: v.optional(v.number()),
    productCardClicks: v.optional(v.number()),
    productCardClickRate: v.optional(v.float64()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('metricSnapshots')
      .withIndex('by_storeId_windowStart', q => q.eq('storeId', args.storeId).eq('windowStart', args.windowStart))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, args);
    } else {
      await ctx.db.insert('metricSnapshots', args);
    }
  },
});

export const getCardInteractionsForStore = internalQuery({
  args: {
    storeId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
  },
  handler: async (ctx, args) => {
    const interactions = await ctx.db
      .query('productCardInteractions')
      .withIndex('by_storeId', (q) => q.eq('storeId', args.storeId))
      .collect();

    return interactions.filter(
      (i) => i.timestamp >= args.windowStart && i.timestamp <= args.windowEnd
    );
  },
});

export const getSessionsForStore = internalQuery({
  args: {
    storeId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
  },
  handler: async (ctx, args) => {
    return ctx.db
      .query('sessions')
      .withIndex('by_storeId_createdAt', q =>
        q.eq('storeId', args.storeId).gte('createdAt', args.windowStart).lte('createdAt', args.windowEnd)
      )
      .collect();
  },
});

export const getAttributionsForStore = internalQuery({
  args: {
    storeId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
  },
  handler: async (ctx, args) => {
    return ctx.db
      .query('revenueAttributions')
      .withIndex('by_storeId_status_timestamp', q =>
        q.eq('storeId', args.storeId)
         .eq('status', 'attributed')
         .gte('attributionTimestamp', args.windowStart)
         .lte('attributionTimestamp', args.windowEnd)
      )
      .collect();
  },
});

export const getLatestSnapshot = query({
  args: {
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const snapshot = await ctx.db
      .query('metricSnapshots')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .order('desc')
      .first();

    if (!snapshot) return null;

    const embeddingHealth = await ctx.db
      .query('embeddingHealth')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();

    const ragHealthDetails = embeddingHealth
      ? {
          lastSweepAt: embeddingHealth.lastSweepAt,
          successRate: embeddingHealth.successCount + embeddingHealth.failureCount > 0
            ? embeddingHealth.successCount / (embeddingHealth.successCount + embeddingHealth.failureCount)
            : 1,
          totalEmbeddedDocuments: embeddingHealth.successCount,
        }
      : { lastSweepAt: 0, successRate: 0, totalEmbeddedDocuments: 0 };

    return {
      engagementRate: snapshot.engagementRate,
      avgTurnLength: snapshot.avgTurnLength,
      objectionSuccessRate: snapshot.objectionSuccessRate,
      dropOffDistribution: JSON.parse(snapshot.dropOffDistribution),
      recoveryRate: snapshot.recoveryRate,
      unansweredRate: snapshot.unansweredRate,
      unfaithfulClaimRate: snapshot.unfaithfulClaimRate,
      totalSessions: snapshot.totalSessions,
      totalAttributedRevenue: snapshot.totalAttributedRevenue,
      ragHealthStatus: snapshot.ragHealthStatus as 'green' | 'yellow' | 'red',
      ragHealthDetails,
      computedAt: snapshot.computedAt,
      aovUplift: 'aovUplift' in snapshot ? snapshot.aovUplift : null,
      productCardImpressions: snapshot.productCardImpressions,
      productCardClicks: snapshot.productCardClicks,
      productCardClickRate: snapshot.productCardClickRate,
    };
  },
});

export const getSparklineData = query({
  args: {
    storeId: v.string(),
    dateFrom: v.number(),
    dateTo: v.number(),
  },
  handler: async (ctx, args) => {
    const snapshots = await ctx.db
      .query('metricSnapshots')
      .withIndex('by_storeId_computedAt', q =>
        q.eq('storeId', args.storeId).gte('computedAt', args.dateFrom).lte('computedAt', args.dateTo)
      )
      .order('asc')
      .collect();

    return snapshots.map(s => ({
      date: s.computedAt,
      engagementRate: s.engagementRate,
      avgTurnLength: s.avgTurnLength,
      objectionSuccessRate: s.objectionSuccessRate,
      recoveryRate: s.recoveryRate,
      unansweredRate: s.unansweredRate,
      totalAttributedRevenue: s.totalAttributedRevenue,
      totalSessions: s.totalSessions,
    }));
  },
});

export const getPeriodComparison = query({
  args: {
    storeId: v.string(),
    dateFrom: v.number(),
    dateTo: v.number(),
  },
  handler: async (ctx, args) => {
    const periodLength = args.dateTo - args.dateFrom;
    const priorDateFrom = args.dateFrom - periodLength;
    const priorDateTo = args.dateFrom;

    const [currentSnapshots, priorSnapshots] = await Promise.all([
      ctx.db
        .query('metricSnapshots')
        .withIndex('by_storeId_computedAt', q =>
          q.eq('storeId', args.storeId).gte('computedAt', args.dateFrom).lte('computedAt', args.dateTo)
        )
        .order('desc')
        .collect(),
      ctx.db
        .query('metricSnapshots')
        .withIndex('by_storeId_computedAt', q =>
          q.eq('storeId', args.storeId).gte('computedAt', priorDateFrom).lte('computedAt', priorDateTo)
        )
        .order('desc')
        .collect(),
    ]);

    const aggregate = (snapshots: typeof currentSnapshots) => {
      if (snapshots.length === 0) return null;
      return {
        engagementRate: snapshots.reduce((s, n) => s + n.engagementRate, 0) / snapshots.length,
        avgTurnLength: snapshots.reduce((s, n) => s + n.avgTurnLength, 0) / snapshots.length,
        objectionSuccessRate: snapshots.reduce((s, n) => s + n.objectionSuccessRate, 0) / snapshots.length,
        recoveryRate: snapshots.reduce((s, n) => s + n.recoveryRate, 0) / snapshots.length,
        unansweredRate: snapshots.reduce((s, n) => s + n.unansweredRate, 0) / snapshots.length,
        totalAttributedRevenue: snapshots.reduce((s, n) => s + n.totalAttributedRevenue, 0),
        totalSessions: snapshots.reduce((s, n) => s + n.totalSessions, 0),
      };
    };

    return {
      current: aggregate(currentSnapshots),
      prior: aggregate(priorSnapshots),
    };
  },
});
