/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const STORE_ID = 'dashboard-integration-test-store';

async function seedStore(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    await ctx.db.insert('stores', {
      storeId: STORE_ID,
      wpSiteUrl: 'https://test-store.example.com',
      ownerEmail: 'owner@test-store.example.com',
      apiKeyEncrypted: 'enc-test-key',
      apiKeyStatus: 'valid',
      status: 'active',
      syncStatus: 'synced',
      subscriptionTier: 'pro',
      subscriptionStatus: 'active',
      conversationsThisMonth: 0,
      conversationMonth: new Date().toISOString().slice(0, 7),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });
}

describe('dashboardData', () => {
  describe('Objections CRUD', () => {
    it('should create, list, update, and remove an objection', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      // CREATE
      const createResult: any = await t.mutation(api.objections.create, {
        storeId: STORE_ID,
        objection: 'Your prices are too high',
        triggerPhrases: ['too expensive', 'high price', 'cost too much'],
        responseTemplate: 'I understand your concern. Let me walk you through the value you get...',
        tags: ['pricing', 'value'],
        variables: {},
      });
      expect(createResult.objectionId).toBeDefined();
      const objectionId = createResult.objectionId;

      // LIST
      const listResult = await t.query(api.objections.list, {
        storeId: STORE_ID,
        paginationOpts: { numItems: 25, cursor: null },
      });
      expect(listResult.page).toHaveLength(1);
      expect(listResult.page[0].objection).toBe('Your prices are too high');

      // UPDATE
      const updateResult = await t.mutation(api.objections.update, {
        objectionId,
        storeId: STORE_ID,
        objection: 'Your prices are too high (updated)',
      });
      expect(updateResult.success).toBe(true);

      // VERIFY UPDATE
      const listAfterUpdate = await t.query(api.objections.list, {
        storeId: STORE_ID,
        paginationOpts: { numItems: 25, cursor: null },
      });
      expect(listAfterUpdate.page).toHaveLength(1);
      expect(listAfterUpdate.page[0].objection).toBe('Your prices are too high (updated)');

      // REMOVE
      const removeResult = await t.mutation(api.objections.remove, {
        objectionId,
        storeId: STORE_ID,
      });
      expect(removeResult.success).toBe(true);

      // VERIFY GONE
      const listAfterRemove = await t.query(api.objections.list, {
        storeId: STORE_ID,
        paginationOpts: { numItems: 25, cursor: null },
      });
      expect(listAfterRemove.page).toHaveLength(0);
    });

    it('should list objections with tag filter', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      await t.mutation(api.objections.create, {
        storeId: STORE_ID,
        objection: 'Shipping takes too long',
        triggerPhrases: ['shipping time', 'delivery'],
        responseTemplate: 'Most orders ship within 24 hours...',
        tags: ['shipping', 'logistics'],
        variables: {},
      });

      await t.mutation(api.objections.create, {
        storeId: STORE_ID,
        objection: 'I can find cheaper elsewhere',
        triggerPhrases: ['cheaper', 'better price'],
        responseTemplate: 'We price match any competitor...',
        tags: ['pricing'],
        variables: {},
      });

      const allResult = await t.query(api.objections.list, {
        storeId: STORE_ID,
        paginationOpts: { numItems: 25, cursor: null },
      });
      expect(allResult.page).toHaveLength(2);

      const pricingFiltered = await t.query(api.objections.list, {
        storeId: STORE_ID,
        paginationOpts: { numItems: 25, cursor: null },
        tagFilter: 'pricing',
      });
      expect(pricingFiltered.page).toHaveLength(1);
      expect(pricingFiltered.page[0].objection).toContain('cheaper');
    });
  });

  describe('QA CRUD', () => {
    it('should create, list, update, and remove a QA pair', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      // CREATE
      const createResult: any = await t.mutation(api.qa.create, {
        storeId: STORE_ID,
        question: 'What is your return policy?',
        answer: 'We offer 30-day returns on all items.',
        source: 'dashboard',
        approvedBy: 'admin@test-store.example.com',
      });
      expect(createResult.qaId).toBeDefined();
      const qaId = createResult.qaId;

      // LIST
      const listResult = await t.query(api.qa.list, {
        storeId: STORE_ID,
        paginationOpts: { numItems: 25, cursor: null },
      });
      expect(listResult.page).toHaveLength(1);
      expect(listResult.page[0].question).toBe('What is your return policy?');
      expect(listResult.page[0].source).toBe('dashboard');

      // UPDATE
      const updateResult = await t.mutation(api.qa.update, {
        qaId,
        storeId: STORE_ID,
        answer: 'We offer 60-day returns on all items.',
      });
      expect(updateResult.success).toBe(true);

      // VERIFY UPDATE
      const listAfterUpdate = await t.query(api.qa.list, {
        storeId: STORE_ID,
        paginationOpts: { numItems: 25, cursor: null },
      });
      expect(listAfterUpdate.page).toHaveLength(1);
      expect(listAfterUpdate.page[0].answer).toBe('We offer 60-day returns on all items.');

      // DELETE
      const removeResult = await t.mutation(api.qa.remove, {
        qaId,
        storeId: STORE_ID,
      });
      expect(removeResult.success).toBe(true);

      // VERIFY GONE
      const listAfterRemove = await t.query(api.qa.list, {
        storeId: STORE_ID,
        paginationOpts: { numItems: 25, cursor: null },
      });
      expect(listAfterRemove.page).toHaveLength(0);
    });

    it('should detect duplicate QA questions', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      const r1 = await t.mutation(api.qa.create, {
        storeId: STORE_ID,
        question: 'Do you ship internationally?',
        answer: 'Yes, we ship worldwide.',
        source: 'dashboard',
        approvedBy: 'admin@test-store.example.com',
      });
      expect(r1.duplicateWarning).toBeNull();

      const r2 = await t.mutation(api.qa.create, {
        storeId: STORE_ID,
        question: 'Do you ship internationally?',
        answer: 'We ship to most countries.',
        source: 'dashboard',
        approvedBy: 'admin@test-store.example.com',
      });
      expect(r2.duplicateWarning).toContain('already exists');
    });
  });

  describe('A/B Tests', () => {
    it('should create, query, conclude, and list A/B tests', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      // CREATE
      const createResult = await t.mutation(api.abTesting.createTest, {
        storeId: STORE_ID,
        name: 'Probe timing test',
        variantA: { label: 'Control (5s)' },
        variantB: { label: 'Test (15s)', probeDelaySec: 15 },
        observationDays: 14,
      });
      expect(createResult.testId).toBeDefined();
      const testId = createResult.testId;

      // GET ACTIVE TEST
      const activeTest = await t.query(api.abTesting.getActiveTest, {
        storeId: STORE_ID,
      });
      expect(activeTest).not.toBeNull();
      expect(activeTest!.name).toBe('Probe timing test');
      expect(activeTest!.status).toBe('active');
      expect(activeTest!.variantA.label).toBe('Control (5s)');
      expect(activeTest!.variantB.probeDelaySec).toBe(15);
      expect(activeTest!.statsA.totalSessions).toBe(0);
      expect(activeTest!.statsB.totalSessions).toBe(0);

      // GET TEST RESULTS (insufficient data since no sessions assigned)
      const resultsBefore = await t.query(api.abTesting.getTestResults, {
        testId,
        storeId: STORE_ID,
      });
      expect(resultsBefore.test.status).toBe('active');
      expect(resultsBefore.analysis.insufficientData).toBe(true);
      expect(resultsBefore.analysis.recommendation).toContain('Insufficient data');

      // LIST TESTS (should show active)
      const listBefore = await t.query(api.abTesting.listTests, {
        storeId: STORE_ID,
      });
      expect(listBefore).toHaveLength(1);
      expect(listBefore[0].name).toBe('Probe timing test');
      expect(listBefore[0].status).toBe('active');

      // CONCLUDE TEST
      const concludeResult = await t.mutation(api.abTesting.concludeTest, {
        testId,
        storeId: STORE_ID,
        winner: 'B',
      });
      expect(concludeResult.success).toBe(true);

      // Active should be null now
      const activeAfter = await t.query(api.abTesting.getActiveTest, {
        storeId: STORE_ID,
      });
      expect(activeAfter).toBeNull();

      // List should now show concluded
      const listAfter = await t.query(api.abTesting.listTests, {
        storeId: STORE_ID,
      });
      expect(listAfter).toHaveLength(1);
      expect(listAfter[0].status).toBe('concluded');
      expect(listAfter[0].winner).toBe('B');

      // Test results should show concluded state
      const resultsAfter = await t.query(api.abTesting.getTestResults, {
        testId,
        storeId: STORE_ID,
      });
      expect(resultsAfter.test.status).toBe('concluded');
      expect(resultsAfter.test.winner).toBe('B');
    });

    it('should cancel an active test', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      const { testId } = await t.mutation(api.abTesting.createTest, {
        storeId: STORE_ID,
        name: 'Cancel test',
        variantA: { label: 'Control' },
        variantB: { label: 'Test' },
      });

      await t.mutation(api.abTesting.cancelTest, {
        testId,
        storeId: STORE_ID,
      });

      const active = await t.query(api.abTesting.getActiveTest, {
        storeId: STORE_ID,
      });
      expect(active).toBeNull();

      const list = await t.query(api.abTesting.listTests, {
        storeId: STORE_ID,
      });
      expect(list).toHaveLength(1);
      expect(list[0].status).toBe('cancelled');
    });
  });

  describe('Revenue Attribution', () => {
    it('should query attributions and dispute an attributed one', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      const now = Date.now();
      const sessionId = 'attribution-test-session';
      const conversationId = 'attribution-test-conv';

      let attributedId: string;
      let disputedId: string;
      let anonymizedId: string;

      // Insert attributions directly (createAttribution is internalMutation)
      await t.run(async (ctx) => {
        attributedId = await ctx.db.insert('revenueAttributions', {
          storeId: STORE_ID,
          orderId: 'order-1',
          orderTotal: 99.99,
          sessionId,
          conversationId,
          attributionTimestamp: now - 3600000,
          turnCount: 5,
          lastAgentMessageTimestamp: now - 3600000,
          status: 'attributed',
        });

        disputedId = await ctx.db.insert('revenueAttributions', {
          storeId: STORE_ID,
          orderId: 'order-2',
          orderTotal: 49.99,
          sessionId,
          conversationId,
          attributionTimestamp: now - 7200000,
          turnCount: 3,
          lastAgentMessageTimestamp: now - 7200000,
          status: 'disputed',
          disputedAt: now - 3600000,
          disputeReason: 'Customer was going to buy anyway',
        });

        anonymizedId = await ctx.db.insert('revenueAttributions', {
          storeId: STORE_ID,
          orderId: 'order-3',
          orderTotal: 29.99,
          sessionId,
          conversationId,
          attributionTimestamp: now - 10800000,
          turnCount: 2,
          lastAgentMessageTimestamp: now - 10800000,
          status: 'anonymized',
        });
      });

      // GET REVENUE ATTRIBUTION
      const result = await t.query(api.analytics.getRevenueAttribution, {
        storeId: STORE_ID,
        dateFrom: now - 86400000,
        dateTo: now,
      });

      // All 3 attributions counted, but only $99.99 attributed revenue
      expect(result.attributionCount).toBe(3);
      expect(result.totalAttributedRevenue).toBe(99.99);
      expect(result.attributions).toHaveLength(3);

      const attributedEntry = result.attributions.find(
        (a: any) => a.status === 'attributed',
      );
      expect(attributedEntry).toBeDefined();
      expect(attributedEntry!.orderTotal).toBe(99.99);
      expect(attributedEntry!.disputeWindowOpen).toBe(true);

      // DISPUTE THE ATTRIBUTED ONE
      const disputeResult = await t.mutation(api.analytics.disputeAttribution, {
        attributionId: attributedId! as any,
        storeId: STORE_ID,
        disputeReason: 'Customer added to cart before chat started',
      });
      expect(disputeResult.success).toBe(true);

      // Query again — should have 0 attributed revenue
      const afterDispute = await t.query(api.analytics.getRevenueAttribution, {
        storeId: STORE_ID,
        dateFrom: now - 86400000,
        dateTo: now,
      });
      expect(afterDispute.totalAttributedRevenue).toBe(0);

      const disputedEntry = afterDispute.attributions.find(
        (a: any) => a.disputeReason === 'Customer added to cart before chat started',
      );
      expect(disputedEntry).toBeDefined();
      expect(disputedEntry!.status).toBe('disputed');

      // Try disputing the already-disputed one — should fail
      const reDispute = await t.mutation(api.analytics.disputeAttribution, {
        attributionId: disputedId! as any,
        storeId: STORE_ID,
        disputeReason: 'Another reason',
      });
      expect(reDispute.success).toBe(false);
      expect(reDispute.error).toBe('already_disputed');
    });
  });

  describe('Metric Snapshots', () => {
    it('should query latest snapshot, sparkline data, and period comparison', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      const now = Date.now();

      // Insert 3 snapshots with different computedAt timestamps
      await t.run(async (ctx) => {
        // Oldest
        await ctx.db.insert('metricSnapshots', {
          storeId: STORE_ID,
          windowStart: now - 7200000,
          windowEnd: now - 3600000,
          engagementRate: 0.3,
          avgTurnLength: 4,
          objectionSuccessRate: 0.5,
          dropOffDistribution: JSON.stringify({ '1': 10, '2': 5 }),
          recoveryRate: 0.1,
          unansweredRate: 0.2,
          unfaithfulClaimRate: 0,
          totalSessions: 50,
          totalAttributedRevenue: 500,
          ragHealthStatus: 'green',
          computedAt: now - 3600000,
        });

        // Middle (computedAt just before current window to avoid boundary overlap)
        await ctx.db.insert('metricSnapshots', {
          storeId: STORE_ID,
          windowStart: now - 3600000,
          windowEnd: now,
          engagementRate: 0.5,
          avgTurnLength: 6,
          objectionSuccessRate: 0.7,
          dropOffDistribution: JSON.stringify({ '1': 8, '3': 3 }),
          recoveryRate: 0.25,
          unansweredRate: 0.15,
          unfaithfulClaimRate: 0.01,
          totalSessions: 80,
          totalAttributedRevenue: 1200,
          ragHealthStatus: 'green',
          computedAt: now - 1805000,
        });

        // Latest
        await ctx.db.insert('metricSnapshots', {
          storeId: STORE_ID,
          windowStart: now - 1800000,
          windowEnd: now,
          engagementRate: 0.65,
          avgTurnLength: 5,
          objectionSuccessRate: 0.8,
          dropOffDistribution: JSON.stringify({ '2': 6, '4': 2 }),
          recoveryRate: 0.3,
          unansweredRate: 0.1,
          unfaithfulClaimRate: 0,
          totalSessions: 100,
          totalAttributedRevenue: 2000,
          ragHealthStatus: 'green',
          computedAt: now,
        });
      });

      // GET LATEST SNAPSHOT (should get the last inserted one by _creationTime desc)
      const latest = await t.query(api.dashboardMetrics.getLatestSnapshot, {
        storeId: STORE_ID,
      });
      expect(latest).not.toBeNull();
      expect(latest!.engagementRate).toBe(0.65);
      expect(latest!.totalSessions).toBe(100);
      expect(latest!.totalAttributedRevenue).toBe(2000);
      expect(latest!.ragHealthStatus).toBe('green');

      // EmbeddingHealth table is empty, so ragHealthDetails reflect that
      expect(latest!.ragHealthDetails).toEqual({
        lastSweepAt: 0,
        successRate: 0,
        totalEmbeddedDocuments: 0,
      });

      // GET SPARKLINE DATA (ordered asc by computedAt)
      const sparkline = await t.query(api.dashboardMetrics.getSparklineData, {
        storeId: STORE_ID,
        dateFrom: now - 86400000,
        dateTo: now,
      });
      expect(sparkline).toHaveLength(3);
      expect(sparkline[0].engagementRate).toBe(0.3);
      expect(sparkline[0].totalSessions).toBe(50);
      expect(sparkline[2].engagementRate).toBe(0.65);
      expect(sparkline[2].totalSessions).toBe(100);

      // GET PERIOD COMPARISON
      const comparison = await t.query(api.dashboardMetrics.getPeriodComparison, {
        storeId: STORE_ID,
        dateFrom: now - 1800000,
        dateTo: now,
      });
      expect(comparison.current).not.toBeNull();
      expect(comparison.prior).not.toBeNull();

      // Current period has only latest (0.65)
      expect(comparison.current!.totalSessions).toBeGreaterThan(0);
      expect(comparison.current!.engagementRate).toBeCloseTo(0.65, 3);
      // Prior period has old (0.3) + mid (0.5) = avg 0.4
      expect(comparison.prior!.totalSessions).toBeGreaterThan(0);
      expect(comparison.prior!.engagementRate).toBeCloseTo(0.4, 3);
    });

    it('should return null from getLatestSnapshot when no snapshots exist', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      const latest = await t.query(api.dashboardMetrics.getLatestSnapshot, {
        storeId: STORE_ID,
      });
      expect(latest).toBeNull();
    });
  });

  describe('Lead Scores', () => {
    it('should return correct lead score counts from sessions', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      const now = Date.now();

      await t.run(async (ctx) => {
        // 2 hot leads
        for (let i = 0; i < 2; i++) {
          await ctx.db.insert('sessions', {
            sessionId: `hot-session-${i}`,
            storeId: STORE_ID,
            visitorCookie: `hot-cookie-${i}`,
            createdAt: now - i * 1000,
            lastSeen: now,
            pageUrl: 'https://test-store.example.com/products',
            productViews: [`prod-${i}`],
            state: 'active',
            leadScore: {
              total: 85 + i,
              needClarity: 20,
              budgetFit: 30,
              timelineUrgency: 25,
              authorityLevel: 10,
              engagementScore: 85,
              classification: 'hot' as const,
            },
          });
        }

        // 3 warm leads
        for (let i = 0; i < 3; i++) {
          await ctx.db.insert('sessions', {
            sessionId: `warm-session-${i}`,
            storeId: STORE_ID,
            visitorCookie: `warm-cookie-${i}`,
            createdAt: now - i * 1000,
            lastSeen: now,
            pageUrl: 'https://test-store.example.com/products',
            productViews: [],
            state: 'idle',
            leadScore: {
              total: 55 + i,
              needClarity: 40,
              budgetFit: 15,
              timelineUrgency: 5,
              authorityLevel: 5,
              engagementScore: 55,
              classification: 'warm' as const,
            },
          });
        }

        // 1 cold lead
        await ctx.db.insert('sessions', {
          sessionId: 'cold-session-0',
          storeId: STORE_ID,
          visitorCookie: 'cold-cookie-0',
          createdAt: now,
          lastSeen: now,
          pageUrl: 'https://test-store.example.com/',
          productViews: [],
          state: 'dismissed',
          leadScore: {
            total: 20,
            needClarity: 60,
            budgetFit: 5,
            timelineUrgency: 2,
            authorityLevel: 3,
            engagementScore: 20,
            classification: 'cold' as const,
          },
        });

        // 1 session with no leadScore (should be excluded from counts)
        await ctx.db.insert('sessions', {
          sessionId: 'no-score-session',
          storeId: STORE_ID,
          visitorCookie: 'no-score-cookie',
          createdAt: now,
          lastSeen: now,
          pageUrl: 'https://test-store.example.com/',
          productViews: [],
          state: 'idle',
        });
      });

      const overview = await t.query(api.sessions.getLeadScoreOverview, {
        storeId: STORE_ID,
      });

      expect(overview.hot).toBe(2);
      expect(overview.warm).toBe(3);
      expect(overview.cold).toBe(1);
      expect(overview.total).toBe(6);
    });

    it('should return zero counts when no sessions have lead scores', async () => {
      const t = convexTest(schema, modules);
      await seedStore(t);

      const now = Date.now();

      await t.run(async (ctx) => {
        // Insert sessions without leadScore
        for (let i = 0; i < 3; i++) {
          await ctx.db.insert('sessions', {
            sessionId: `no-lead-session-${i}`,
            storeId: STORE_ID,
            visitorCookie: `no-lead-cookie-${i}`,
            createdAt: now - i * 1000,
            lastSeen: now,
            pageUrl: 'https://test-store.example.com/',
            productViews: [],
            state: 'idle',
          });
        }
      });

      const overview = await t.query(api.sessions.getLeadScoreOverview, {
        storeId: STORE_ID,
      });

      expect(overview.hot).toBe(0);
      expect(overview.warm).toBe(0);
      expect(overview.cold).toBe(0);
      expect(overview.total).toBe(0);
    });
  });
});
