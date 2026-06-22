/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const rateLimiterSchema = defineSchema({
  rateLimits: defineTable({
    name: v.string(),
    key: v.optional(v.string()),
    shard: v.number(),
    value: v.number(),
    ts: v.number(),
  }).index('name', ['name', 'key', 'shard']),
});

const modules = import.meta.glob('./**/*.ts');
const rateLimiterModules = import.meta.glob('../node_modules/@convex-dev/rate-limiter/dist/component/**/*.js');

describe('Sync Retry', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  describe('setSyncStatus', () => {
    it('stores lastSyncError when sync fails', async () => {
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          storeId: 'test-store-1',
          wpSiteUrl: 'https://example.com',
          ownerEmail: 'test@example.com',
          apiKeyEncrypted: '',
          apiKeyStatus: 'unvalidated',
          status: 'active',
          syncStatus: 'never_synced',
          subscriptionTier: 'free',
          subscriptionStatus: 'active',
          conversationsThisMonth: 0,
          conversationMonth: '2026-05',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      await t.mutation(internal.products.setSyncStatus, {
        storeId: 'test-store-1',
        syncStatus: 'sync_failed',
        error: 'WooCommerce API error: 401',
      });

      const store = await t.run(async (ctx) => {
        return ctx.db.query('stores').withIndex('by_storeId', q => q.eq('storeId', 'test-store-1')).first();
      });

      expect(store!.syncStatus).toBe('sync_failed');
      expect(store!.lastSyncError).toBe('WooCommerce API error: 401');
    });

    it('clears lastSyncError on successful sync', async () => {
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          storeId: 'test-store-2',
          wpSiteUrl: 'https://example.com',
          ownerEmail: 'test@example.com',
          apiKeyEncrypted: '',
          apiKeyStatus: 'unvalidated',
          status: 'active',
          syncStatus: 'sync_failed',
          lastSyncError: 'previous error',
          subscriptionTier: 'free',
          subscriptionStatus: 'active',
          conversationsThisMonth: 0,
          conversationMonth: '2026-05',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      await t.mutation(internal.products.setSyncStatus, {
        storeId: 'test-store-2',
        syncStatus: 'synced',
      });

      const store = await t.run(async (ctx) => {
        return ctx.db.query('stores').withIndex('by_storeId', q => q.eq('storeId', 'test-store-2')).first();
      });

      expect(store!.syncStatus).toBe('synced');
      expect(store!.lastSyncError).toBeUndefined();
    });
  });

  describe('retrySync', () => {
    it('returns error when store does not exist', async () => {
      await expect(
        t.action(api.products.retrySync, { storeId: 'nonexistent' })
      ).rejects.toThrow('Store not found');
    });

    it('returns already_syncing when sync is in progress', async () => {
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          storeId: 'test-store-3',
          wpSiteUrl: 'https://example.com',
          ownerEmail: 'test@example.com',
          apiKeyEncrypted: '',
          apiKeyStatus: 'unvalidated',
          status: 'active',
          syncStatus: 'syncing',
          subscriptionTier: 'free',
          subscriptionStatus: 'active',
          conversationsThisMonth: 0,
          conversationMonth: '2026-05',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      const result = await t.action(api.products.retrySync, { storeId: 'test-store-3' });
      expect(result).toEqual({ status: 'already_syncing' });
    });

    it('schedules retry on first failure and leaves status as syncing', async () => {
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          storeId: 'test-store-4',
          wpSiteUrl: 'https://example.com',
          ownerEmail: 'test@example.com',
          apiKeyEncrypted: '',
          apiKeyStatus: 'unvalidated',
          status: 'active',
          syncStatus: 'sync_failed',
          lastSyncError: 'old error',
          subscriptionTier: 'free',
          subscriptionStatus: 'active',
          conversationsThisMonth: 0,
          conversationMonth: '2026-05',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      const result = await t.action(api.products.retrySync, { storeId: 'test-store-4' });

      expect(result.status).toBe('retry_scheduled');

      const store = await t.run(async (ctx) => {
        return ctx.db.query('stores').withIndex('by_storeId', q => q.eq('storeId', 'test-store-4')).first();
      });

      expect(store!.syncStatus).toBe('syncing');
      expect(store!.lastSyncError).toBeUndefined();
    });
  });

  describe('syncAll retryCount', () => {
    it('returns retry_scheduled on first failure (retryCount=0)', async () => {
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          storeId: 'test-store-6',
          wpSiteUrl: 'https://example.com',
          ownerEmail: 'test@example.com',
          apiKeyEncrypted: '',
          apiKeyStatus: 'unvalidated',
          status: 'active',
          syncStatus: 'never_synced',
          subscriptionTier: 'free',
          subscriptionStatus: 'active',
          conversationsThisMonth: 0,
          conversationMonth: '2026-05',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      const result = await t.action(api.products.syncAll, { storeId: 'test-store-6', retryCount: 0 });

      expect(result.status).toBe('retry_scheduled');

      const store = await t.run(async (ctx) => {
        return ctx.db.query('stores').withIndex('by_storeId', q => q.eq('storeId', 'test-store-6')).first();
      });

      expect(store!.syncStatus).toBe('syncing');
      expect(store!.lastSyncError).toBeUndefined();
    });

    it('sets sync_failed and persists error on retry failure (retryCount=1)', async () => {
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          storeId: 'test-store-7',
          wpSiteUrl: 'https://example.com',
          ownerEmail: 'test@example.com',
          apiKeyEncrypted: '',
          apiKeyStatus: 'unvalidated',
          status: 'active',
          syncStatus: 'syncing',
          subscriptionTier: 'free',
          subscriptionStatus: 'active',
          conversationsThisMonth: 0,
          conversationMonth: '2026-05',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      const result = await t.action(api.products.syncAll, { storeId: 'test-store-7', retryCount: 1 });

      expect(result.status).toBe('sync_failed');
      expect(result.error).toBeTruthy();

      const store = await t.run(async (ctx) => {
        return ctx.db.query('stores').withIndex('by_storeId', q => q.eq('storeId', 'test-store-7')).first();
      });

      expect(store!.syncStatus).toBe('sync_failed');
      expect(store!.lastSyncError).toBeTruthy();
    });

    it('behaves the same when retryCount is absent (undefined) as retryCount=0', async () => {
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          storeId: 'test-store-8',
          wpSiteUrl: 'https://example.com',
          ownerEmail: 'test@example.com',
          apiKeyEncrypted: '',
          apiKeyStatus: 'unvalidated',
          status: 'active',
          syncStatus: 'never_synced',
          subscriptionTier: 'free',
          subscriptionStatus: 'active',
          conversationsThisMonth: 0,
          conversationMonth: '2026-05',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      const result = await t.action(api.products.syncAll, { storeId: 'test-store-8' });

      expect(result.status).toBe('retry_scheduled');

      const store = await t.run(async (ctx) => {
        return ctx.db.query('stores').withIndex('by_storeId', q => q.eq('storeId', 'test-store-8')).first();
      });

      expect(store!.syncStatus).toBe('syncing');
      expect(store!.lastSyncError).toBeUndefined();
    });
  });

  describe('getStoreStatus', () => {
    it('includes lastSyncError in response', async () => {
      await t.run(async (ctx) => {
        await ctx.db.insert('stores', {
          storeId: 'test-store-5',
          wpSiteUrl: 'https://example.com',
          ownerEmail: 'test@example.com',
          apiKeyEncrypted: '',
          apiKeyStatus: 'unvalidated',
          status: 'active',
          syncStatus: 'sync_failed',
          lastSyncError: 'Connection refused',
          subscriptionTier: 'free',
          subscriptionStatus: 'active',
          conversationsThisMonth: 0,
          conversationMonth: '2026-05',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      const status = await t.query(api.stores.getStoreStatus, { storeId: 'test-store-5' });
      expect(status!.lastSyncError).toBe('Connection refused');
    });
  });
});
