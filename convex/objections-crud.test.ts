/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll } from 'vitest';
import { api } from './_generated/api';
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

describe('Objection CRUD', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    t.registerComponent('rag', ragSchema, ragModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  const STORE = 'obj-crud-store';

  it('creates an objection entry', async () => {
    const result: any = await t.mutation(api.objections.create, {
      storeId: STORE,
      objection: 'Too expensive',
      triggerPhrases: ['too expensive', 'costs too much', 'overpriced'],
      responseTemplate: 'Our products use premium materials...',
      tags: ['price'],
      variables: {},
    });

    expect(result.objectionId).toBeDefined();
  });

  it('creates objection with minimal fields', async () => {
    const result: any = await t.mutation(api.objections.create, {
      storeId: STORE,
      objection: 'Poor quality',
      triggerPhrases: ['poor quality'],
      responseTemplate: 'We guarantee quality...',
      tags: [],
      variables: {},
    });

    expect(result.objectionId).toBeDefined();
  });

  it('lists objections with pagination', async () => {
    const PAGE_STORE = 'obj-paginate-store';
    for (let i = 0; i < 30; i++) {
      await t.mutation(api.objections.create, {
        storeId: PAGE_STORE,
        objection: `Objection ${i}`,
        triggerPhrases: [`phrase ${i}`],
        responseTemplate: `Response ${i}.`,
        tags: ['general'],
        variables: {},
      });
    }

    const page1 = await t.query(api.objections.list, {
      storeId: PAGE_STORE,
      paginationOpts: { numItems: 25, cursor: null },
    });
    expect(page1.page.length).toBe(25);
    expect(page1.isDone).toBe(false);
  });

  it('filters objections by tag', async () => {
    const TAG_STORE = 'obj-tag-filter';
    await t.mutation(api.objections.create, {
      storeId: TAG_STORE,
      objection: 'Tag test item',
      triggerPhrases: ['tag test'],
      responseTemplate: 'Tag response.',
      tags: ['specific-tag'],
      variables: {},
    });

    const list = await t.query(api.objections.list, {
      storeId: TAG_STORE,
      paginationOpts: { numItems: 100, cursor: null },
      tagFilter: 'specific-tag',
    });

    expect(list.page.length).toBeGreaterThanOrEqual(1);
    for (const obj of list.page) {
      expect(obj.tags).toContain('specific-tag');
    }
  });

  it('removes an objection entry', async () => {
    const REMOVE_STORE = 'obj-remove-store';
    const result: any = await t.mutation(api.objections.create, {
      storeId: REMOVE_STORE,
      objection: 'To remove',
      triggerPhrases: ['remove'],
      responseTemplate: 'Remove response.',
      tags: [],
      variables: {},
    });

    await t.mutation(api.objections.remove, {
      objectionId: result.objectionId,
      storeId: REMOVE_STORE,
    });

    const list = await t.query(api.objections.list, {
      storeId: REMOVE_STORE,
      paginationOpts: { numItems: 100, cursor: null },
    });

    expect(list.page.find((obj: any) => obj._id === result.objectionId)).toBeUndefined();
  });

  it('enforces store isolation', async () => {
    const resultA: any = await t.mutation(api.objections.create, {
      storeId: 'obj-iso-a',
      objection: 'Isolation check',
      triggerPhrases: ['iso'],
      responseTemplate: 'Iso response.',
      tags: [],
      variables: {},
    });

    const listB = await t.query(api.objections.list, {
      storeId: 'obj-iso-b',
      paginationOpts: { numItems: 100, cursor: null },
    });

    expect(listB.page.find((obj: any) => obj._id === resultA.objectionId)).toBeUndefined();
  });

  it('rejects remove from wrong store', async () => {
    const result: any = await t.mutation(api.objections.create, {
      storeId: 'obj-wrong-remove',
      objection: 'Wrong store remove',
      triggerPhrases: ['wrong'],
      responseTemplate: 'Wrong.',
      tags: [],
      variables: {},
    });

    await expect(t.mutation(api.objections.remove, {
      objectionId: result.objectionId,
      storeId: 'wrong-store',
    })).rejects.toThrow();
  });
});
