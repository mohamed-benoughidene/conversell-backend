/// <reference types="vite/client" />
import { test, fc } from '@fast-check/vitest';
import { twoProportionZTest } from './abStats';

const validN = fc.integer({ min: 1, max: 10000 });

test.prop([validN, validN], { numRuns: 200 })(
  'zScore is always finite',
  (n1, n2) => {
    const x1 = fc.sample(fc.integer({ min: 0, max: n1 }), 1)[0];
    const x2 = fc.sample(fc.integer({ min: 0, max: n2 }), 1)[0];
    const result = twoProportionZTest(x1, n1, x2, n2);
    return Number.isFinite(result.zScore);
  },
);

test.prop([validN, validN], { numRuns: 200 })(
  'pValue is always between 0 and 1',
  (n1, n2) => {
    const x1 = fc.sample(fc.integer({ min: 0, max: n1 }), 1)[0];
    const x2 = fc.sample(fc.integer({ min: 0, max: n2 }), 1)[0];
    const result = twoProportionZTest(x1, n1, x2, n2);
    return result.pValue >= 0 && result.pValue <= 1;
  },
);

test.prop([validN, validN], { numRuns: 200 })(
  'significant implies pValue < 0.05',
  (n1, n2) => {
    const x1 = fc.sample(fc.integer({ min: 0, max: n1 }), 1)[0];
    const x2 = fc.sample(fc.integer({ min: 0, max: n2 }), 1)[0];
    const result = twoProportionZTest(x1, n1, x2, n2);
    return !result.significant || result.pValue < 0.05;
  },
);

test.prop([validN, validN], { numRuns: 100 })(
  'equal rates produce significance false and zScore ~0',
  (n1, n2) => {
    const p = Math.random();
    const x1 = Math.round(p * n1);
    const x2 = Math.round(p * n2);
    const result = twoProportionZTest(x1, n1, x2, n2);
    return !result.significant && Math.abs(result.zScore) < 3;
  },
);

test.prop([fc.integer({ min: 10, max: 100 })], { numRuns: 50 })(
  'large gap is always significant',
  (n) => {
    const result = twoProportionZTest(0, n, n, n);
    return result.significant;
  },
);

test.prop([validN], { numRuns: 100 })(
  'lift is 0 when both proportions are equal',
  (n) => {
    const x = fc.sample(fc.integer({ min: 0, max: n }), 1)[0];
    const result = twoProportionZTest(x, n, x, n);
    return result.lift === 0;
  },
);

test.prop([validN], { numRuns: 50 })(
  'zero-n groups return pValue 1 and no significance',
  (n) => {
    const x = fc.sample(fc.integer({ min: 0, max: n }), 1)[0];
    const result = twoProportionZTest(x, n, 0, 0);
    expect(result.pValue).toBe(1);
    expect(result.significant).toBe(false);
  },
);
