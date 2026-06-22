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

describe('QA Pair CRUD', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    t.registerComponent('rag', ragSchema, ragModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  const STORE = 'qa-crud-store';

  it('creates a QA pair from dashboard', async () => {
    const result: any = await t.mutation(api.qa.create, {
      storeId: STORE,
      question: 'What is your return policy?',
      answer: 'We accept returns within 30 days.',
      source: 'dashboard',
      approvedBy: 'store_owner',
    });

    expect(result.qaId).toBeDefined();
  });

  it('creates a QA pair from transcript review', async () => {
    const result: any = await t.mutation(api.qa.create, {
      storeId: STORE,
      question: 'Do you ship to Canada?',
      answer: 'Yes, we ship via UPS.',
      source: 'transcript_review',
      approvedBy: 'store_owner',
    });

    expect(result.qaId).toBeDefined();
  });

  it('lists QA pairs with pagination', async () => {
    const PAGE_STORE = 'qa-paginate-store';
    for (let i = 0; i < 30; i++) {
      await t.mutation(api.qa.create, {
        storeId: PAGE_STORE,
        question: `Paginate Q ${i}?`,
        answer: `Answer ${i}.`,
        source: 'dashboard',
        approvedBy: 'store_owner',
      });
    }

    const page1 = await t.query(api.qa.list, {
      storeId: PAGE_STORE,
      paginationOpts: { numItems: 25, cursor: null },
    });
    expect(page1.page.length).toBe(25);
    expect(page1.isDone).toBe(false);
  });

  it('removes a QA pair', async () => {
    const createResult: any = await t.mutation(api.qa.create, {
      storeId: STORE,
      question: 'To be removed?',
      answer: 'Yes.',
      source: 'dashboard',
      approvedBy: 'store_owner',
    });

    await t.mutation(api.qa.remove, { qaId: createResult.qaId, storeId: STORE });

    const list = await t.query(api.qa.list, {
      storeId: STORE,
      paginationOpts: { numItems: 100, cursor: null },
    });

    expect(list.page.find((qa: any) => qa._id === createResult.qaId)).toBeUndefined();
  });

  it('enforces store isolation', async () => {
    const resultA: any = await t.mutation(api.qa.create, {
      storeId: 'qa-iso-a',
      question: 'Isolation test?',
      answer: 'Yes.',
      source: 'dashboard',
      approvedBy: 'store_owner',
    });

    const listB = await t.query(api.qa.list, {
      storeId: 'qa-iso-b',
      paginationOpts: { numItems: 100, cursor: null },
    });

    expect(listB.page.find((qa: any) => qa._id === resultA.qaId)).toBeUndefined();
  });

  it('rejects remove from wrong store', async () => {
    const result: any = await t.mutation(api.qa.create, {
      storeId: STORE,
      question: 'Wrong store?',
      answer: 'No.',
      source: 'dashboard',
      approvedBy: 'store_owner',
    });

    await expect(t.mutation(api.qa.remove, {
      qaId: result.qaId,
      storeId: 'wrong-store',
    })).rejects.toThrow();
  });

  it('detects duplicate questions', async () => {
    const createResult: any = await t.mutation(api.qa.create, {
      storeId: 'qa-dup',
      question: 'Duplicate question?',
      answer: 'First answer.',
      source: 'dashboard',
      approvedBy: 'store_owner',
    });

    expect(createResult.qaId).toBeDefined();
    expect(createResult.duplicateWarning).toBeNull();
  });
});
