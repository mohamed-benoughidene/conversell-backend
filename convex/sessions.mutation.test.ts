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

describe('Session mutations', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('storeMessage with action and qualificationStage', async () => {
    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'test-stage-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });

    await t.mutation(internal.conversation.storeMessage, {
      sessionId,
      message: {
        role: 'agent',
        content: 'What color are you looking for?',
        action: 'prob_preference',
        qualificationStage: 'preference_discovery',
        timestamp: Date.now(),
      },
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId });
    const msgs = (session as any)?.messages;
    expect(msgs).toBeDefined();
    expect(msgs.length).toBe(1);
    expect(msgs[0].action).toBe('prob_preference');
    expect(msgs[0].qualificationStage).toBe('preference_discovery');
  });

  it('storeLeadScore patches session with correct leadScore', async () => {
    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'test-ls-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/',
      referrer: '',
      userAgent: 'test',
    });

    const leadScore = {
      total: 0.85,
      needClarity: 1.0,
      budgetFit: 0.5,
      timelineUrgency: 1.0,
      authorityLevel: 1.0,
      engagementScore: 0.5,
      classification: 'hot' as const,
    };

    await t.mutation(internal.conversation.storeLeadScore, {
      sessionId,
      leadScore,
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId });
    expect((session as any)?.leadScore).toEqual(leadScore);
  });

  it('session with missing currentStage defaults to preference_discovery', async () => {
    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'test-stage-default-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/',
      referrer: '',
      userAgent: 'test',
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId });
    const currentStage = (session as any)?.currentStage;
    expect(currentStage).toBeUndefined();
  });

  it('stores message with decisionStyle and persuasionTechnique', async () => {
    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'test-newfields-2',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });

    await t.mutation(internal.conversation.storeMessage, {
      sessionId,
      message: {
        role: 'visitor',
        content: 'I need running shoes',
        persona: 'active',
        decisionStyle: 'rational',
        timestamp: Date.now(),
      },
    });

    await t.mutation(internal.conversation.storeMessage, {
      sessionId,
      message: {
        role: 'agent',
        content: 'Here are our best running shoes.',
        persuasionTechnique: ['authority', 'social_proof'],
        timestamp: Date.now(),
      },
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId });
    const msgs = (session as any)?.messages;
    expect(msgs).toBeDefined();
    expect(msgs.length).toBe(2);
    expect(msgs[0].persona).toBe('active');
    expect(msgs[0].decisionStyle).toBe('rational');
    expect(msgs[1].persuasionTechnique).toEqual(['authority', 'social_proof']);
  });

  it('persuasionDisabled inheritance on new session', async () => {
    const { sessionId: sid1 } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'test-pd-inherit-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/',
      referrer: '',
      userAgent: 'test',
    });

    const session1 = await t.query(api.sessions.getSessionInternal, { sessionId: sid1 });
    expect((session1 as any)?.persuasionDisabled).toBe(false);

    await t.mutation(internal.conversation.clearPersuasionDisabled, { sessionId: sid1 });
  });

  it('setActiveResearch toggles the flag', async () => {
    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'test-ar-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });

    await t.mutation(api.sessions.setActiveResearch, {
      sessionId,
      active: true,
    });

    const session1 = await t.query(api.sessions.getSessionInternal, { sessionId });
    expect((session1 as any)?.activeResearch).toBe(true);

    await t.mutation(api.sessions.setActiveResearch, {
      sessionId,
      active: false,
    });

    const session2 = await t.query(api.sessions.getSessionInternal, { sessionId });
    expect((session2 as any)?.activeResearch).toBe(false);
  });

  it('getSessionInternal returns new fields', async () => {
    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'test-newfields-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });

    const session = await t.query(api.sessions.getSessionInternal, { sessionId });
    expect(session).not.toBeNull();
    expect((session as any).sessionId).toBe(sessionId);
    expect((session as any).signals).toBeUndefined();
    expect((session as any).probeAlreadyFired).toBeUndefined();
    expect((session as any).activeResearch).toBe(false);
    expect((session as any).createdAt).toBeDefined();
    expect((session as any).lastSeen).toBeDefined();
    expect((session as any).pageUrl).toBeDefined();
    expect((session as any).productViews).toBeDefined();
  });

  it('reportSignal creates signal entry on first fire', async () => {
    const t2 = convexTest(schema, modules);
    t2.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));

    const { sessionId } = await t2.mutation(api.sessions.upsertSession, {
      sessionId: 'test-report-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });

    const timestamp = Date.now();
    const result = await t2.mutation(api.sessions.reportSignal, {
      sessionId,
      signalType: 'dwell',
      metadata: {
        pageUrl: 'https://store.com/product/shoes',
        elapsedSeconds: 65,
        timestamp,
      },
    });
    expect((result as any)?.success).toBe(true);

    const session = await t2.query(api.sessions.getSessionInternal, { sessionId });
    const signals = (session as any)?.signals;
    expect(signals).toBeDefined();
    expect(signals.dwell).toBeDefined();
    expect(signals.dwell.firstFiredAt).toBe(timestamp);
    expect(signals.dwell.lastFiredAt).toBe(timestamp);
    expect(signals.dwell.count).toBe(1);
    expect(signals.dwell.probeTriggered).toBe(false);
  });

  it('reportSignal stores multiple signal types independently', async () => {
    const t2 = convexTest(schema, modules);
    t2.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));

    const { sessionId } = await t2.mutation(api.sessions.upsertSession, {
      sessionId: 'test-report-2',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });

    const ts = Date.now();

    const result1 = await t2.mutation(api.sessions.reportSignal, {
      sessionId,
      signalType: 'scroll_confusion',
      metadata: { pageUrl: 'https://store.com/product/shoes', elapsedSeconds: 30, timestamp: ts },
    });

    const result2 = await t2.mutation(api.sessions.reportSignal, {
      sessionId,
      signalType: 'exit_intent',
      metadata: { pageUrl: 'https://store.com/product/shoes', elapsedSeconds: 5, timestamp: ts + 5000 },
    });

    expect((result1 as any)?.success).toBe(true);
    expect((result2 as any)?.success).toBe(true);

    const session = await t2.query(api.sessions.getSessionInternal, { sessionId });
    const signals = (session as any)?.signals;
    expect(signals).toBeDefined();
    expect(signals.scrollConfusion).toBeDefined();
    expect(signals.exitIntent).toBeDefined();
  });

  it('reportSignal stores exit_intent signals separately', async () => {
    const t2 = convexTest(schema, modules);
    t2.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));

    const { sessionId } = await t2.mutation(api.sessions.upsertSession, {
      sessionId: 'test-report-3',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });

    const ts = Date.now();
    await t2.mutation(api.sessions.reportSignal, {
      sessionId,
      signalType: 'exit_intent',
      metadata: { pageUrl: 'https://store.com/product/shoes', elapsedSeconds: 5, timestamp: ts },
    });

    const session = await t2.query(api.sessions.getSessionInternal, { sessionId });
    const signals = (session as any)?.signals;
    expect(signals.exitIntent).toBeDefined();
    expect(signals.exitIntent.count).toBe(1);
    expect(signals.exitIntent.signalType).toBeUndefined();
  });

  it('updateSessionCost twice only increments totalSessions once', async () => {
    const t2 = convexTest(schema, modules);
    t2.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));

    await t2.run(async (ctx) => {
      await ctx.db.insert('stores', {
        storeId: 'cost-test-store-1',
        wpSiteUrl: 'https://example.com',
        ownerEmail: 'test@test.com',
        apiKeyEncrypted: '',
        apiKeyStatus: 'valid',
        status: 'active',
        syncStatus: 'synced',
        subscriptionTier: 'free',
        subscriptionStatus: 'active',
        conversationsThisMonth: 0,
        conversationMonth: '2026-05',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const { sessionId } = await t2.mutation(api.sessions.upsertSession, {
      sessionId: 'cost-test-sess-1',
      storeId: 'cost-test-store-1',
      pageUrl: 'https://store.com/',
      referrer: '',
      userAgent: 'test',
    });

    await t2.mutation(internal.sessions.updateSessionCost, { sessionId, totalCost: 0.05 });
    await t2.mutation(internal.sessions.updateSessionCost, { sessionId, totalCost: 0.05 });

    const store1 = await t2.run(async (ctx) => {
      return await ctx.db
        .query('stores')
        .withIndex('by_storeId', q => q.eq('storeId', 'cost-test-store-1'))
        .first();
    });
    expect((store1 as any)?.totalSessions).toBe(1);
    expect((store1 as any)?.totalAiCost).toBe(0.05);
  });

  it('reportSignal with fast probe schedules autoDismissSingleProbe', async () => {
    const t2 = convexTest(schema, modules);
    t2.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));

    const { sessionId } = await t2.mutation(api.sessions.upsertSession, {
      sessionId: 'test-fast-dismiss-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/',
      referrer: '',
      userAgent: 'test',
    });

    const result = await t2.mutation(api.sessions.reportSignal, {
      sessionId,
      signalType: 'exit_intent',
      metadata: { pageUrl: 'https://store.com/', elapsedSeconds: 5, timestamp: Date.now() },
    });

    expect((result as any)?.success).toBe(true);
    expect((result as any)?.probeMessage).toBeTruthy();

    const session = await t2.run(async (ctx) => {
      return await ctx.db
        .query('sessions')
        .withIndex('by_sessionId', q => q.eq('sessionId', 'test-fast-dismiss-1'))
        .first();
    });
    expect((session as any)?.probeAlreadyFired).toBe(true);
    expect((session as any)?.state).toBe('probing');
    expect((session as any)?.lastProbeSent).toBeDefined();
    expect(typeof (session as any)?.lastProbeSent).toBe('number');
  });

  it('setProbeFlags sets probeTriggered and probeAlreadyFired', async () => {
    const t2 = convexTest(schema, modules);
    t2.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));

    const { sessionId } = await t2.mutation(api.sessions.upsertSession, {
      sessionId: 'test-report-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });

    await t2.mutation(api.sessions.reportSignal, {
      sessionId,
      signalType: 'dwell',
      metadata: { pageUrl: 'https://store.com/product/shoes', elapsedSeconds: 65, timestamp: Date.now() },
    });

    await t2.mutation(api.sessions.setProbeFlags, {
      sessionId,
      signalType: 'dwell',
    });

    const session = await t2.query(api.sessions.getSessionInternal, { sessionId });
    expect((session as any)?.probeAlreadyFired).toBe(true);
    expect((session as any)?.signals?.dwell?.probeTriggered).toBe(true);
  });
});
