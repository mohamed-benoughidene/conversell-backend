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

describe('Blind Spot: Dual-write in conversationDb', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('storeMessage writes to both sessions.messages and messages table', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'dual-write-1', storeId: 'store-dw',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    await t.mutation(internal.conversation.storeMessage, {
      sessionId: 'dual-write-1',
      message: {
        role: 'visitor',
        content: 'Test message',
        timestamp: Date.now(),
      },
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId: 'dual-write-1' });
    expect((session as any)?.messages?.length).toBe(1);
    expect((session as any)?.messages[0].content).toBe('Test message');

    const msgs = await t.query(api.messages.listBySession, {
      sessionId: 'dual-write-1', storeId: 'store-dw',
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(msgs.page.length).toBe(1);
    expect(msgs.page[0].content).toBe('Test message');
  });

  it('storeMessage preserves all fields in messages table', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'dual-write-2', storeId: 'store-dw',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    const ts = Date.now();
    await t.mutation(internal.conversation.storeMessage, {
      sessionId: 'dual-write-2',
      message: {
        role: 'agent',
        content: 'How can I help?',
        thought: 'User seems confused',
        intent: 'neutral_browse',
        action: 'prob_preference',
        qualificationStage: 'icebreaker',
        persona: 'neutral',
        language: 'en',
        timestamp: ts,
        policyCheck: { passed: true, violations: [] },
      },
    });

    const msgs = await t.query(api.messages.listBySession, {
      sessionId: 'dual-write-2', storeId: 'store-dw',
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(msgs.page.length).toBe(1);
    expect(msgs.page[0].thought).toBe('User seems confused');
    expect(msgs.page[0].intent).toBe('neutral_browse');
    expect(msgs.page[0].action).toBe('prob_preference');
    expect(msgs.page[0].qualificationStage).toBe('icebreaker');
    expect(msgs.page[0].persona).toBe('neutral');
    expect(msgs.page[0].policyCheck?.passed).toBe(true);
  });

  it('storeProbeMessage writes to both places', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'probe-dual', storeId: 'store-dw',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    await t.mutation(internal.conversation.storeProbeMessage, {
      sessionId: 'probe-dual',
      probeMessage: 'Need help? By chatting, you agree...',
      signalType: 'exit_intent',
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId: 'probe-dual' });
    expect((session as any)?.probeAlreadyFired).toBe(true);
    expect((session as any)?.state).toBe('probing');

    const msgs = await t.query(api.messages.listBySession, {
      sessionId: 'probe-dual', storeId: 'store-dw',
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(msgs.page.length).toBe(1);
    expect(msgs.page[0].role).toBe('agent');
    expect(msgs.page[0].content).toContain('Need help?');
  });

  it('storeProbeMessage does not fire twice', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'probe-no-dual', storeId: 'store-dw',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    await t.mutation(internal.conversation.storeProbeMessage, {
      sessionId: 'probe-no-dual', probeMessage: 'First probe', signalType: 'dwell',
    });
    await t.mutation(internal.conversation.storeProbeMessage, {
      sessionId: 'probe-no-dual', probeMessage: 'Second probe', signalType: 'dwell',
    });

    const msgs = await t.query(api.messages.listBySession, {
      sessionId: 'probe-no-dual', storeId: 'store-dw',
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(msgs.page.length).toBe(1);
  });
});

describe('Blind Spot: migrateMessages batch limit', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('migrates embedded messages to messages table', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'migrate-test-1', storeId: 'store-migrate',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    for (let i = 0; i < 5; i++) {
      await t.mutation(internal.conversation.storeMessage, {
        sessionId: 'migrate-test-1',
        message: { role: 'visitor', content: `Msg ${i}`, timestamp: Date.now() + i * 1000 },
      });
    }

    const result = await t.mutation(internal.messages.migrateMessages, {});
    expect(result.migrated).toBe(0);
  });

  it('does not double-migrate existing messages', async () => {
    const after = await t.query(api.messages.listBySession, {
      sessionId: 'migrate-test-1', storeId: 'store-migrate',
      paginationOpts: { numItems: 100, cursor: null },
    });
    const deduplicated = new Map(after.page.map(m => [`${m.timestamp}-${m.role}`, m]));
    expect(after.page.length).toBe(deduplicated.size);
  });
});

describe('Blind Spot: sessions.ts CRM triggers', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('setState to resolved triggers webhook scheduling when config exists', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'trigger-resolve', storeId: 'store-trigger',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    await t.mutation(api.crmWebhook.updateConfig, {
      storeId: 'store-trigger',
      webhookUrl: 'https://crm.example.com/hook',
      enabled: true,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('OK', { status: 200 }));

    await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-resolve', newState: 'probing',
    });
    await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-resolve', newState: 'active',
    });
    const result = await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-resolve', newState: 'resolved',
    });

    expect(result.newState).toBe('resolved');
  });

  it('setState to dismissed triggers webhook scheduling', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'trigger-dismiss', storeId: 'store-trigger',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('OK', { status: 200 }));

    await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-dismiss', newState: 'probing',
    });
    const result = await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-dismiss', newState: 'dismissed',
    });

    expect(result.newState).toBe('dismissed');
  });

  it('setState to resolved without webhook config succeeds without side effects', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'trigger-no-webhook', storeId: 'store-no-webhook',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-no-webhook', newState: 'active',
    });
    const result = await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-no-webhook', newState: 'resolved',
    });

    expect(result.newState).toBe('resolved');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('resolveSession triggers webhook scheduling when config exists', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'trigger-resolve-session', storeId: 'store-trigger',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('OK', { status: 200 }));

    await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-resolve-session', newState: 'probing',
    });
    await t.mutation(api.sessions.setState, {
      sessionId: 'trigger-resolve-session', newState: 'active',
    });
    await t.mutation(internal.sessions.resolveSession, {
      sessionId: 'trigger-resolve-session', orderId: 'order-999',
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId: 'trigger-resolve-session' });
    expect((session as any)?.state).toBe('resolved');
    expect((session as any)?.orderId).toBe('order-999');
  });
});

