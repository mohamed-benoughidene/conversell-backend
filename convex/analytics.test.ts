/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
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

describe('Revenue Attribution', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  let testCounter = 0;
  function uniqueStore(prefix = 'store'): string {
    testCounter++;
    return `${prefix}-${testCounter}`;
  }
  function uniqueSession(prefix = 'session'): string {
    testCounter++;
    return `${prefix}-${testCounter}`;
  }

  describe('createAttribution', () => {
    it('creates an attributed revenue record', async () => {
      const storeId = uniqueStore('store');

      await t.mutation(internal.analytics.createAttribution, {
        storeId,
        orderId: 'order-123',
        orderTotal: 99.99,
        sessionId: uniqueSession(),
        conversationId: 'conv-1',
        turnCount: 5,
        lastAgentMessageTimestamp: Date.now(),
        attributionTimestamp: Date.now(),
      });

      const result = await t.query(api.analytics.getRevenueAttribution, {
        storeId,
        dateFrom: 0,
        dateTo: Date.now() + 10000,
      });

      expect(result.attributionCount).toBe(1);
      expect(result.attributions[0].orderId).toBe('order-123');
      expect(result.attributions[0].orderTotal).toBe(99.99);
      expect(result.attributions[0].status).toBe('attributed');
      expect(result.totalAttributedRevenue).toBe(99.99);
    });

    it('creates multiple attributions', async () => {
      const storeId = uniqueStore('store');

      await t.mutation(internal.analytics.createAttribution, {
        storeId,
        orderId: 'order-a',
        orderTotal: 50,
        sessionId: uniqueSession(),
        conversationId: 'conv-a',
        turnCount: 3,
        lastAgentMessageTimestamp: Date.now(),
        attributionTimestamp: Date.now(),
      });

      await t.mutation(internal.analytics.createAttribution, {
        storeId,
        orderId: 'order-b',
        orderTotal: 150,
        sessionId: uniqueSession(),
        conversationId: 'conv-b',
        turnCount: 8,
        lastAgentMessageTimestamp: Date.now(),
        attributionTimestamp: Date.now(),
      });

      const result = await t.query(api.analytics.getRevenueAttribution, {
        storeId,
        dateFrom: 0,
        dateTo: Date.now() + 10000,
      });

      expect(result.attributionCount).toBe(2);
      expect(result.totalAttributedRevenue).toBe(200);
      expect(result.attributedAOV).toBe(100);
    });

    it('respects store isolation', async () => {
      const storeA = uniqueStore('iso');
      const storeB = uniqueStore('iso');

      await t.mutation(internal.analytics.createAttribution, {
        storeId: storeA,
        orderId: 'abc',
        orderTotal: 100,
        sessionId: uniqueSession(),
        conversationId: 'c-a',
        turnCount: 1,
        lastAgentMessageTimestamp: Date.now(),
        attributionTimestamp: Date.now(),
      });

      const resultA = await t.query(api.analytics.getRevenueAttribution, {
        storeId: storeA, dateFrom: 0, dateTo: Date.now() + 10000,
      });
      const resultB = await t.query(api.analytics.getRevenueAttribution, {
        storeId: storeB, dateFrom: 0, dateTo: Date.now() + 10000,
      });

      expect(resultA.attributionCount).toBe(1);
      expect(resultB.attributionCount).toBe(0);
    });

    it('filters by date range', async () => {
      const storeId = uniqueStore('store');
      const recentTime = Date.now();

      await t.mutation(internal.analytics.createAttribution, {
        storeId, orderId: 'old', orderTotal: 10,
        sessionId: uniqueSession(), conversationId: 'c-old',
        turnCount: 1, lastAgentMessageTimestamp: recentTime - 1000000,
        attributionTimestamp: recentTime - 1000000,
      });

      await t.mutation(internal.analytics.createAttribution, {
        storeId, orderId: 'recent', orderTotal: 20,
        sessionId: uniqueSession(), conversationId: 'c-recent',
        turnCount: 1, lastAgentMessageTimestamp: recentTime,
        attributionTimestamp: recentTime,
      });

      const recentOnly = await t.query(api.analytics.getRevenueAttribution, {
        storeId,
        dateFrom: recentTime - 1000,
        dateTo: recentTime + 1000,
      });

      expect(recentOnly.attributionCount).toBe(1);
      expect(recentOnly.attributions[0].orderId).toBe('recent');
    });
  });

  describe('disputeAttribution', () => {
    it('disputes an attribution within the 7-day window', async () => {
      const storeId = uniqueStore('store');

      await t.mutation(internal.analytics.createAttribution, {
        storeId, orderId: 'dispute-1', orderTotal: 50,
        sessionId: uniqueSession(), conversationId: 'c-d1',
        turnCount: 3, lastAgentMessageTimestamp: Date.now(), attributionTimestamp: Date.now(),
      });

      const before = await t.query(api.analytics.getRevenueAttribution, {
        storeId, dateFrom: 0, dateTo: Date.now() + 10000,
      });
      const attributionId = before.attributions[0]._id;

      const result = await t.mutation(api.analytics.disputeAttribution, {
        attributionId: attributionId as any,
        storeId,
        disputeReason: 'Customer was already going to buy',
      });

      expect(result.success).toBe(true);

      const after = await t.query(api.analytics.getRevenueAttribution, {
        storeId, dateFrom: 0, dateTo: Date.now() + 10000,
      });
      expect(after.attributions[0].status).toBe('disputed');
      expect(after.attributions[0].disputeWindowOpen).toBe(false);
    });

    it('rejects dispute for wrong store', async () => {
      const storeId = uniqueStore('store');

      await t.mutation(internal.analytics.createAttribution, {
        storeId, orderId: 'wrong-store', orderTotal: 50,
        sessionId: uniqueSession(), conversationId: 'c-ws',
        turnCount: 3, lastAgentMessageTimestamp: Date.now(), attributionTimestamp: Date.now(),
      });

      const before = await t.query(api.analytics.getRevenueAttribution, {
        storeId, dateFrom: 0, dateTo: Date.now() + 10000,
      });

      const result = await t.mutation(api.analytics.disputeAttribution, {
        attributionId: before.attributions[0]._id as any,
        storeId: uniqueStore('wrong'),
        disputeReason: 'Not our conversation',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('not_found');
    });

    it('rejects duplicate dispute', async () => {
      const storeId = uniqueStore('store');

      await t.mutation(internal.analytics.createAttribution, {
        storeId, orderId: 'dup-dispute', orderTotal: 50,
        sessionId: uniqueSession(), conversationId: 'c-dd',
        turnCount: 3, lastAgentMessageTimestamp: Date.now(), attributionTimestamp: Date.now(),
      });

      const before = await t.query(api.analytics.getRevenueAttribution, {
        storeId, dateFrom: 0, dateTo: Date.now() + 10000,
      });
      const id = before.attributions[0]._id;

      await t.mutation(api.analytics.disputeAttribution, {
        attributionId: id as any, storeId, disputeReason: 'Reason 1',
      });

      const result = await t.mutation(api.analytics.disputeAttribution, {
        attributionId: id as any, storeId, disputeReason: 'Reason 2',
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('already_disputed');
    });
  });
});
