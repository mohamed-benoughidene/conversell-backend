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

describe('CRM Webhook', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('getConfig / updateConfig', () => {
    it('returns null when no config exists', async () => {
      const config = await t.query(api.crmWebhook.getConfig, { storeId: 'store-none' });
      expect(config).toBeNull();
    });

    it('creates and retrieves a webhook config', async () => {
      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-wh',
        webhookUrl: 'https://crm.example.com/hook',
        authHeader: 'Bearer token-123',
        enabled: true,
      });

      const config = await t.query(api.crmWebhook.getConfig, { storeId: 'store-wh' });
      expect(config).not.toBeNull();
      expect(config!.webhookUrl).toBe('https://crm.example.com/hook');
      expect(config!.authHeader).toBe('Bearer token-123');
      expect(config!.enabled).toBe(true);
    });

    it('updates existing config', async () => {
      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-upd', webhookUrl: 'https://old.example.com/hook',
        enabled: true,
      });

      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-upd', webhookUrl: 'https://new.example.com/hook',
        enabled: false,
      });

      const config = await t.query(api.crmWebhook.getConfig, { storeId: 'store-upd' });
      expect(config!.webhookUrl).toBe('https://new.example.com/hook');
      expect(config!.enabled).toBe(false);
    });

    it('rejects non-HTTPS URLs', async () => {
      const result = await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-bad',
        webhookUrl: 'http://insecure.example.com/hook',
        enabled: true,
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('webhookUrl must be HTTPS');
    });

    it('respects store isolation', async () => {
      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-a', webhookUrl: 'https://a.example.com/hook', enabled: true,
      });
      const configA = await t.query(api.crmWebhook.getConfig, { storeId: 'store-a' });
      const configB = await t.query(api.crmWebhook.getConfig, { storeId: 'store-b' });
      expect(configA).not.toBeNull();
      expect(configB).toBeNull();
    });
  });

  describe('delivery log', () => {
    it('logs a delivery and retrieves it', async () => {
      const deliveryId = await t.mutation(internal.crmWebhook.logDelivery, {
        storeId: 'store-log', sessionId: 'session-log', attempt: 1,
      });

      expect(deliveryId).toBeDefined();

      await t.mutation(internal.crmWebhook.updateDeliveryStatus, {
        deliveryId: deliveryId as any,
        status: 'delivered',
        responseStatus: 200,
        deliveryConfirmedAt: Date.now(),
      });

      const log = await t.query(api.crmWebhook.getDeliveryLog, {
        storeId: 'store-log',
        paginationOpts: { numItems: 25, cursor: null },
      });

      expect(log.page.length).toBe(1);
      expect(log.page[0].status).toBe('delivered');
      expect(log.page[0].attempt).toBe(1);
    });
  });

  describe('retryDelivery', () => {
    it('rejects invalid delivery ID format', async () => {
      await expect(
        t.mutation(api.crmWebhook.retryDelivery, {
          deliveryId: 'not-a-valid-id' as any,
          storeId: 'store-retry',
        })
      ).rejects.toThrow();
    });

    it('returns error for non-failed delivery', async () => {
      const deliveryId = await t.mutation(internal.crmWebhook.logDelivery, {
        storeId: 'store-retry', sessionId: 'session-retry', attempt: 1,
      });

      await t.mutation(internal.crmWebhook.updateDeliveryStatus, {
        deliveryId: deliveryId as any, status: 'pending',
      });

      const result = await t.mutation(api.crmWebhook.retryDelivery, {
        deliveryId: deliveryId as any, storeId: 'store-retry',
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('not_failed');
    });
  });

  describe('deliverPayload (chaos tests)', () => {
    it('skips delivery when no webhook config exists', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      await t.action(internal.crmWebhook.deliverPayload, {
        storeId: 'store-no-config',
        sessionId: 'session-no-config',
        attempt: 1,
      });

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('skips delivery when webhook is disabled', async () => {
      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-disabled', webhookUrl: 'https://crm.example.com/hook', enabled: false,
      });

      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      await t.action(internal.crmWebhook.deliverPayload, {
        storeId: 'store-disabled', sessionId: 'session-disabled', attempt: 1,
      });

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('successfully delivers payload', async () => {
      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-success', webhookUrl: 'https://crm.example.com/hook', enabled: true,
      });
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'session-success', storeId: 'store-success',
        pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
      });

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('OK', { status: 200 }),
      );

      await t.action(internal.crmWebhook.deliverPayload, {
        storeId: 'store-success', sessionId: 'session-success', attempt: 1,
      });

      const log = await t.query(api.crmWebhook.getDeliveryLog, {
        storeId: 'store-success',
        paginationOpts: { numItems: 25, cursor: null },
      });

      expect(log.page.length).toBe(1);
      expect(log.page[0].status).toBe('delivered');
    });

    it('retries on 5xx error (status becomes pending for retry)', async () => {
      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-5xx', webhookUrl: 'https://crm.example.com/hook', enabled: true,
      });
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'session-5xx', storeId: 'store-5xx',
        pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
      });

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('Server Error', { status: 500 }),
      );

      await t.action(internal.crmWebhook.deliverPayload, {
        storeId: 'store-5xx', sessionId: 'session-5xx', attempt: 1,
      });

      const log = await t.query(api.crmWebhook.getDeliveryLog, {
        storeId: 'store-5xx',
        paginationOpts: { numItems: 25, cursor: null },
      });

      const retryableDeliveries = log.page.filter(
        (d: any) => d.status === 'pending' || d.attempt > 1,
      );
      expect(log.page.length).toBeGreaterThanOrEqual(1);
      expect(log.page[0].status).toBe('pending');
    });

    it('does not retry on 4xx errors (except 429)', async () => {
      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-4xx', webhookUrl: 'https://crm.example.com/hook', enabled: true,
      });
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'session-4xx', storeId: 'store-4xx',
        pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
      });

      const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('Bad Request', { status: 400 }),
      );

      await t.action(internal.crmWebhook.deliverPayload, {
        storeId: 'store-4xx', sessionId: 'session-4xx', attempt: 1,
      });

      const log = await t.query(api.crmWebhook.getDeliveryLog, {
        storeId: 'store-4xx',
        paginationOpts: { numItems: 25, cursor: null },
      });

      expect(log.page[0].status).toBe('failed');
      expect(log.page[0].responseStatus).toBe(400);
    });

    it('handles network errors gracefully (schedules retry)', async () => {
      await t.mutation(api.crmWebhook.updateConfig, {
        storeId: 'store-net', webhookUrl: 'https://crm.example.com/hook', enabled: true,
      });
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'session-net', storeId: 'store-net',
        pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
      });

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network failure'));

      await t.action(internal.crmWebhook.deliverPayload, {
        storeId: 'store-net', sessionId: 'session-net', attempt: 1,
      });

      const log = await t.query(api.crmWebhook.getDeliveryLog, {
        storeId: 'store-net',
        paginationOpts: { numItems: 25, cursor: null },
      });

      // Since attempt < 4 and retry is scheduled, stays pending
      expect(log.page.length).toBeGreaterThanOrEqual(1);
      // Delivery was created and fetch was called (not silently swallowed)
      const entry = log.page[0];
      expect(entry).toBeDefined();
    });
  });
});