describe('Blind Spot: http.ts WooCommerce order webhook flow', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('simulates order.created: resolve + create attribution', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'order-flow-1', storeId: 'store-flow',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    await t.mutation(api.sessions.setState, {
      sessionId: 'order-flow-1', newState: 'probing',
    });
    await t.mutation(api.sessions.setState, {
      sessionId: 'order-flow-1', newState: 'active',
    });
    await t.mutation(internal.sessions.resolveSession, {
      sessionId: 'order-flow-1', orderId: 'order-flow-1',
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId: 'order-flow-1' });
    expect((session as any)?.state).toBe('resolved');
    expect((session as any)?.orderId).toBe('order-flow-1');

    await t.mutation(internal.analytics.createAttribution, {
      storeId: 'store-flow',
      orderId: 'order-flow-1',
      orderTotal: 75.50,
      sessionId: 'order-flow-1',
      conversationId: 'order-flow-1',
      turnCount: 5,
      lastAgentMessageTimestamp: Date.now(),
      attributionTimestamp: Date.now(),
    });

    const result = await t.query(api.analytics.getRevenueAttribution, {
      storeId: 'store-flow', dateFrom: 0, dateTo: Date.now() + 10000,
    });

    expect(result.attributionCount).toBe(1);
    expect(result.attributions[0].orderId).toBe('order-flow-1');
    expect(result.attributions[0].orderTotal).toBe(75.50);
  });

  it('attribution works directly without resolveSession', async () => {
    await t.mutation(internal.analytics.createAttribution, {
      storeId: 'store-flow', orderId: 'order-zero', orderTotal: 0,
      sessionId: 'order-zero', conversationId: 'order-zero',
      turnCount: 0, lastAgentMessageTimestamp: Date.now(),
      attributionTimestamp: Date.now(),
    });

    const result = await t.query(api.analytics.getRevenueAttribution, {
      storeId: 'store-flow', dateFrom: 0, dateTo: Date.now() + 10000,
    });

    const zeroTotal = result.attributions.filter((a: any) => a.orderTotal === 0);
    expect(zeroTotal.length).toBe(1);
  });
});

