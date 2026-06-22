/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';
import { twoProportionZTest } from './lib/abStats';

describe('twoProportionZTest', () => {
  it('returns no significance with zero sessions', () => {
    const result = twoProportionZTest(0, 0, 0, 0);
    expect(result.significant).toBe(false);
    expect(result.pValue).toBe(1);
  });

  it('returns no significance with one zero-n group', () => {
    const result = twoProportionZTest(5, 100, 0, 0);
    expect(result.significant).toBe(false);
    expect(result.lift).toBe(0);
  });

  it('returns no significance with equal rates', () => {
    const result = twoProportionZTest(50, 100, 50, 100);
    expect(result.significant).toBe(false);
    expect(result.zScore).toBeCloseTo(0, 5);
    expect(result.lift).toBeCloseTo(0, 5);
  });

  it('detects significant difference with large gap', () => {
    const result = twoProportionZTest(10, 100, 30, 100);
    expect(result.significant).toBe(true);
    expect(result.pValue).toBeLessThan(0.05);
  });

  it('computes correct lift', () => {
    const result = twoProportionZTest(20, 100, 40, 100);
    expect(result.lift).toBeCloseTo(-0.5, 5);
  });

  it('handles extreme p-values (very large sample)', () => {
    const result = twoProportionZTest(100, 1000, 200, 1000);
    expect(result.significant).toBe(true);
    expect(result.pValue).toBeLessThan(0.01);
  });

  it('handles baseline rate of 0', () => {
    const result = twoProportionZTest(0, 100, 5, 100);
    expect(result.zScore).toBeLessThan(0);
    expect(typeof result.significant).toBe('boolean');
  });

  it('handles insufficient data edge case', () => {
    const result = twoProportionZTest(1, 10, 3, 10);
    expect(result).toHaveProperty('zScore');
    expect(result).toHaveProperty('pValue');
    expect(result).toHaveProperty('significant');
  });

  it('handles baseline rate of 0', () => {
    const result = twoProportionZTest(0, 100, 5, 100);
    expect(result.zScore).toBeLessThan(0);
    expect(typeof result.significant).toBe('boolean');
  });
});
