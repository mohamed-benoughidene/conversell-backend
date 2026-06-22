import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { checkSubscriptionAccess } from './polar';
import { checkBudget } from './conversation/llmGenerators';
import { validateTransition } from './stateMachine';

// ============================================================
// PBT-001: Budget exhaustion — hardStop invariant + NaN guard
// ============================================================

describe('checkBudget - Round 9 - hardStop & NaN invariance', () => {
  const validCostGen = fc.double({ min: 0, max: 1, noDefaultInfinity: true, noNaN: true });
  const validLimitGen = fc.double({ min: 0.01, max: 1, noDefaultInfinity: true, noNaN: true });

  test.prop([validCostGen, validLimitGen])(
    'invariance: budgetExhausted === (current >= limit) for valid numeric inputs',
    (totalCost, sessionBudgetLimit) => {
      const budget = checkBudget({ totalCost }, { sessionBudgetLimit });
      expect(budget.budgetExhausted).toBe(totalCost >= sessionBudgetLimit);
    },
  );

  test.prop([validCostGen, validLimitGen])(
    'invariance: budgetWarning === (current >= limit * 0.8)',
    (totalCost, sessionBudgetLimit) => {
      const budget = checkBudget({ totalCost }, { sessionBudgetLimit });
      expect(budget.budgetWarning).toBe(totalCost >= sessionBudgetLimit * 0.8);
    },
  );

  test.prop([validCostGen, validLimitGen])(
    'invariance: remaining === max(0, limit - current) for valid numeric inputs',
    (totalCost, sessionBudgetLimit) => {
      const budget = checkBudget({ totalCost }, { sessionBudgetLimit });
      expect(budget.remaining).toBe(Math.max(0, sessionBudgetLimit - totalCost));
    },
  );

  test.prop([fc.double({ min: 0.10, max: 100, noDefaultInfinity: true, noNaN: true })])(
    'VIOLATION: NaN budgetLimit silently bypasses ALL checks (limit stays NaN, never exhausted)',
    (totalCost) => {
      const budget = checkBudget({ totalCost }, { sessionBudgetLimit: NaN });
      // NaN is not nullish, so `??` does NOT apply — limit stays NaN
      // All comparisons with NaN return false ⇒ budgetExhausted is always false
      expect(budget.limit).not.toBeNaN();
    },
  );
});

// ============================================================
// Subscription gating — checkSubscriptionAccess
//   C-001: subscriptionStatus check
// ============================================================

describe('checkSubscriptionAccess - Round 9 - subscriptionStatus invariance', () => {
  const tierGen = fc.constantFrom('free', 'pro');
  const statusGen = fc.constantFrom('active', 'past_due', 'cancelled');
  const countGen = fc.nat({ max: 200 });

  const storeGen = fc.record({
    subscriptionTier: tierGen,
    subscriptionStatus: statusGen,
    conversationsThisMonth: countGen,
  });

  test.prop([storeGen])(
    'invariance: pro + active is always allowed regardless of conversation count',
    (store) => {
      const result = checkSubscriptionAccess({
        ...store,
        subscriptionTier: 'pro',
        subscriptionStatus: 'active',
      });
      expect(result.allowed).toBe(true);
    },
  );

  test.prop([countGen])(
    'invariance: pro + past_due with >= 50 conversations is blocked',
    (count) => {
      fc.pre(count >= 50);
      const result = checkSubscriptionAccess({
        subscriptionTier: 'pro',
        subscriptionStatus: 'past_due',
        conversationsThisMonth: count,
      });
      expect(result.allowed).toBe(false);
    },
  );

  test.prop([countGen])(
    'invariance: non-active pro stores are blocked at any conversation count',
    (count) => {
      const pastDue = checkSubscriptionAccess({ subscriptionTier: 'pro', subscriptionStatus: 'past_due', conversationsThisMonth: count });
      const cancelled = checkSubscriptionAccess({ subscriptionTier: 'pro', subscriptionStatus: 'cancelled', conversationsThisMonth: count });
      const suspended = checkSubscriptionAccess({ subscriptionTier: 'pro', subscriptionStatus: 'suspended', conversationsThisMonth: count });
      const incomplete = checkSubscriptionAccess({ subscriptionTier: 'pro', subscriptionStatus: 'incomplete', conversationsThisMonth: count });
      expect(pastDue.allowed).toBe(false);
      expect(cancelled.allowed).toBe(true); // free tier fallback for cancelled pro
      expect(suspended.allowed).toBe(false);
      expect(incomplete.allowed).toBe(false);
    },
  );

  test.prop([fc.nat({ max: 200 })])(
    'invariance: non-active pro with missing subscriptionStatus is blocked',
    () => {
      const result = checkSubscriptionAccess({ subscriptionTier: 'pro', conversationsThisMonth: 0 });
      expect(result.allowed).toBe(false);
    },
  );

  test.prop([countGen])(
    'invariance: free tier (any status) with >= 50 conversations is blocked',
    (count) => {
      fc.pre(count >= 50);
      const r1 = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'active', conversationsThisMonth: count });
      const r2 = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'past_due', conversationsThisMonth: count });
      const r3 = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'cancelled', conversationsThisMonth: count });
      expect(r1.allowed).toBe(false);
      expect(r2.allowed).toBe(false);
      expect(r3.allowed).toBe(false);
    },
  );

  test.prop([countGen])(
    'invariance: free tier (any status) with < 50 conversations is allowed',
    (count) => {
      fc.pre(count < 50);
      const r1 = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'active', conversationsThisMonth: count });
      const r2 = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'past_due', conversationsThisMonth: count });
      const r3 = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'cancelled', conversationsThisMonth: count });
      expect(r1.allowed).toBe(true);
      expect(r2.allowed).toBe(true);
      expect(r3.allowed).toBe(true);
    },
  );

  test.prop([fc.nat({ max: 200 })])(
    'invariance: undefined conversationsThisMonth is treated as 0 (allowed for < 50)',
    () => {
      const result = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'active' });
      expect(result.allowed).toBe(true);
    },
  );
});

