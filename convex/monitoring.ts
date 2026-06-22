import { v } from 'convex/values';
import { internalAction, internalMutation, internalQuery, query } from './_generated/server';
import { internal } from './_generated/api';
import { reportErrorToSentry } from './sentry';

function getLangfuseAuth(): { publicKey: string; secretKey: string; baseUrl: string } {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  const baseUrl = process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com';
  if (!publicKey || !secretKey) {
    throw new Error('LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY must be set');
  }
  return { publicKey, secretKey, baseUrl };
}

async function queryLangfuseMetrics(query: Record<string, unknown>): Promise<number | null> {
  const { publicKey, secretKey, baseUrl } = getLangfuseAuth();
  try {
    const response = await fetch(`${baseUrl}/api/public/metrics`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString('base64')}`,
      },
      body: JSON.stringify(query),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data;
  } catch {
    return null;
  }
}

export const upsertAlert = internalMutation({
  args: {
    alertType: v.union(
      v.literal('unfaithful_claim_rate'),
      v.literal('high_latency'),
      v.literal('high_unanswered_rate'),
    ),
    threshold: v.float64(),
    currentValue: v.float64(),
    windowStart: v.number(),
    windowEnd: v.number(),
    status: v.union(v.literal('active'), v.literal('resolved')),
    triggeredAt: v.number(),
    resolvedAt: v.optional(v.number()),
    affectedStores: v.optional(v.array(v.string())),
    severity: v.union(v.literal('warning'), v.literal('critical')),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert('alerts', args);
  },
});

export const resolveAlert = internalMutation({
  args: {
    alertId: v.id('alerts'),
    resolvedAt: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.alertId, { status: 'resolved', resolvedAt: args.resolvedAt });
  },
});

export const evaluateAlerts = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const windowEnd = now;
    const windowStart = now - 10 * 60 * 1000;

    const fromTimestamp = new Date(windowStart).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const toTimestamp = new Date(windowEnd).toISOString().replace(/\.\d{3}Z$/, 'Z');

    // Threshold 1: Unfaithful Claim Rate > 5%
    const unfaithfulCount = await queryLangfuseMetrics({
      view: 'observations',
      metrics: [{ measure: 'count', aggregation: 'count' }],
      filters: [
        { field: 'metadata.policyCheck.passed', operator: 'equals', value: 'false' },
        { field: 'type', operator: 'equals', value: 'GENERATION' },
        { field: 'startTime', operator: '>=', value: fromTimestamp },
        { field: 'startTime', operator: '<', value: toTimestamp },
      ],
      fromTimestamp,
      toTimestamp,
    });

    const totalCount = await queryLangfuseMetrics({
      view: 'observations',
      metrics: [{ measure: 'count', aggregation: 'count' }],
      filters: [
        { field: 'type', operator: 'equals', value: 'GENERATION' },
        { field: 'startTime', operator: '>=', value: fromTimestamp },
        { field: 'startTime', operator: '<', value: toTimestamp },
      ],
      fromTimestamp,
      toTimestamp,
    });

    if (unfaithfulCount !== null && totalCount !== null && totalCount > 0) {
      const rate = unfaithfulCount / totalCount;
      const existingAlerts = await ctx.runQuery(internal.monitoring.getActiveAlertByType, {
        alertType: 'unfaithful_claim_rate',
      });
      if (rate > 0.05 && !existingAlerts) {
        await ctx.runMutation(internal.monitoring.upsertAlert, {
          alertType: 'unfaithful_claim_rate',
          threshold: 0.05,
          currentValue: rate,
          windowStart,
          windowEnd,
          status: 'active',
          triggeredAt: now,
          severity: 'critical',
        });
      } else if (rate <= 0.05 && existingAlerts) {
        await ctx.runMutation(internal.monitoring.resolveAlert, {
          alertId: existingAlerts._id,
          resolvedAt: now,
        });
      }
    }

    // Threshold 2: p95 Latency > 5s
    const p95 = await queryLangfuseMetrics({
      view: 'observations',
      metrics: [{ measure: 'latency', aggregation: 'p95' }],
      filters: [
        { field: 'type', operator: 'equals', value: 'GENERATION' },
        { field: 'startTime', operator: '>=', value: fromTimestamp },
        { field: 'startTime', operator: '<', value: toTimestamp },
      ],
      fromTimestamp,
      toTimestamp,
    });

    if (p95 !== null) {
      const p95Ms = typeof p95 === 'number' ? p95 : 0;
      const existingAlerts = await ctx.runQuery(internal.monitoring.getActiveAlertByType, {
        alertType: 'high_latency',
      });
      if (p95Ms > 5000 && !existingAlerts) {
        await ctx.runMutation(internal.monitoring.upsertAlert, {
          alertType: 'high_latency',
          threshold: 5000,
          currentValue: p95Ms,
          windowStart,
          windowEnd,
          status: 'active',
          triggeredAt: now,
          severity: 'critical',
        });
      } else if (p95Ms <= 5000 && existingAlerts) {
        await ctx.runMutation(internal.monitoring.resolveAlert, {
          alertId: existingAlerts._id,
          resolvedAt: now,
        });
      }
    }

    // Threshold 3: Unanswered Rate > 15%
    try {
      const ratio = await ctx.runQuery(internal.monitoring.getUnansweredRate, {
        windowStart,
      });
      if (ratio !== null) {
        const existingAlerts = await ctx.runQuery(internal.monitoring.getActiveAlertByType, {
          alertType: 'high_unanswered_rate',
        });
        if (ratio > 0.15 && !existingAlerts) {
          await ctx.runMutation(internal.monitoring.upsertAlert, {
            alertType: 'high_unanswered_rate',
            threshold: 0.15,
            currentValue: ratio,
            windowStart,
            windowEnd,
            status: 'active',
            triggeredAt: now,
            severity: 'warning',
          });
        } else if (ratio <= 0.15 && existingAlerts) {
          await ctx.runMutation(internal.monitoring.resolveAlert, {
            alertId: existingAlerts._id,
            resolvedAt: now,
          });
        }
      }
    } catch (err: any) {
      reportErrorToSentry(err, {
        functionName: 'monitoring.evaluateAlerts.threshold3',
        handled: true,
      });
    }
  },
});

export const syncCostSnapshots = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const fromTimestamp = `${today}T00:00:00Z`;
    const windowStart = new Date(fromTimestamp).getTime();
    const windowEnd = now;

    const hasActive = await ctx.runQuery(internal.stores.hasActiveStores);
    if (!hasActive) return;
    const stores = await ctx.runQuery(internal.monitoring.listAllStores);
    const storeCosts = await ctx.runQuery(internal.monitoring.getStoreSessionCosts, {});

    for (const store of stores) {
      const storeId = store.storeId;
      const storeData = storeCosts.find(s => s.storeId === storeId);
      const totalCost = storeData?.totalCost ?? 0;
      const sessionCount = storeData?.sessionCount ?? 0;
      const llmCost = totalCost;
      const hasData = storeData !== undefined;

      const costSource: 'openrouter' | 'estimated' = hasData ? 'openrouter' : 'estimated';
      const estimatedCount = hasData ? 0 : sessionCount;
      const utilizationPercent = store.sessionBudgetLimit && store.sessionBudgetLimit > 0
        ? (totalCost / store.sessionBudgetLimit) * 100
        : undefined;

      await ctx.runMutation(internal.monitoring.upsertCostSnapshot, {
        storeId,
        windowStart,
        windowEnd,
        totalCost,
        llmCost,
        embeddingCost: 0,
        sessionCount,
        estimatedCount,
        budgetLimit: store.sessionBudgetLimit || undefined,
        utilizationPercent,
        costSource,
        syncedAt: now,
      });
    }
  },
});

export const upsertCostSnapshot = internalMutation({
  args: {
    storeId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    totalCost: v.float64(),
    llmCost: v.float64(),
    embeddingCost: v.float64(),
    sessionCount: v.number(),
    estimatedCount: v.number(),
    budgetLimit: v.optional(v.number()),
    utilizationPercent: v.optional(v.float64()),
    costSource: v.union(v.literal('openrouter'), v.literal('estimated')),
    syncedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('costSnapshots')
      .withIndex('by_storeId_windowStart', q => q.eq('storeId', args.storeId).eq('windowStart', args.windowStart))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, args);
    } else {
      await ctx.db.insert('costSnapshots', args);
    }
  },
});

export const getActiveAlertByType = internalQuery({
  args: {
    alertType: v.union(
      v.literal('unfaithful_claim_rate'),
      v.literal('high_latency'),
      v.literal('high_unanswered_rate'),
    ),
    storeId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const alert = await ctx.db
      .query('alerts')
      .withIndex('by_type_status', q => q.eq('alertType', args.alertType).eq('status', 'active'))
      .first();

    if (!alert || !args.storeId) return alert;
    if (alert.affectedStores && !alert.affectedStores.includes(args.storeId)) return null;

    return alert;
  },
});

export const getRagHealthStatus = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const health = await ctx.db
      .query('embeddingHealth')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();

    if (!health) {
      return { status: 'red' as const, lastSweepAt: 0, successRate: 0, totalEmbeddedDocuments: 0 };
    }

    const total = health.successCount + health.failureCount;
    const successRate = total > 0 ? health.successCount / total : 0;

    let status: 'green' | 'yellow' | 'red';
    if (successRate > 0.9) {
      status = 'green';
    } else if (successRate > 0.5) {
      status = 'yellow';
    } else {
      status = 'red';
    }

    return {
      status,
      lastSweepAt: health.lastSweepAt,
      successRate,
      totalEmbeddedDocuments: health.successCount,
    };
  },
});

export const getUnansweredRate = internalQuery({
  args: { windowStart: v.number() },
  handler: async (ctx, args) => {
    const probedSessions = await ctx.db
      .query('sessions')
      .withIndex('by_probeAlreadyFired_lastProbeSent', q =>
        q.eq('probeAlreadyFired', true).gte('lastProbeSent', args.windowStart)
      )
      .collect();
    if (probedSessions.length === 0) return null;

    const unanswered = probedSessions.filter(s => {
      if (s.state !== 'dismissed') return false;
      if (!s.messages || s.messages.length === 0) return false;
      const lastMsg = s.messages[s.messages.length - 1];
      return lastMsg.role === 'agent';
    });

    return unanswered.length / probedSessions.length;
  },
});

export const getActiveAlerts = internalQuery({
  args: {},
  handler: async (ctx) => {
    return ctx.db.query('alerts').collect();
  },
});

export const getActiveAlertCount = query({
  args: {},
  handler: async (ctx) => {
    const alerts = await ctx.db
      .query('alerts')
      .withIndex('by_status', q => q.eq('status', 'active'))
      .collect();
    return alerts.length;
  },
});

export const getCostData = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query('costSnapshots')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .order('desc')
      .collect();
  },
});

export const getCostSnapshots = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query('costSnapshots')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .collect();
  },
});

export const getStoreSessionCosts = internalQuery({
  args: {},
  handler: async (ctx) => {
    const stores = await ctx.db.query('stores').collect();
    return stores.map(s => ({
      storeId: s.storeId,
      totalCost: (s as any).totalAiCost ?? 0,
      sessionCount: (s as any).totalSessions ?? 0,
    }));
  },
});

export const listAllStores = internalQuery({
  args: {},
  handler: async (ctx) => {
    return ctx.db.query('stores').collect();
  },
});
