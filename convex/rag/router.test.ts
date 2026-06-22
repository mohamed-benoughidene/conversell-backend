import { describe, it, expect } from 'vitest';
import { getRetrievalPlan } from './router';

describe('getRetrievalPlan', () => {
  it('should return empty indexes for simple queries', () => {
    const plan = getRetrievalPlan('simple');
    expect(plan.indexes).toEqual([]);
    expect(plan.limit).toBe(0);
  });

  it('should return catalog only for medium queries', () => {
    const plan = getRetrievalPlan('medium');
    expect(plan.indexes).toEqual(['catalog']);
    expect(plan.limit).toBe(3);
  });

  it('should return catalog and policies for complex queries', () => {
    const plan = getRetrievalPlan('complex');
    expect(plan.indexes).toEqual(['catalog', 'policies']);
    expect(plan.limit).toBe(3);
  });

  it('should return qa and objections for persuasion queries', () => {
    const plan = getRetrievalPlan('persuasion');
    expect(plan.indexes).toEqual(['qa', 'objections']);
    expect(plan.limit).toBe(3);
  });
});
