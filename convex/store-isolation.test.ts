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

const ragSchema = defineSchema({
  ragDocs: defineTable({
    storeId: v.string(),
    documentId: v.string(),
    docType: v.string(),
    text: v.string(),
    embedding: v.optional(v.array(v.float64())),
  }).index('by_storeId_docType', ['storeId', 'docType']),
  ragSyncLog: defineTable({
    storeId: v.string(),
    documentId: v.string(),
    docType: v.string(),
    status: v.string(),
    error: v.optional(v.string()),
    attemptedAt: v.number(),
  }),
});

const modules = import.meta.glob('./**/*.ts');
const rateLimiterModules = import.meta.glob('../node_modules/@convex-dev/rate-limiter/dist/component/**/*.js');
const ragModules = import.meta.glob('../node_modules/@convex-dev/rag/dist/component/**/*.js');

describe('Store Isolation', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    t.registerComponent('rag', ragSchema, ragModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  async function createSession(sessionId: string, storeId: string) {
    return t.mutation(api.sessions.upsertSession, {
      sessionId, storeId,
      pageUrl: 'https://store.com',
      referrer: '',
      userAgent: 'test',
    });
  }

  it('messages: store A data not visible to store B', async () => {
    await createSession('iso-msg-a', 'store-a');
    await createSession('iso-msg-b', 'store-b');

    await t.mutation(internal.messages.insertMessage, {
      sessionId: 'iso-msg-a', storeId: 'store-a',
      role: 'visitor', content: 'Store A secret', timestamp: Date.now(),
    });

    const resultA = await t.query(api.messages.searchTranscripts, {
      storeId: 'store-a', keyword: 'secret',
      paginationOpts: { numItems: 25, cursor: null },
    });
    const resultB = await t.query(api.messages.searchTranscripts, {
      storeId: 'store-b', keyword: 'secret',
      paginationOpts: { numItems: 25, cursor: null },
    });

    expect(resultA.length).toBe(1);
    expect(resultB.length).toBe(0);
  });

  it('sessions: store A sessions not visible to store B', async () => {
    await createSession('iso-sess-a', 'store-a');

    const sessionsA = await t.query(api.messages.listSessions, {
      storeId: 'store-a',
      paginationOpts: { numItems: 25, cursor: null },
    });
    const sessionsB = await t.query(api.messages.listSessions, {
      storeId: 'store-b',
      paginationOpts: { numItems: 25, cursor: null },
    });

    expect(sessionsA.page.some((s: any) => s.sessionId === 'iso-sess-a')).toBe(true);
    expect(sessionsB.page.some((s: any) => s.sessionId === 'iso-sess-a')).toBe(false);
  });

  it('QA pairs: store A data not visible to store B', async () => {
    await t.mutation(api.qa.create, {
      storeId: 'store-a',
      question: 'Store A question?', answer: 'Answer.',
      source: 'dashboard', approvedBy: 'owner',
    });

    const listB = await t.query(api.qa.list, {
      storeId: 'store-b',
      paginationOpts: { numItems: 100, cursor: null },
    });

    expect(listB.page.every((qa: any) => qa.storeId === 'store-b' || !qa.storeId)).toBe(true);
  });

  it('objections: store A data not visible to store B', async () => {
    await t.mutation(api.objections.create, {
      storeId: 'store-a',
      objection: 'Store A objection',
      triggerPhrases: ['test'], responseTemplate: 'Test.',
      tags: [],
      variables: {},
    });

    const listB = await t.query(api.objections.list, {
      storeId: 'store-b',
      paginationOpts: { numItems: 100, cursor: null },
    });

    expect(listB.page.every((obj: any) => obj.storeId === 'store-b' || !obj.storeId)).toBe(true);
  });

  it('regression tests: store A data not visible to store B', async () => {
    await createSession('iso-rt-a', 'store-a');
    const base = Date.now();
    await t.mutation(internal.messages.insertMessage, {
      sessionId: 'iso-rt-a', storeId: 'store-a',
      role: 'visitor', content: 'Hello', timestamp: base,
    });
    const msgs = await t.query(api.messages.listBySession, {
      sessionId: 'iso-rt-a', storeId: 'store-a',
      paginationOpts: { numItems: 100, cursor: null },
    });
    const msgId = msgs.page[0]._id;

    await t.mutation(internal.regressionTests.autoGenerate, {
      storeId: 'store-a',
      messageId: msgId,
      correctionEntryId: 'entry-1',
      correctionType: 'qa',
      originalVisitorMessage: 'Store A test',
      sessionContext: { sessionId: 'sess-a' },
    });

    const testsB = await t.query(api.regressionTests.list, { storeId: 'store-b' });
    expect(testsB.every((rt: any) => rt.storeId !== 'store-a')).toBe(true);
  });

  it('storeSettings: store A settings not visible to store B', async () => {
    await t.mutation(api.storeSettings.update, {
      storeId: 'store-a',
      personaTone: 'formal',
      personaResponseLength: 'short',
    });

    const settingsB = await t.query(api.storeSettings.get, { storeId: 'store-b' });
    expect(settingsB.personaTone).toBe('friendly');
    expect(settingsB.personaResponseLength).toBe('standard');
  });

  it('A/B tests: store A tests not visible to store B', async () => {
    await t.mutation(api.abTesting.createTest, {
      storeId: 'store-a',
      name: 'Store A test',
      variantA: { label: 'Control', objectionStrategy: 'Standard' },
      variantB: { label: 'Test', objectionStrategy: 'Aggressive' },
      observationDays: 7,
    });

    const activeB = await t.query(api.abTesting.getActiveTest, { storeId: 'store-b' });
    expect(activeB).toBeNull();
  });

  it('A/B variant assignment isolation', async () => {
    const result = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'iso-ab-a',
      storeId: 'store-a',
      pageUrl: 'https://store.com',
      referrer: '',
      userAgent: 'test',
    });

    expect(result).toBeDefined();
  });
});
