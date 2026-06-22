/// <reference types="vite/client" />
// @vitest-environment edge-runtime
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

const modules = import.meta.glob('./**/*.ts');
const rateLimiterModules = import.meta.glob('../node_modules/@convex-dev/rate-limiter/dist/component/**/*.js');

describe('Store mutations', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    process.env.MAGIC_LINK_SECRET = 'test-secret';
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('registerStore creates a new store with a new storeId', async () => {
    const result = await t.mutation(api.stores.registerStore, {
      email: 'new@example.com',
      wpSiteUrl: 'https://new-store.com',
    });
    expect(result.storeId).toBeDefined();
    expect(result.token).toBeDefined();
  });

  it('registerStore returns same storeId for same wpSiteUrl', async () => {
    const first = await t.mutation(api.stores.registerStore, {
      email: 'same@example.com',
      wpSiteUrl: 'https://same-store.com',
    });

    const second = await t.mutation(api.stores.registerStore, {
      email: 'same@example.com',
      wpSiteUrl: 'https://same-store.com',
    });

    expect(second.storeId).toBe(first.storeId);
  });

  it('registerStore returns different storeId for different wpSiteUrl', async () => {
    const first = await t.mutation(api.stores.registerStore, {
      email: 'first@example.com',
      wpSiteUrl: 'https://first-store.com',
    });

    const second = await t.mutation(api.stores.registerStore, {
      email: 'second@example.com',
      wpSiteUrl: 'https://second-store.com',
    });

    expect(second.storeId).not.toBe(first.storeId);
  });

  it('registerStore normalizes URL before lookup', async () => {
    const first = await t.mutation(api.stores.registerStore, {
      email: 'normalize@example.com',
      wpSiteUrl: 'https://Normalize-Store.com/',
    });

    const second = await t.mutation(api.stores.registerStore, {
      email: 'normalize@example.com',
      wpSiteUrl: 'https://normalize-store.com',
    });

    expect(second.storeId).toBe(first.storeId);
  });

  it('deactivateStore sets status to disconnected', async () => {
    const { storeId } = await t.mutation(api.stores.registerStore, {
      email: 'dereg@example.com',
      wpSiteUrl: 'https://deact-store.com',
    });

    await t.mutation(api.stores.deactivateStore, { storeId });

    const status = await t.query(api.stores.getStoreStatus, { storeId });
    expect(status?.status).toBe('disconnected');
  });

  it('re-register after deactivateStore resets status to pending_activation', async () => {
    const first = await t.mutation(api.stores.registerStore, {
      email: 'reactivate@example.com',
      wpSiteUrl: 'https://reactivate-store.com',
    });

    await t.mutation(api.stores.deactivateStore, { storeId: first.storeId });

    const second = await t.mutation(api.stores.registerStore, {
      email: 'reactivate@example.com',
      wpSiteUrl: 'https://reactivate-store.com',
    });

    expect(second.storeId).toBe(first.storeId);

    const status = await t.query(api.stores.getStoreStatus, { storeId: second.storeId });
    expect(status?.status).toBe('pending_activation');
  });

  it('registerStore finds store when registered with trailing slash then re-registered without', async () => {
    const first = await t.mutation(api.stores.registerStore, {
      email: 'trailing@example.com',
      wpSiteUrl: 'https://trailing-test.com/',
    });

    const second = await t.mutation(api.stores.registerStore, {
      email: 'trailing@example.com',
      wpSiteUrl: 'https://trailing-test.com',
    });

    expect(second.storeId).toBe(first.storeId);
  });

  it('registerStore normalizes casing in URL before lookup', async () => {
    const first = await t.mutation(api.stores.registerStore, {
      email: 'casing@example.com',
      wpSiteUrl: 'https://Casing-Store.com',
    });

    const second = await t.mutation(api.stores.registerStore, {
      email: 'casing@example.com',
      wpSiteUrl: 'https://casing-store.com',
    });

    expect(second.storeId).toBe(first.storeId);
  });
});