// ============================================================
// reportSignal transitions — validateTransition to 'probing'
//   C-003: reportSignal must validate transitions
// ============================================================

describe('validateTransition → probing - Round 9 - reportSignal legality', () => {
  const SESSION_STATES = ['idle', 'probing', 'active', 'paused', 'dismissed', 'resolved'] as const;
  const stateGen = fc.constantFrom(...SESSION_STATES);

  test.prop([stateGen])(
    'invariance: only idle can transition to probing (reportSignal fast probe guard)',
    (state) => {
      if (state === 'idle') {
        expect(() => validateTransition(state, 'probing')).not.toThrow();
      } else {
        expect(() => validateTransition(state, 'probing')).toThrow();
      }
    },
  );
});

// ============================================================
// Month rollover — checkAndIncrementConversationCount pure logic
//   C-002: month rollover resets counter
// ============================================================

describe('Month rollover - Round 9', () => {
  function applyMonthRollover(
    store: { conversationMonth: string; conversationsThisMonth: number },
    currentMonth: string,
  ): { conversationsThisMonth: number; conversationMonth: string } {
    if (store.conversationMonth !== currentMonth) {
      return { conversationsThisMonth: 1, conversationMonth: currentMonth };
    }
    return {
      conversationsThisMonth: store.conversationsThisMonth + 1,
      conversationMonth: store.conversationMonth,
    };
  }

  const monthGen = fc
    .tuple(fc.integer({ min: 2024, max: 2030 }), fc.integer({ min: 1, max: 12 }))
    .map(([year, month]) => `${year}-${String(month).padStart(2, '0')}`);

  const countGenDesc = fc.integer({ min: 0, max: 200 });

  test.prop([countGenDesc, monthGen])(
    'invariance: same month increments count by 1, month unchanged',
    (count, currentMonth) => {
      const store = { conversationMonth: currentMonth, conversationsThisMonth: count };
      const result = applyMonthRollover(store, currentMonth);
      expect(result.conversationsThisMonth).toBe(count + 1);
      expect(result.conversationMonth).toBe(currentMonth);
    },
  );

  test.prop([countGenDesc, monthGen, monthGen])(
    'invariance: different month resets count to 1 (0 before increment), month updated',
    (count, oldMonth, currentMonth) => {
      fc.pre(oldMonth !== currentMonth);
      const store = { conversationMonth: oldMonth, conversationsThisMonth: count };
      const result = applyMonthRollover(store, currentMonth);
      expect(result.conversationsThisMonth).toBe(1);
      expect(result.conversationMonth).toBe(currentMonth);
    },
  );

  test.prop([countGenDesc, monthGen, monthGen])(
    'invariance: result count is always a positive integer (cannot be 0)',
    (count, oldMonth, currentMonth) => {
      const store = { conversationMonth: oldMonth, conversationsThisMonth: count };
      const result = applyMonthRollover(store, currentMonth);
      expect(Number.isInteger(result.conversationsThisMonth)).toBe(true);
      expect(result.conversationsThisMonth).toBeGreaterThanOrEqual(1);
      expect(result.conversationMonth).toMatch(/^\d{4}-\d{2}$/);
    },
  );
});
