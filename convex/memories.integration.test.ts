/// <reference types="vite/client" />
// @vitest-environment edge-runtime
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

describe('Memory Integration', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('createMemory stores memory and getMemories retrieves non-expired', async () => {
    await t.mutation(api.memories.createMemory, {
      storeId: 'store-1',
      sessionId: 'session-1',
      visitorCookie: 'visitor-1',
      content: 'prefers size medium',
      source: 'turn_3',
      ttl: 3600,
    });

    const memories = await t.query(internal.memories.getMemories, {
      storeId: 'store-1',
      visitorCookie: 'visitor-1',
    });

    expect(memories).toHaveLength(1);
    expect(memories[0].content).toBe('prefers size medium');
    expect(memories[0].source).toBe('turn_3');
    expect(memories[0].storeId).toBe('store-1');
  });

  it('storeId isolation — cross-store query returns empty', async () => {
    await t.mutation(api.memories.createMemory, {
      storeId: 'store-a',
      sessionId: 'session-a',
      visitorCookie: 'visitor-x',
      content: 'store a memory',
      source: 'turn_1',
      ttl: 3600,
    });

    const storeB = await t.query(internal.memories.getMemories, {
      storeId: 'store-b',
      visitorCookie: 'visitor-x',
    });

    expect(storeB).toHaveLength(0);
  });

  it('getMemoriesBySession returns only matching session', async () => {
    await t.mutation(api.memories.createMemory, {
      storeId: 'store-1',
      sessionId: 'session-target',
      visitorCookie: 'visitor-y',
      content: 'session target memory',
      source: 'turn_2',
      ttl: 3600,
    });

    await t.mutation(api.memories.createMemory, {
      storeId: 'store-1',
      sessionId: 'session-other',
      visitorCookie: 'visitor-y',
      content: 'other session memory',
      source: 'turn_3',
      ttl: 3600,
    });

    const targetMemories = await t.query(internal.memories.getMemoriesBySession, {
      storeId: 'store-1',
      sessionId: 'session-target',
    });

    expect(targetMemories).toHaveLength(1);
    expect(targetMemories[0].content).toBe('session target memory');
  });
});

describe('Memory Audit Cron Integration', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('auditMemories runs without error and returns count', async () => {
    await t.mutation(api.memories.createMemory, {
      storeId: 'store-1',
      sessionId: 'session-cron',
      visitorCookie: 'visitor-cron',
      content: 'test memory',
      source: 'manual',
      ttl: 3600,
    });

    const result = await t.mutation(internal.crons.auditMemories, {});
    expect(result).toHaveProperty('expired');
    expect(typeof result.expired).toBe('number');
  });

  it('validates source field pattern', async () => {
    await expect(
      t.mutation(api.memories.createMemory, {
        storeId: 'store-1',
        sessionId: 's',
        visitorCookie: 'v',
        content: 'test',
        source: 'invalid_source',
        ttl: 3600,
      })
    ).rejects.toThrow();
  });

  it('rejects empty content', async () => {
    await expect(
      t.mutation(api.memories.createMemory, {
        storeId: 'store-1',
        sessionId: 's',
        visitorCookie: 'v',
        content: '',
        source: 'manual',
        ttl: 3600,
      })
    ).rejects.toThrow();
  });

  it('rejects out-of-bounds TTL', async () => {
    await expect(
      t.mutation(api.memories.createMemory, {
        storeId: 'store-1',
        sessionId: 's',
        visitorCookie: 'v',
        content: 'test',
        source: 'manual',
        ttl: 99999999,
      })
    ).rejects.toThrow();
  });
});
