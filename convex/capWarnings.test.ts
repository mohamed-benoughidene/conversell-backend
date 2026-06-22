import { describe, expect, it, beforeAll } from 'vitest';
import { convexTest } from 'convex-test';
import schema from './schema';
import { internal } from './_generated/api';

const modules = import.meta.glob('./**/*.ts');

const BASE_STORE = {
  storeId: 'cap-test',
  wpSiteUrl: 'https://cap-test.com',
  ownerEmail: 'cap@test.com',
  apiKeyEncrypted: '',
  apiKeyStatus: 'valid' as const,
  status: 'active' as const,
  syncStatus: 'synced' as const,
  subscriptionTier: 'starter' as const,
  subscriptionStatus: 'active' as const,
  conversationsThisMonth: 0,
  conversationMonth: '2026-06',
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

describe('checkAndIncrementConversationCount — cap warning thresholds', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('below 80%: no cap email sent, flags remain false', async () => {
    const storeId = 'cap-below80';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', { ...BASE_STORE, storeId, conversationsThisMonth: 394 });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.utilizationPercent).toBe(79); // round((394+1)/500*100) = 79

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent80Percent).toBeFalsy();
    expect((store as any).emailSent100Percent).toBeFalsy();
  });

  it('at exactly 80%: 80% cap warning fires', async () => {
    const storeId = 'cap-at80';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', { ...BASE_STORE, storeId, conversationsThisMonth: 399 });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.utilizationPercent).toBe(80); // round((399+1)/500*100) = 80

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent80Percent).toBe(true);
    expect((store as any).emailSent100Percent).toBeFalsy();
  });

  it('at >100%: 100% block email fires', async () => {
    const storeId = 'cap-over100';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', { ...BASE_STORE, storeId, conversationsThisMonth: 500 });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.overLimit).toBe(true);
    expect(result.utilizationPercent).toBe(100); // Math.round(501/500*100) = 100

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent100Percent).toBe(true);
  });

  it('at exact limit: 100% email fires', async () => {
    const storeId = 'cap-exact-100';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', { ...BASE_STORE, storeId, conversationsThisMonth: 499 });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.overLimit).toBe(true); // 500 >= 500
    expect(result.allowed).toBe(false);

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent100Percent).toBe(true);
  });

  it('anti-spam: 80% email only sent once', async () => {
    const storeId = 'cap-80-dupe';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        ...BASE_STORE, storeId,
        conversationsThisMonth: 399,
        emailSent80Percent: true,
      });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.utilizationPercent).toBe(80);

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent80Percent).toBe(true);
  });

  it('anti-spam: 100% email only sent once', async () => {
    const storeId = 'cap-100-dupe';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        ...BASE_STORE, storeId,
        conversationsThisMonth: 500,
        emailSent100Percent: true,
      });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.overLimit).toBe(true);

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent100Percent).toBe(true);
  });

  it('anti-spam: exact limit with guard pre-set: no duplicate 100% email', async () => {
    const storeId = 'cap-100-exact-dupe';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        ...BASE_STORE, storeId,
        conversationsThisMonth: 499,
        emailSent100Percent: true,
      });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.overLimit).toBe(true);

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent100Percent).toBe(true);
  });

  it('month rollover resets email sent flags and counter', async () => {
    const storeId = 'cap-rollover';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        ...BASE_STORE, storeId,
        conversationsThisMonth: 490,
        conversationMonth: '2026-05',
        emailSent80Percent: true,
        emailSent100Percent: true,
      });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.conversationsThisMonth).toBe(1); // reset to 0, then +1

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).conversationsThisMonth).toBe(1);
    expect((store as any).conversationMonth).toBe('2026-06');
    expect((store as any).emailSent80Percent).toBeFalsy();
    expect((store as any).emailSent100Percent).toBeFalsy();
  });

  it('free tier 50-cap: at 49 → allowed, 80% fires at 40', async () => {
    const storeId = 'cap-free-49';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        ...BASE_STORE, storeId,
        subscriptionTier: 'free',
        conversationsThisMonth: 39,
      });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.allowed).toBe(true);
    expect(result.conversationsThisMonth).toBe(40);
    expect(result.utilizationPercent).toBe(80);
    expect(result.conversationLimit).toBe(50);

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent80Percent).toBe(true);
  });

  it('free tier 50-cap: at 50 → blocked, 100% fires', async () => {
    const storeId = 'cap-free-50';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        ...BASE_STORE, storeId,
        subscriptionTier: 'free',
        conversationsThisMonth: 50,
      });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.allowed).toBe(false);
    expect(result.overLimit).toBe(true);
    expect(result.conversationsThisMonth).toBe(51);

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent100Percent).toBe(true);
  });

  it('pro tier: unlimited, no caps, no emails', async () => {
    const storeId = 'cap-pro-unlimited';
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        ...BASE_STORE, storeId,
        subscriptionTier: 'pro',
        conversationsThisMonth: 9999,
      });
    });

    const result = await t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId });
    expect(result.allowed).toBe(true);
    expect(result.overLimit).toBe(false);
    expect(result.utilizationPercent).toBe(0);
    expect(result.conversationLimit).toBe(Infinity);

    const store = await t.run(async (ctx) => {
      return await ctx.db.query('stores').withIndex('by_storeId', (q) => q.eq('storeId', storeId)).first();
    });
    expect((store as any).emailSent80Percent).toBeFalsy();
    expect((store as any).emailSent100Percent).toBeFalsy();
  });
});
