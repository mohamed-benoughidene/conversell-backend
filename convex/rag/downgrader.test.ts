import { describe, it, expect } from 'vitest';
import { applyDowngrade } from './downgrader';

describe('applyDowngrade', () => {
  it('should not downgrade when cost below 80% of budget', () => {
    const result = applyDowngrade({ complexity: 'complex', reason: 'test', downgradedFrom: null }, 0.05, 0.10);
    expect(result.complexity).toBe('complex');
    expect(result.hardStop).toBe(false);
  });

  // ---- Kill EqualityOperator (>= → >) at exact boundary ----
  it('should downgrade at exact boundary cost + EPSILON == threshold', () => {
    // 0.8 - 1e-9 + EPSILON = 0.8 exactly; 1.0 * 0.8 = 0.8
    // >= triggers downgrade (original); > would NOT (mutant)
    const result = applyDowngrade(
      { complexity: 'complex', reason: 'test', downgradedFrom: null },
      0.8 - 1e-9, 1.0
    );
    expect(result.complexity).toBe('medium');
    expect(result.downgradedFrom).toBe('complex');
    expect(result.hardStop).toBe(false);
  });

  // ---- Kill EqualityOperator (>= → >) at exact hard-stop boundary ----
  it('should hard stop at exact budget boundary (cost + EPSILON == budget)', () => {
    // budget - 1e-9 + EPSILON = budget exactly
    // >= triggers hardStop (original); > would NOT (mutant)
    const result = applyDowngrade(
      { complexity: 'complex', reason: 'test', downgradedFrom: null },
      0.10 - 1e-9, 0.10
    );
    expect(result.hardStop).toBe(true);
    expect(result.complexity).toBe('simple');
  });

  // ---- Existing test already at 80% exact boundary ---
  it('should downgrade complex to medium at 80% of budget', () => {
    const result = applyDowngrade({ complexity: 'complex', reason: 'test', downgradedFrom: null }, 0.08, 0.10);
    expect(result.complexity).toBe('medium');
    expect(result.downgradedFrom).toBe('complex');
    expect(result.hardStop).toBe(false);
    // Kill StringLiteral + ArithmeticOperator on reason template
    expect(result.reason).toContain('Downgraded from complex to medium');
    expect(result.reason).toContain('cost 0.0800');  // totalCost.toFixed(4)
    expect(result.reason).toContain('80% of budget'); // 0.08/0.10*100 = 80
  });

  it('should downgrade medium to simple at 80% of budget', () => {
    const result = applyDowngrade({ complexity: 'medium', reason: 'test', downgradedFrom: null }, 0.08, 0.10);
    expect(result.complexity).toBe('simple');
    expect(result.downgradedFrom).toBe('medium');
    // Kill StringLiteral + ArithmeticOperator on reason template
    expect(result.reason).toContain('Downgraded from medium to simple');
    expect(result.reason).toContain('cost 0.0800');
    expect(result.reason).toContain('80% of budget'); // 0.08/0.10*100 = 80
  });

  it('should not downgrade simple at 80% of budget', () => {
    const result = applyDowngrade({ complexity: 'simple', reason: 'test', downgradedFrom: null }, 0.08, 0.10);
    expect(result.complexity).toBe('simple');
    expect(result.downgradedFrom).toBeNull();
  });

  it('should not downgrade persuasion at 80% of budget', () => {
    const result = applyDowngrade({ complexity: 'persuasion', reason: 'test', downgradedFrom: null }, 0.08, 0.10);
    expect(result.complexity).toBe('persuasion');
    expect(result.downgradedFrom).toBeNull();
  });

  it('should hard stop at 100% of budget', () => {
    const result = applyDowngrade({ complexity: 'complex', reason: 'test', downgradedFrom: null }, 0.10, 0.10);
    expect(result.complexity).toBe('simple');
    expect(result.hardStop).toBe(true);
  });

  it('should hard stop when cost exceeds budget', () => {
    const result = applyDowngrade({ complexity: 'medium', reason: 'test', downgradedFrom: null }, 0.15, 0.10);
    expect(result.hardStop).toBe(true);
    expect(result.complexity).toBe('simple');
  });

  // ---- Kill mutations: hardStop with simple / persuasion classifications ----
  it('should hard stop with simple classification (downgradedFrom null)', () => {
    const result = applyDowngrade({ complexity: 'simple', reason: 'test', downgradedFrom: null }, 0.10, 0.10);
    expect(result.hardStop).toBe(true);
    expect(result.complexity).toBe('simple');
    expect(result.downgradedFrom).toBeNull();
  });

  it('should hard stop with persuasion classification (downgradedFrom preserved)', () => {
    const result = applyDowngrade({ complexity: 'persuasion', reason: 'test', downgradedFrom: null }, 0.15, 0.10);
    expect(result.hardStop).toBe(true);
    expect(result.complexity).toBe('simple');
    expect(result.downgradedFrom).toBe('persuasion');
  });

  // ---- Kill mutations on the downgrade conditional cascade ----
  it('should not double-downgrade already-downgraded complex input', () => {
    // If classification.downgradedFrom is already set (e.g., 'complex'), a mutation
    // that swaps the inner if-blocks should still produce the same output.
    const result = applyDowngrade(
      { complexity: 'complex', reason: 'test', downgradedFrom: 'complex' },
      0.08, 0.10
    );
    expect(result.complexity).toBe('medium');
    expect(result.downgradedFrom).toBe('complex');
    expect(result.hardStop).toBe(false);
  });

  // ---- Kill EPSILON / arithmetic boundary mutations ----
  it('should downgrade at just-below-budget (EPSILON keeps boundary exact)', () => {
    // cost at 90% of budget — above downgrade threshold but below hard-stop.
    // With EPSILON added: 0.09 + 1e-9 still < 0.10  (no hard-stop)
    //                     0.09 + 1e-9 >= 0.08    (triggers downgrade)
    const result = applyDowngrade(
      { complexity: 'medium', reason: 'test', downgradedFrom: null },
      0.09, 0.10
    );
    expect(result.hardStop).toBe(false);
    expect(result.complexity).toBe('simple');
  });

  // ---- Kill string literal mutations on hardStop reason ----
  it('should include "Hard stop" in the hard-stop reason string', () => {
    const result = applyDowngrade({ complexity: 'medium', reason: 'test', downgradedFrom: null }, 0.15, 0.10);
    expect(result.reason).toContain('Hard stop');
    expect(result.reason).toContain('exceeds budget');
  });

  // ---- Kill mutation: downgradedFrom in the non-downgrade return ----
  it('should preserve original downgradedFrom when not downgrading', () => {
    const result = applyDowngrade(
      { complexity: 'simple', reason: 'test', downgradedFrom: 'medium' },
      0.05, 0.10
    );
    expect(result.complexity).toBe('simple');
    expect(result.downgradedFrom).toBe('medium');
    expect(result.hardStop).toBe(false);
  });

  it('should return hardStop false in the final fallthrough path', () => {
    // persuasion at 80% — goes through outer if (>= 80%) but neither inner if matches
    const result = applyDowngrade(
      { complexity: 'persuasion', reason: 'test', downgradedFrom: null },
      0.09, 0.10
    );
    expect(result.hardStop).toBe(false);
    expect(result.complexity).toBe('persuasion');
  });
});
