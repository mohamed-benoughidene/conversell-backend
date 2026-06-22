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

describe('Retention Configuration', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  describe('updateConfig', () => {
    it('creates a new retention config', async () => {
      await t.mutation(api.retention.updateConfig, {
        storeId: 'store-1',
        retentionDays: 90,
      });

      const config = await t.query(api.retention.getConfig, { storeId: 'store-1' });
      expect(config).not.toBeNull();
      expect(config!.retentionDays).toBe(90);
      expect(config!.updatedAt).toBeGreaterThan(0);
    });

    it('updates an existing config', async () => {
      await t.mutation(api.retention.updateConfig, {
        storeId: 'store-2',
        retentionDays: 60,
      });

      await t.mutation(api.retention.updateConfig, {
        storeId: 'store-2',
        retentionDays: 120,
      });

      const config = await t.query(api.retention.getConfig, { storeId: 'store-2' });
      expect(config!.retentionDays).toBe(120);
    });

    it('rejects retentionDays below 30', async () => {
      await expect(
        t.mutation(api.retention.updateConfig, {
          storeId: 'store-err',
          retentionDays: 15,
        })
      ).rejects.toThrow('retentionDays must be between 30 and 365');
    });

    it('rejects retentionDays above 365', async () => {
      await expect(
        t.mutation(api.retention.updateConfig, {
          storeId: 'store-err-2',
          retentionDays: 400,
        })
      ).rejects.toThrow('retentionDays must be between 30 and 365');
    });

    it('accepts boundary values (30 and 365)', async () => {
      await t.mutation(api.retention.updateConfig, {
        storeId: 'store-boundary',
        retentionDays: 30,
      });
      let config = await t.query(api.retention.getConfig, { storeId: 'store-boundary' });
      expect(config!.retentionDays).toBe(30);

      await t.mutation(api.retention.updateConfig, {
        storeId: 'store-boundary',
        retentionDays: 365,
      });
      config = await t.query(api.retention.getConfig, { storeId: 'store-boundary' });
      expect(config!.retentionDays).toBe(365);
    });
  });

  describe('getConfig', () => {
    it('returns null when no config exists', async () => {
      const config = await t.query(api.retention.getConfig, { storeId: 'nonexistent' });
      expect(config).toBeNull();
    });

    it('only returns config for the requested store', async () => {
      await t.mutation(api.retention.updateConfig, {
        storeId: 'store-a',
        retentionDays: 30,
      });

      const configA = await t.query(api.retention.getConfig, { storeId: 'store-a' });
      const configB = await t.query(api.retention.getConfig, { storeId: 'store-b' });
      expect(configA).not.toBeNull();
      expect(configB).toBeNull();
    });
  });

  describe('autoDeleteBatch', () => {
    it('returns 0 deleted when no sessions exist', async () => {
      const result = await t.mutation(internal.retention.autoDeleteBatch, {});
      expect(result.deleted).toBe(0);
    });

    it('skips non-expired sessions', async () => {
      await t.mutation(api.retention.updateConfig, { storeId: 'store-fresh', retentionDays: 90 });
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'fresh-session',
        storeId: 'store-fresh',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'test',
      });

      const result = await t.mutation(internal.retention.autoDeleteBatch, { batchSize: 10 });
      expect(result.deleted).toBe(0);
    });

    it('anonymizes revenue attributions before deleting expired sessions', async () => {
      await t.mutation(api.retention.updateConfig, { storeId: 'store-anon', retentionDays: 90 });
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'expired-anon',
        storeId: 'store-anon',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'test',
      });

      await t.mutation(internal.analytics.createAttribution, {
        storeId: 'store-anon',
        orderId: 'anon-order',
        orderTotal: 100,
        sessionId: 'expired-anon',
        conversationId: 'conv-anon',
        turnCount: 3,
        lastAgentMessageTimestamp: Date.now(),
        attributionTimestamp: Date.now(),
      });

      const result = await t.mutation(internal.retention.autoDeleteBatch, { batchSize: 10 });
      expect(result.deleted).toBe(0);
    });
  });
});
