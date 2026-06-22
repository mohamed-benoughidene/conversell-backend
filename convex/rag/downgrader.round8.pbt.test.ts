import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { applyDowngrade } from './downgrader';
import { BUDGET_DOWNGRADE_PCT } from './config';

const complexityGen = fc.constantFrom<'simple' | 'medium' | 'complex' | 'persuasion'>(
  'simple', 'medium', 'complex', 'persuasion',
);

const classificationGen = fc.record({
  complexity: complexityGen,
  reason: fc.string(),
  downgradedFrom: fc.constantFrom(null, null, 'simple', 'medium', 'complex'),
});

describe('applyDowngrade - Round 8 - 80% threshold behavior', () => {
  test.prop([classificationGen, fc.double({ min: 0, max: 2, noNaN: true }), fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: cost exactly at 80% of budget triggers downgrade but NOT hardStop',
    (classification, _, budgetLimit) => {
      const totalCost = budgetLimit * BUDGET_DOWNGRADE_PCT;
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result.hardStop).toBe(false);
      if (classification.complexity === 'complex') {
        expect(result.complexity).toBe('medium');
      } else if (classification.complexity === 'medium') {
        expect(result.complexity).toBe('simple');
      }
    },
  );

  test.prop([classificationGen, fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: cost between 80% and 100% causes downgrade but NOT hardStop',
    (classification, budgetLimit) => {
      const pct80 = budgetLimit * BUDGET_DOWNGRADE_PCT;
      const pct100 = budgetLimit;
      const totalCost = pct80 + (pct100 - pct80) * 0.5;
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result.hardStop).toBe(false);
    },
  );

  test.prop([fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: complex → medium at 80% threshold',
    (budgetLimit) => {
      const totalCost = budgetLimit * BUDGET_DOWNGRADE_PCT;
      const classification = { complexity: 'complex' as const, reason: 'test', downgradedFrom: null };
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result.complexity).toBe('medium');
      expect(result.downgradedFrom).toBe('complex');
      expect(result.hardStop).toBe(false);
    },
  );

  test.prop([fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: medium → simple at 80% threshold',
    (budgetLimit) => {
      const totalCost = budgetLimit * BUDGET_DOWNGRADE_PCT;
      const classification = { complexity: 'medium' as const, reason: 'test', downgradedFrom: null };
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result.complexity).toBe('simple');
      expect(result.downgradedFrom).toBe('medium');
      expect(result.hardStop).toBe(false);
    },
  );

  test.prop([fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: simple unchanged at 80% threshold',
    (budgetLimit) => {
      const totalCost = budgetLimit * BUDGET_DOWNGRADE_PCT;
      const classification = { complexity: 'simple' as const, reason: 'test', downgradedFrom: null };
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result.complexity).toBe('simple');
      expect(result.hardStop).toBe(false);
    },
  );

  test.prop([fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: persuasion unchanged at 80% threshold',
    (budgetLimit) => {
      const totalCost = budgetLimit * BUDGET_DOWNGRADE_PCT;
      const classification = { complexity: 'persuasion' as const, reason: 'test', downgradedFrom: null };
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result.complexity).toBe('persuasion');
      expect(result.hardStop).toBe(false);
    },
  );

  test.prop([classificationGen, fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: cost below 80% produces no downgrade and no hardStop',
    (classification, budgetLimit) => {
      const totalCost = budgetLimit * BUDGET_DOWNGRADE_PCT * 0.5;
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result.hardStop).toBe(false);
      expect(result.complexity).toBe(classification.complexity);
    },
  );

  test.prop([classificationGen, fc.double({ min: 0, max: 2, noNaN: true }), fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: cost >= budgetLimit always causes hardStop with complexity simple',
    (classification, _, budgetLimit) => {
      const totalCost = budgetLimit * 1.5;
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result.hardStop).toBe(true);
      expect(result.complexity).toBe('simple');
    },
  );
});

describe('applyDowngrade - Round 8 - Structural invariants', () => {
  test.prop([classificationGen, fc.double({ min: 0, max: 2, noNaN: true }), fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: output always has the required fields',
    (classification, totalCost, budgetLimit) => {
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(result).toHaveProperty('complexity');
      expect(result).toHaveProperty('reason');
      expect(result).toHaveProperty('hardStop');
      expect(typeof result.hardStop).toBe('boolean');
      expect(['simple', 'medium', 'complex', 'persuasion']).toContain(result.complexity);
    },
  );

  test.prop([classificationGen, fc.double({ min: 0, max: 2, noNaN: true }), fc.double({ min: 0.01, max: 1, noNaN: true })])(
    'invariance: reason is always a string',
    (classification, totalCost, budgetLimit) => {
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      expect(typeof result.reason).toBe('string');
    },
  );
});