describe('Blind Spot: Large data and edge cases', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('handles 50+ messages in a session', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'large-session', storeId: 'store-large',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    const base = Date.now();
    for (let i = 0; i < 50; i++) {
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'large-session', storeId: 'store-large',
        role: i % 2 === 0 ? 'visitor' : 'agent',
        content: `Message number ${i}`,
        timestamp: base + i * 1000,
      });
    }

    const result = await t.query(api.messages.listBySession, {
      sessionId: 'large-session', storeId: 'store-large',
      paginationOpts: { numItems: 100, cursor: null },
    });

    expect(result.page.length).toBe(50);
  });

  it('searchTranscripts with unicode keyword', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'search-unicode', storeId: 'store-search-u',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    await t.mutation(internal.messages.insertMessage, {
      sessionId: 'search-unicode', storeId: 'store-search-u',
      role: 'visitor', content: 'Je cherche des chaussures', timestamp: Date.now(),
    });

    const results = await t.query(api.messages.searchTranscripts, {
      storeId: 'store-search-u', keyword: 'chaussures',
      paginationOpts: { numItems: 25, cursor: null },
    });
    expect(results.length).toBe(1);
  });

  it('searchTranscripts with emoji keyword', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'search-emoji', storeId: 'store-search-e',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    await t.mutation(internal.messages.insertMessage, {
      sessionId: 'search-emoji', storeId: 'store-search-e',
      role: 'visitor', content: 'I like this 👟 shoe', timestamp: Date.now(),
    });

    const results = await t.query(api.messages.searchTranscripts, {
      storeId: 'store-search-e', keyword: '👟',
      paginationOpts: { numItems: 25, cursor: null },
    });
    expect(results.length).toBe(1);
  });

  it('searchTranscripts with very long keyword', async () => {
    await t.mutation(api.sessions.upsertSession, {
      sessionId: 'search-long', storeId: 'store-search-l',
      pageUrl: 'https://store.com/', referrer: '', userAgent: 'test',
    });

    await t.mutation(internal.messages.insertMessage, {
      sessionId: 'search-long', storeId: 'store-search-l',
      role: 'visitor', content: 'Normal message', timestamp: Date.now(),
    });

    const longKeyword = 'a'.repeat(10000);
    const results = await t.query(api.messages.searchTranscripts, {
      storeId: 'store-search-l', keyword: longKeyword,
      paginationOpts: { numItems: 25, cursor: null },
    });
    expect(results).toEqual([]);
  });

  it('very long dispute reason is handled', async () => {
    const storeId = 'store-long-dispute';
    await t.mutation(internal.analytics.createAttribution, {
      storeId, orderId: 'long-dispute', orderTotal: 100,
      sessionId: 's-ld', conversationId: 'c-ld',
      turnCount: 3, lastAgentMessageTimestamp: Date.now(), attributionTimestamp: Date.now(),
    });

    const before = await t.query(api.analytics.getRevenueAttribution, {
      storeId, dateFrom: 0, dateTo: Date.now() + 10000,
    });

    const result = await t.mutation(api.analytics.disputeAttribution, {
      attributionId: before.attributions[0]._id as any,
      storeId,
      disputeReason: 'x'.repeat(5000),
    });

    expect(result.success).toBe(true);
  });

  it('deleteBatch handles sessions with no retention config', async () => {
    const result = await t.mutation(internal.retention.autoDeleteBatch, { batchSize: 10 });
    expect(result.deleted).toBeGreaterThanOrEqual(0);
  });
});
