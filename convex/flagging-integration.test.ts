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

describe('Flagging Integration', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  async function createSession(sessionId: string, storeId = 'store-1') {
    return t.mutation(api.sessions.upsertSession, {
      sessionId,
      storeId,
      pageUrl: 'https://store.com/product/test',
      referrer: '',
      userAgent: 'test',
    });
  }

  async function insertMessage(sessionId: string, storeId: string, role: 'visitor' | 'agent', content: string, timestamp?: number) {
    return t.mutation(internal.messages.insertMessage, {
      sessionId,
      storeId,
      role,
      content,
      timestamp: timestamp ?? Date.now(),
    });
  }

  describe('flagMessage', () => {
    it('flags a message without correction', async () => {
      await createSession('flag-simple', 'store-1');
      await insertMessage('flag-simple', 'store-1', 'visitor', 'How much is this?');
      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'flag-simple', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });

      const msgId = msgs.page[0]._id;
      const result = await t.mutation(api.messages.flagMessage, {
        messageId: msgId,
        storeId: 'store-1',
      });

      expect(result.success).toBe(true);
      expect(result.correctionEntryId).toBeUndefined();
      expect(result.regressionTestId).toBeUndefined();

      const updated = await t.query(api.messages.listBySession, {
        sessionId: 'flag-simple', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });
      expect(updated.page[0].flagged).toBe(true);
    });

    it('creates QA correction and auto-generates regression test', async () => {
      await createSession('flag-qa-correction', 'store-1');
      const base = Date.now();
      await insertMessage('flag-qa-correction', 'store-1', 'visitor', 'Do you ship to Canada?', base);
      await insertMessage('flag-qa-correction', 'store-1', 'agent', 'I think so?', base + 1000);

      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'flag-qa-correction', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });

      const agentMsg = msgs.page.find((m: any) => m.role === 'agent')!;
      const result = await t.mutation(api.messages.flagMessage, {
        messageId: agentMsg._id,
        storeId: 'store-1',
        correction: {
          type: 'qa',
          question: 'Do you ship to Canada?',
          answer: 'Yes, we ship to Canada via UPS in 5-7 business days.',
        },
      });

      expect(result.success).toBe(true);
      expect(result.correctionEntryId).toBeDefined();
      expect(result.regressionTestId).toBeDefined();

      const updated = await t.query(api.messages.listBySession, {
        sessionId: 'flag-qa-correction', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });
      const flaggedMsg = updated.page.find((m: any) => m._id === agentMsg._id);
      expect(flaggedMsg.flagged).toBe(true);
      expect(flaggedMsg.correctionEntryId).toBe(result.correctionEntryId);
      expect(flaggedMsg.correctionType).toBe('qa');

      const regressionTests = await t.query(api.regressionTests.list, {
        storeId: 'store-1',
      });
      const regressionTest = regressionTests.find((rt: any) => rt._id === result.regressionTestId);
      expect(regressionTest).toBeDefined();
      expect(regressionTest.originalVisitorMessage).toBe('Do you ship to Canada?');
      expect(regressionTest.correctionType).toBe('qa');
      expect(regressionTest.status).toBe('active');
    });

    it('creates objection correction and auto-generates regression test', async () => {
      await createSession('flag-obj-correction', 'store-1');
      const base = Date.now();
      await insertMessage('flag-obj-correction', 'store-1', 'visitor', 'This is too expensive', base);
      await insertMessage('flag-obj-correction', 'store-1', 'agent', 'Our prices are competitive', base + 1000);

      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'flag-obj-correction', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });

      const agentMsg = msgs.page.find((m: any) => m.role === 'agent')!;
      const result = await t.mutation(api.messages.flagMessage, {
        messageId: agentMsg._id,
        storeId: 'store-1',
        correction: {
          type: 'objection',
          objection: 'Too expensive',
          triggerPhrases: ['too expensive', 'costs too much', 'overpriced'],
          responseTemplate: 'Our products are priced based on quality materials...',
          tags: ['price', 'value'],
        },
      });

      expect(result.success).toBe(true);
      expect(result.correctionEntryId).toBeDefined();
      expect(result.regressionTestId).toBeDefined();

      const updated = await t.query(api.messages.listBySession, {
        sessionId: 'flag-obj-correction', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });
      const flaggedMsg = updated.page.find((m: any) => m._id === agentMsg._id);
      expect(flaggedMsg.correctionType).toBe('objection');
    });

    it('rejects message from another store', async () => {
      await createSession('flag-cross-store', 'store-a');
      await insertMessage('flag-cross-store', 'store-a', 'visitor', 'Hello', Date.now());

      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'flag-cross-store', storeId: 'store-a',
        paginationOpts: { numItems: 100, cursor: null },
      });

      await expect(t.mutation(api.messages.flagMessage, {
        messageId: msgs.page[0]._id,
        storeId: 'store-b',
      })).rejects.toThrow('Message not found or access denied');
    });

    it('rejects invalid message ID', async () => {
      await expect(t.mutation(api.messages.flagMessage, {
        messageId: '000000000000000000000000' as any,
        storeId: 'store-1',
      })).rejects.toThrow();
    });

    it('requires question and answer for QA correction', async () => {
      await createSession('flag-qa-validate', 'store-1');
      await insertMessage('flag-qa-validate', 'store-1', 'agent', 'Some response', Date.now());

      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'flag-qa-validate', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });

      await expect(t.mutation(api.messages.flagMessage, {
        messageId: msgs.page[0]._id,
        storeId: 'store-1',
        correction: { type: 'qa', question: '', answer: '' },
      })).rejects.toThrow('Question and answer required');
    });

    it('requires objection text and response template for objection correction', async () => {
      await createSession('flag-obj-validate', 'store-1');
      await insertMessage('flag-obj-validate', 'store-1', 'agent', 'Some response', Date.now());

      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'flag-obj-validate', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });

      await expect(t.mutation(api.messages.flagMessage, {
        messageId: msgs.page[0]._id,
        storeId: 'store-1',
        correction: { type: 'objection', objection: '', responseTemplate: '' },
      })).rejects.toThrow('Objection text and response template required');
    });
  });

  describe('flaggedOnly filter', () => {
    it('filters sessions with flagged messages', async () => {
      await createSession('flagged-filter-a', 'store-fl');
      await createSession('flagged-filter-b', 'store-fl');
      const base = Date.now();

      await insertMessage('flagged-filter-a', 'store-fl', 'visitor', 'Hello', base);
      await insertMessage('flagged-filter-b', 'store-fl', 'visitor', 'Hi', base);

      const msgsA = await t.query(api.messages.listBySession, {
        sessionId: 'flagged-filter-a', storeId: 'store-fl',
        paginationOpts: { numItems: 100, cursor: null },
      });

      await t.mutation(api.messages.flagMessage, {
        messageId: msgsA.page[0]._id,
        storeId: 'store-fl',
      });

      const result = await t.query(api.messages.listSessions, {
        storeId: 'store-fl',
        paginationOpts: { numItems: 25, cursor: null },
        filters: { flaggedOnly: true },
      });

      expect(result.page.length).toBe(1);
      expect(result.page[0].sessionId).toBe('flagged-filter-a');
      expect(result.page[0].hasFlaggedMessages).toBe(true);
    });
  });

  describe('regression test from flagging', () => {
    it('does not create regression test without preceding visitor message', async () => {
      await createSession('flag-no-precursor', 'store-1');
      await insertMessage('flag-no-precursor', 'store-1', 'agent', 'Hello!', Date.now());

      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'flag-no-precursor', storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });

      const result = await t.mutation(api.messages.flagMessage, {
        messageId: msgs.page[0]._id,
        storeId: 'store-1',
        correction: { type: 'qa', question: 'How are you?', answer: 'I am fine' },
      });

      expect(result.regressionTestId).toBeUndefined();
    });
  });
});
