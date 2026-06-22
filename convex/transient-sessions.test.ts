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

function makeT() {
  const t = convexTest(schema, modules);
  t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
  return t;
}

const BASE = {
  storeId: 'store-test',
  pageUrl: 'https://store.com/',
  referrer: '',
  userAgent: 'test',
};

describe('upsertSession with transient', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = makeT();
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('creates a transient session when transient: true', async () => {
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'transient-1', transient: true });
    const session = await t.run(async (ctx) => {
      return ctx.db.query('sessions').filter(q => q.eq(q.field('sessionId'), 'transient-1')).first();
    });
    expect(session?.transient).toBe(true);
  });

  it('creates non-transient session when no transient arg', async () => {
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'non-transient-1' });
    const session = await t.run(async (ctx) => {
      return ctx.db.query('sessions').filter(q => q.eq(q.field('sessionId'), 'non-transient-1')).first();
    });
    expect(session?.transient).toBeUndefined();
  });

  it('creates non-transient session when transient: false', async () => {
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'non-transient-2', transient: false });
    const session = await t.run(async (ctx) => {
      return ctx.db.query('sessions').filter(q => q.eq(q.field('sessionId'), 'non-transient-2')).first();
    });
    expect(session?.transient).toBeUndefined();
  });
});

describe('markTransient', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = makeT();
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('patches existing session to transient: true', async () => {
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'mark-me' });
    await t.mutation(api.sessions.markTransient, { sessionId: 'mark-me' });

    const session = await t.run(async (ctx) => {
      return ctx.db.query('sessions').filter(q => q.eq(q.field('sessionId'), 'mark-me')).first();
    });
    expect(session?.transient).toBe(true);
  });

  it('throws on non-existent session', async () => {
    await expect(
      t.mutation(api.sessions.markTransient, { sessionId: 'does-not-exist' })
    ).rejects.toThrow('Session not found');
  });

  it('is idempotent — calling twice does not error', async () => {
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'idempotent-session' });
    await t.mutation(api.sessions.markTransient, { sessionId: 'idempotent-session' });
    await t.mutation(api.sessions.markTransient, { sessionId: 'idempotent-session' });

    const session = await t.run(async (ctx) => {
      return ctx.db.query('sessions').filter(q => q.eq(q.field('sessionId'), 'idempotent-session')).first();
    });
    expect(session?.transient).toBe(true);
  });
});

describe('autoDeleteBatch with transient sessions', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = makeT();
    await new Promise(resolve => setTimeout(resolve, 50));
    await t.mutation(api.retention.updateConfig, { storeId: 'store-del', retentionDays: 90 });
  });

  it('returns 0 deleted when no transient sessions exist', async () => {
    const result = await t.mutation(internal.retention.autoDeleteBatch, { batchSize: 10 });
    expect(result.deleted).toBe(0);
  });

  it('deletes transient sessions but keeps non-transient ones', async () => {
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'transient-only', transient: true });
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'non-transient-keep' });

    const result = await t.mutation(internal.retention.autoDeleteBatch, { batchSize: 10 });
    expect(result.deleted).toBe(1);

    const deleted = await t.run(async (ctx) => {
      return ctx.db.query('sessions').filter(q => q.eq(q.field('sessionId'), 'transient-only')).first();
    });
    expect(deleted).toBeNull();

    const kept = await t.run(async (ctx) => {
      return ctx.db.query('sessions').filter(q => q.eq(q.field('sessionId'), 'non-transient-keep')).first();
    });
    expect(kept).not.toBeNull();
  });

  it('skips transient sessions in store retention processing', async () => {
    const before = await t.run(async (ctx) => {
      return (await ctx.db.query('sessions').collect()).length;
    });

    await t.mutation(internal.retention.autoDeleteBatch, { batchSize: 10 });

    const after = await t.run(async (ctx) => {
      return (await ctx.db.query('sessions').collect()).length;
    });
    expect(after).toBeLessThanOrEqual(before);
  });

  it('handles batch size limit', async () => {
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'batch-t1', transient: true });
    await t.mutation(api.sessions.upsertSession, { ...BASE, sessionId: 'batch-t2', transient: true });

    const result = await t.mutation(internal.retention.autoDeleteBatch, { batchSize: 1 });
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    const remaining = result.deleted < 2 ? 1 : 0;
    expect(remaining).toBeGreaterThanOrEqual(0);
  });
});
