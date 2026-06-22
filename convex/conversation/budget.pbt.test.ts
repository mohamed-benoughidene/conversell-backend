import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { checkBudget } from './llmGenerators';

describe('checkBudget - Property-Based', () => {
  const costGen = fc.double({ min: 0, max: 0.50, noDefaultInfinity: true, noNaN: true });
  const limitGen = fc.double({ min: 0.01, max: 1, noDefaultInfinity: true, noNaN: true });
  const sessionGen = costGen.map(c => ({ totalCost: c }));
  const storeGen = limitGen.map(l => ({ sessionBudgetLimit: l }));
  const nullSessionGen = fc.constant({});
  const nullStoreGen = fc.constant({});

  test.prop([sessionGen, storeGen])(
    'invariance: remaining is always non-negative',
    (session, store) => {
      const budget = checkBudget(session, store);
      expect(budget.remaining).toBeGreaterThanOrEqual(0);
    },
  );

  test.prop([sessionGen, storeGen])(
    'invariance: budgetExhausted <=> current >= limit',
    (session, store) => {
      const budget = checkBudget(session, store);
      expect(budget.budgetExhausted).toBe(budget.current >= budget.limit);
    },
  );

  test.prop([sessionGen, storeGen])(
    'invariance: budgetWarning <=> current >= limit * 0.8 (computed at test time)',
    (session, store) => {
      const budget = checkBudget(session, store);
      const warningThreshold = budget.limit * 0.8;
      expect(budget.budgetWarning).toBe(budget.current >= warningThreshold);
    },
  );

  test.prop([sessionGen, storeGen])(
    'invariance: budgetExhausted implies remaining is zero',
    (session, store) => {
      const budget = checkBudget(session, store);
      if (budget.budgetExhausted) {
        expect(budget.remaining).toBe(0);
      }
    },
  );

  test.prop([sessionGen, storeGen])(
    'invariance: remaining + current == limit when not exhausted; remaining=0 when exhausted',
    (session, store) => {
      const budget = checkBudget(session, store);
      if (budget.current < budget.limit) {
        expect(budget.remaining + budget.current).toBeCloseTo(budget.limit);
      } else {
        expect(budget.remaining).toBe(0);
        expect(budget.budgetExhausted).toBe(true);
      }
    },
  );

  test.prop([costGen])(
    'invariance: default limit is 0.10 when store has no sessionBudgetLimit',
    (totalCost) => {
      const budget = checkBudget({ totalCost }, {});
      expect(budget.limit).toBe(0.10);
    },
  );

  test.prop([limitGen])(
    'invariance: default current is 0 when session has no totalCost',
    (sessionBudgetLimit) => {
      const budget = checkBudget({}, { sessionBudgetLimit });
      expect(budget.current).toBe(0);
    },
  );

  test.prop([nullSessionGen, nullStoreGen])(
    'invariance: all defaults when both arguments are empty',
    () => {
      const budget = checkBudget({}, {});
      expect(budget.limit).toBe(0.10);
      expect(budget.current).toBe(0);
      expect(budget.remaining).toBe(0.10);
      expect(budget.budgetExhausted).toBe(false);
      expect(budget.budgetWarning).toBe(false);
    },
  );

  test.prop([sessionGen, storeGen])(
    'invariance: warning threshold is 80% of limit (not a hardcoded 0.08)',
    (session, store) => {
      const budget = checkBudget(session, store);
      const warningAt = budget.limit * 0.8;
      if (budget.current >= warningAt) {
        expect(budget.budgetWarning).toBe(true);
      } else {
        expect(budget.budgetWarning).toBe(false);
      }
    },
  );

  test.prop([sessionGen, storeGen])(
    'invariance: remaining = max(0, limit - current)',
    (session, store) => {
      const budget = checkBudget(session, store);
      const expected = Math.max(0, budget.limit - budget.current);
      expect(budget.remaining).toBe(expected);
    },
  );
});
