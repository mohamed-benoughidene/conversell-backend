import { cronJobs } from 'convex/server';
import { api, internal } from './_generated/api';
import { internalAction, internalMutation } from './_generated/server';

const crons = cronJobs();

crons.interval('auto-dismiss-probes', { seconds: 60 }, internal.sessions.autoDismissProbes, {});

crons.interval('cleanup-expired-tokens', { hours: 1 }, internal.stores.cleanupExpiredTokens);

crons.interval('reset-monthly-counters', { hours: 1 }, internal.stores.resetMonthlyCounters);

crons.interval('cleanup-rate-limits', { hours: 1 }, internal.webhooks.cleanupRateLimits);

crons.interval('cleanup-old-leads', { hours: 24 }, internal.crons.cleanupLeads, {});

crons.interval('memory-audit', { hours: 24 }, internal.crons.auditMemories, {});

crons.interval('retry-failed-rag-sync', { minutes: 10 }, internal.rag.sync.retryFailedSync, {});

crons.interval('evaluate-monitoring-alerts', { minutes: 10 }, internal.monitoring.evaluateAlerts, {});

crons.interval('sync-cost-snapshots', { minutes: 10 }, internal.monitoring.syncCostSnapshots, {});

crons.interval('auto-delete-sessions', { hours: 24 }, internal.retention.autoDeleteBatch, {});

crons.interval('compute-dashboard-metrics', { minutes: 10 }, internal.dashboardMetrics.computeSnapshots, {});

crons.interval('aggregate-embedding-health', { minutes: 10 }, internal.crons.updateAllEmbeddingHealth, {});

crons.interval('sync-all-products', { hours: 1 }, internal.crons.syncAllProducts, {});

export default crons;

const RETENTION_DAYS = 90;

export const cleanupLeads = internalMutation({
  args: {},
  handler: async (ctx) => {
    const lead = await ctx.db.query('leads').first();
    if (!lead) return { removed: 0 };
    const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const leads = await ctx.db.query('leads').collect();
    let removed = 0;
    for (const lead of leads) {
      if (lead.createdAt < cutoff) {
        await ctx.db.delete(lead._id);
        removed++;
      }
    }
    return { removed };
  },
});

export const syncAllProducts = internalAction({
  handler: async (ctx) => {
    const stores = await ctx.runQuery(internal.stores.listActiveStores);
    if (stores.length === 0) return;
    for (const store of stores) {
      try {
        await ctx.runAction(api.products.syncAll, { storeId: store.storeId });
      } catch (e: any) {
        console.error(`[Cron] Failed to sync products for store ${store.storeId}: ${e.message}`);
      }
    }
  },
});

export const auditMemories = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const memory = await ctx.db.query('memories').first();
    if (!memory) return { expired: 0 };
    const allMemories = await ctx.db.query('memories').collect();
    let expired = 0;
    for (const memory of allMemories) {
      const expiresAt = memory.timestamp + memory.ttl * 1000;
      if (expiresAt <= now) {
        await ctx.db.insert('auditLogs', {
          memoryId: memory._id,
          storeId: memory.storeId,
          discrepancyType: 'expired',
          claimedValue: memory.content.slice(0, 200),
          sourceContext: `ttl: ${memory.ttl}s, created: ${new Date(memory.timestamp).toISOString()}, expired: ${new Date(expiresAt).toISOString()}`,
          flaggedAt: now,
        });
        await ctx.db.delete(memory._id);
        expired++;
      }
    }
    return { expired };
  },
});

const RAG_SYNC_TABLES = ['products', 'policies', 'qa_pairs', 'objections'] as const;

export const updateAllEmbeddingHealth = internalAction({
  args: {},
  handler: async (ctx) => {
    const hasActive = await ctx.runQuery(internal.stores.hasActiveStores);
    if (!hasActive) return;
    const stores = await ctx.runQuery(internal.monitoring.listAllStores);
    for (const store of stores) {
      let totalSuccess = 0;
      let totalFailed = 0;
      for (const table of RAG_SYNC_TABLES) {
        const docs = await ctx.runQuery(internal.rag.sync.getSyncsByStatus, {
          table,
          storeId: store.storeId,
        });
        for (const doc of docs) {
          if (doc.ragSyncStatus === 'synced') totalSuccess++;
          else if (doc.ragSyncStatus === 'failed') totalFailed++;
        }
      }
      await ctx.runMutation(internal.rag.health.updateEmbeddingHealth, {
        storeId: store.storeId,
        successCount: totalSuccess,
        failureCount: totalFailed,
        apiReachable: true,
      });
    }
  },
});
