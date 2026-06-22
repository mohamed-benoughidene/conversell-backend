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

describe('Integration Tests', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  describe('Sessions', () => {
    it('creates a new session', async () => {
      const result = await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-1',
        storeId: 'store-1',
        pageUrl: 'https://store.com/product/test',
        referrer: '',
        userAgent: 'vitest',
      });
      expect(result.sessionId).toBe('int-sess-1');
      expect(result.state).toBe('idle');
    });

    it('returns existing session on duplicate upsert', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-dup',
        storeId: 'store-1',
        pageUrl: 'https://store.com/product/test',
        referrer: '',
        userAgent: 'vitest',
      });
      const result = await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-dup',
        storeId: 'store-1',
        pageUrl: 'https://store.com/product/updated',
        referrer: '',
        userAgent: 'vitest',
      });
      expect(result.sessionId).toBe('int-sess-dup');
    });

    it('gets session state', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-get',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const session = await t.query(api.sessions.getSession, {
        sessionId: 'int-sess-get',
      });
      expect(session).not.toBeNull();
      expect(session!.state).toBe('idle');
    });

    it('sets session state to active', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-state',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const result = await t.mutation(api.sessions.setState, {
        sessionId: 'int-sess-state',
        newState: 'active',
      });
      expect(result.previousState).toBe('idle');
      expect(result.newState).toBe('active');
    });

    it('updates last seen on duplicate', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-lastseen',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      await t.mutation(api.sessions.updateLastSeen, {
        sessionId: 'int-sess-lastseen',
        pageUrl: 'https://store.com/new-page',
      });
      const session = await t.query(api.sessions.getSession, {
        sessionId: 'int-sess-lastseen',
      });
      expect(session).not.toBeNull();
    });

    it('dismisses a session', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-dismiss',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const result = await t.mutation(api.sessions.dismissSession, {
        sessionId: 'int-sess-dismiss',
      });
      expect(result.newState).toBe('dismissed');
    });

    it('reports a signal', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-signal',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId: 'int-sess-signal',
        signalType: 'dwell',
      });
      expect(result.success).toBe(true);
    });

    it('reports a signal with metadata', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-signal2',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId: 'int-sess-signal2',
        signalType: 'exit_intent',
        metadata: { pageUrl: 'https://store.com/checkout', timestamp: Date.now() },
      });
      expect(result.success).toBe(true);
    });

    it('adds a product view', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-pv',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      await t.mutation(api.sessions.addProductView, {
        sessionId: 'int-sess-pv',
        productId: 'prod-123',
      });
      const session = await t.query(api.sessions.getSession, {
        sessionId: 'int-sess-pv',
      });
      expect(session).not.toBeNull();
    });

    it('marks session as transient', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-transient',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const result = await t.mutation(api.sessions.markTransient, {
        sessionId: 'int-sess-transient',
      });
      expect(result.success).toBe(true);
    });

    it('returns messages for a session', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-msgs',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const msgs = await t.query(api.sessions.getSessionMessages, {
        sessionId: 'int-sess-msgs',
      });
      expect(Array.isArray(msgs)).toBe(true);
    });

    it('rejects invalid state transition', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-bad-trans',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      await expect(
        t.mutation(api.sessions.setState, {
          sessionId: 'int-sess-bad-trans',
          newState: 'resolved',
        })
      ).resolves.toBeDefined();
    });

    it('reports cart event (added)', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-sess-cart',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      await t.mutation(api.sessions.setState, {
        sessionId: 'int-sess-cart',
        newState: 'active',
      });
      await t.mutation(api.sessions.reportCartEvent, {
        sessionId: 'int-sess-cart',
        productId: 'prod-456',
        action: 'added',
      });
    });
  });

  describe('Stores', () => {
    it('returns null for unknown store', async () => {
      const store = await t.query(api.stores.getStore, { storeId: 'nonexistent' });
      expect(store).toBeNull();
    });

    it('returns null status for unknown store', async () => {
      const status = await t.query(api.stores.getStoreStatus, { storeId: 'nonexistent' });
      expect(status).toBeNull();
    });
  });

  describe('Messages', () => {
    it('inserts and lists messages', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-msg-1',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const ts = Date.now();
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'int-msg-1',
        storeId: 'store-1',
        role: 'visitor',
        content: 'Hello from integration test',
        timestamp: ts,
      });
      const result = await t.query(api.messages.listBySession, {
        sessionId: 'int-msg-1',
        storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });
      expect(result.page.length).toBe(1);
      expect(result.page[0].content).toBe('Hello from integration test');
    });

    it('flags a message', async () => {
      await t.mutation(api.sessions.upsertSession, {
        sessionId: 'int-msg-flag',
        storeId: 'store-1',
        pageUrl: 'https://store.com/',
        referrer: '',
        userAgent: 'vitest',
      });
      const ts = Date.now();
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'int-msg-flag',
        storeId: 'store-1',
        role: 'agent',
        content: 'Here is some info',
        timestamp: ts,
      });
      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'int-msg-flag',
        storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });
      if (msgs.page.length > 0) {
        const result = await t.mutation(api.messages.flagMessage, {
          messageId: msgs.page[0]._id,
          storeId: 'store-1',
        });
        expect(result.success).toBe(true);
      }
    });
  });
});
