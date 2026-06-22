import { describe, expect, it, beforeAll } from 'vitest';
import { convexTest } from 'convex-test';
import schema from './schema';
import { internal } from './_generated/api';

const modules = import.meta.glob('./**/*.ts');

const BASE_STORE = {
  storeId: 'guard-test',
  wpSiteUrl: 'https://guard-test.com',
  ownerEmail: 'guard@test.com',
  apiKeyEncrypted: '',
  apiKeyStatus: 'valid' as const,
  status: 'active' as const,
  syncStatus: 'synced' as const,
  subscriptionTier: 'starter' as const,
  subscriptionStatus: 'active' as const,
  conversationsThisMonth: 0,
  conversationMonth: '2026-06',
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

describe('Cron idle bail-out guards', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  describe('hasActiveStores', () => {
    it('returns false when no stores exist', async () => {
      const result = await t.query(internal.stores.hasActiveStores, {});
      expect(result).toBe(false);
    });

    it('returns false when only non-active stores exist', async () => {
      const storeId = 'guard-disconnected';
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          ...BASE_STORE,
          storeId,
          status: 'disconnected' as const,
        });
      });
      const result = await t.query(internal.stores.hasActiveStores, {});
      expect(result).toBe(false);
    });

    it('returns true when an active store exists', async () => {
      const storeId = 'guard-has-active';
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', { ...BASE_STORE, storeId });
      });
      const result = await t.query(internal.stores.hasActiveStores, {});
      expect(result).toBe(true);
    });
  });

  describe('autoDismissProbes', () => {
    it('returns { dismissed: 0 } when no probing sessions exist', async () => {
      const result = await t.mutation(internal.sessions.autoDismissProbes, {});
      expect(result).toEqual({ dismissed: 0 });
    });

    it('dismisses expired probing sessions when they exist', async () => {
      const storeId = 'guard-probe-dismiss';
      const now = Date.now();
      await t.run(async (ctx) => {
        await ctx.db.insert('sessions', {
          sessionId: 'probe-session-1',
          storeId,
          visitorCookie: 'guard-cookie-1',
          state: 'probing' as const,
          lastProbeSent: now - 120_000,
          createdAt: now - 300_000,
          lastSeen: now - 120_000,
          pageUrl: '/test',
          productViews: [],
        });
      });
      const result = await t.mutation(internal.sessions.autoDismissProbes, {});
      expect(result.dismissed).toBe(1);
    });
  });

  describe('cleanupLeads', () => {
    it('returns { removed: 0 } when no leads exist', async () => {
      const result = await t.mutation(internal.crons.cleanupLeads, {});
      expect(result).toEqual({ removed: 0 });
    });
  });

  describe('auditMemories', () => {
    it('returns { expired: 0 } when no memories exist', async () => {
      const result = await t.mutation(internal.crons.auditMemories, {});
      expect(result).toEqual({ expired: 0 });
    });
  });

  describe('syncAllProducts', () => {
    it('completes without error when no active stores exist', async () => {
      const result = await t.action(internal.crons.syncAllProducts, {});
      expect(result).toBeNull();
    });
  });

  describe('syncCostSnapshots', () => {
    it('completes without error when no active stores exist', async () => {
      const result = await t.action(internal.monitoring.syncCostSnapshots, {});
      expect(result).toBeNull();
    });
  });

  describe('computeSnapshots', () => {
    it('completes without error when no active stores exist', async () => {
      const result = await t.action(internal.dashboardMetrics.computeSnapshots, {});
      expect(result).toBeNull();
    });
  });

  describe('updateAllEmbeddingHealth', () => {
    it('completes without error when no active stores exist', async () => {
      const result = await t.action(internal.crons.updateAllEmbeddingHealth, {});
      expect(result).toBeNull();
    });
  });
});
