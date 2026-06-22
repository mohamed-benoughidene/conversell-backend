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

describe('A/B Testing Integration', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('creates and retrieves an active test', async () => {
    const createResult: any = await t.mutation(api.abTesting.createTest, {
      storeId: 'ab-integ-store',
      name: 'Integration Test',
      variantA: { label: 'Control', systemPromptOverride: 'Be concise.' },
      variantB: { label: 'Test', systemPromptOverride: 'Be detailed.' },
      observationDays: 7,
    });

    expect(createResult.testId).toBeDefined();

    const active = await t.query(api.abTesting.getActiveTest, { storeId: 'ab-integ-store' });
    expect(active).not.toBeNull();
    expect(active!.name).toBe('Integration Test');
    expect(active!.status).toBe('active');
  });

  it('enforces one active test per store', async () => {
    await t.mutation(api.abTesting.createTest, {
      storeId: 'ab-one-active',
      name: 'First Test',
      variantA: { label: 'A' },
      variantB: { label: 'B' },
      observationDays: 7,
    });

    await expect(t.mutation(api.abTesting.createTest, {
      storeId: 'ab-one-active',
      name: 'Second Test',
      variantA: { label: 'A' },
      variantB: { label: 'B' },
      observationDays: 7,
    })).rejects.toThrow();
  });

  it('concludes a test with winner', async () => {
    const createResult: any = await t.mutation(api.abTesting.createTest, {
      storeId: 'ab-conclude-store',
      name: 'Conclude Test',
      variantA: { label: 'Control' },
      variantB: { label: 'Test' },
      observationDays: 7,
    });

    await t.mutation(api.abTesting.concludeTest, {
      testId: createResult.testId,
      storeId: 'ab-conclude-store',
      winner: 'A',
    });

    const active = await t.query(api.abTesting.getActiveTest, { storeId: 'ab-conclude-store' });
    expect(active).toBeNull();

    const result = await t.query(api.abTesting.getTestResults, {
      testId: createResult.testId,
      storeId: 'ab-conclude-store',
    }) as any;
    expect(result.test.winner).toBe('A');
    expect(result.test.status).toBe('concluded');
  });

  it('cancels a test', async () => {
    const createResult: any = await t.mutation(api.abTesting.createTest, {
      storeId: 'ab-cancel-store',
      name: 'Cancel Test',
      variantA: { label: 'A' },
      variantB: { label: 'B' },
      observationDays: 7,
    });

    await t.mutation(api.abTesting.cancelTest, {
      testId: createResult.testId,
      storeId: 'ab-cancel-store',
    });

    const active = await t.query(api.abTesting.getActiveTest, { storeId: 'ab-cancel-store' });
    expect(active).toBeNull();
  });

  it('lists all tests for store', async () => {
    await t.mutation(api.abTesting.createTest, {
      storeId: 'ab-list-store',
      name: 'List Test 1',
      variantA: { label: 'A' },
      variantB: { label: 'B' },
      observationDays: 7,
    });

    const tests = await t.query(api.abTesting.listTests, { storeId: 'ab-list-store' });
    expect(tests.length).toBeGreaterThanOrEqual(1);
    expect(tests[0].name).toBe('List Test 1');
  });

  it('rejects access to another store test', async () => {
    const createResult: any = await t.mutation(api.abTesting.createTest, {
      storeId: 'ab-store-a',
      name: 'Store A Test',
      variantA: { label: 'A' },
      variantB: { label: 'B' },
      observationDays: 7,
    });

    await expect(t.mutation(api.abTesting.concludeTest, {
      testId: createResult.testId,
      storeId: 'ab-store-b',
      winner: 'A',
    })).rejects.toThrow();
  });

  it('variant assignment during session creation', async () => {
    await t.mutation(api.abTesting.createTest, {
      storeId: 'ab-assign-store',
      name: 'Assign Test',
      variantA: { label: 'Control', probeDelaySec: 5 },
      variantB: { label: 'Test', probeDelaySec: 10 },
      observationDays: 7,
    });

    const result = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'ab-assign-session',
      storeId: 'ab-assign-store',
      pageUrl: 'https://store.com',
      referrer: '',
      userAgent: 'test',
    });

    expect(result.sessionId).toBe('ab-assign-session');
  });

  it('getTestResults returns insufficient data for low volume', async () => {
    const createResult: any = await t.mutation(api.abTesting.createTest, {
      storeId: 'ab-insufficient',
      name: 'Insufficient Data',
      variantA: { label: 'A' },
      variantB: { label: 'B' },
      observationDays: 7,
    });

    const results: any = await t.query(api.abTesting.getTestResults, {
      testId: createResult.testId,
      storeId: 'ab-insufficient',
    });

    expect(results.analysis.insufficientData).toBe(true);
    expect(results.test.statsA).toBeDefined();
    expect(results.test.statsB).toBeDefined();
  });
});
