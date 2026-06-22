import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { checkBudget } from './conversation/llmGenerators';
import { checkSubscriptionAccess } from './polar';
import { validateTransition } from './stateMachine';
import { checkMessageLimit, classifyUncertainty } from './conversation';

// ============================================================
// PBT-201: checkBudget — exhaustive numeric edge cases
// ============================================================

describe('checkBudget — random valid + pathological inputs (PBT-201)', () => {
  const validCost = fc.double({ min: 0, max: 100, noDefaultInfinity: true, noNaN: true });
  const validLimit = fc.double({ min: 0, max: 100, noDefaultInfinity: true, noNaN: true });

  test.prop([validCost, validLimit])(
    'invariance: remaining is always non-negative for valid numeric inputs',
    (totalCost, sessionBudgetLimit) => {
      const b = checkBudget({ totalCost }, { sessionBudgetLimit });
      expect(b.remaining).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(b.remaining)).toBe(true);
    },
  );

  test.prop([validCost, validLimit])(
    'invariance: budgetExhausted === (current >= limit)',
    (totalCost, sessionBudgetLimit) => {
      const b = checkBudget({ totalCost }, { sessionBudgetLimit });
      expect(b.budgetExhausted).toBe(b.current >= b.limit);
    },
  );

  test.prop([validCost, validLimit])(
    'invariance: warning === (current >= limit * 0.8)',
    (totalCost, sessionBudgetLimit) => {
      const b = checkBudget({ totalCost }, { sessionBudgetLimit });
      expect(b.budgetWarning).toBe(b.current >= b.limit * 0.8);
    },
  );

  test.prop([validCost, validLimit])(
    'invariance: remaining = max(0, limit - current)',
    (totalCost, sessionBudgetLimit) => {
      const b = checkBudget({ totalCost }, { sessionBudgetLimit });
      expect(b.remaining).toBe(Math.max(0, b.limit - b.current));
    },
  );

  const pathologicalCost = fc.oneof(
    fc.constant(NaN),
    fc.constant(Infinity),
    fc.constant(-Infinity),
    fc.constant(null),
    fc.constant(undefined),
    fc.constant('' as any),
    fc.constant('abc' as any),
    fc.constant([] as any),
    fc.constant({} as any),
  );

  test.prop([pathologicalCost, validLimit])(
    'invariance: pathological totalCost falls back to 0, outputs remain valid',
    (badCost, sessionBudgetLimit) => {
      const b = checkBudget({ totalCost: badCost }, { sessionBudgetLimit });
      expect(b.current).toBe(0);
      expect(typeof b.current).toBe('number');
      expect(Number.isFinite(b.current)).toBe(true);
      expect(typeof b.limit).toBe('number');
      expect(typeof b.remaining).toBe('number');
      expect(b.remaining).toBeGreaterThanOrEqual(0);
    },
  );

  const pathologicalLimit = fc.oneof(
    fc.constant(NaN),
    fc.constant(Infinity),
    fc.constant(-Infinity),
    fc.constant(null),
    fc.constant(undefined),
    fc.double({ min: -100, max: -0.0001, noNaN: true }),
    fc.constant('' as any),
    fc.constant('abc' as any),
    fc.constant([] as any),
    fc.constant({} as any),
    fc.constant(true as any),
    fc.constant(false as any),
  );

  const lowCostGen = fc.double({ min: 0, max: 0.09, noDefaultInfinity: true, noNaN: true });

  test.prop([lowCostGen, pathologicalLimit])(
    'invariance: pathological sessionBudgetLimit falls back to 0.10, outputs remain valid',
    (totalCost, badLimit) => {
      const b = checkBudget({ totalCost }, { sessionBudgetLimit: badLimit });
      expect(b.limit).toBe(0.10);
      expect(typeof b.limit).toBe('number');
      expect(Number.isFinite(b.limit)).toBe(true);
      expect(b.current).toBe(totalCost);
      expect(typeof b.remaining).toBe('number');
      expect(b.remaining).toBeGreaterThanOrEqual(0);
    },
  );

  test.prop([validCost, validLimit])(
    'invariance: exhaustion implies remaining is 0',
    (totalCost, sessionBudgetLimit) => {
      fc.pre(totalCost >= sessionBudgetLimit);
      const b = checkBudget({ totalCost }, { sessionBudgetLimit });
      expect(b.remaining).toBe(0);
      expect(b.budgetExhausted).toBe(true);
    },
  );

  const safeCostGen = fc.double({ min: 0, max: 0.07999, noDefaultInfinity: true, noNaN: true });

  test.prop([safeCostGen, fc.constant(0.10)])(
    'invariance: below-warning cost produces no warning',
    (totalCost) => {
      const b = checkBudget({ totalCost }, { sessionBudgetLimit: 0.10 });
      expect(b.budgetWarning).toBe(false);
    },
  );

  test.prop([fc.double({ min: 0.09, max: 0.09999, noDefaultInfinity: true, noNaN: true })])(
    'invariance: between 90% and 99.99% produces warning but not exhausted',
    (totalCost) => {
      const b = checkBudget({ totalCost }, { sessionBudgetLimit: 0.10 });
      expect(b.budgetWarning).toBe(true);
      expect(b.budgetExhausted).toBe(false);
    },
  );
});

// ============================================================
// PBT-202: checkSubscriptionAccess — full status × tier × count
// ============================================================

describe('checkSubscriptionAccess — full status × tier × count (PBT-202)', () => {
  const statuses = ['active', 'past_due', 'cancelled', 'suspended', 'incomplete'] as const;
  const tiers = ['free', 'pro'] as const;
  const boundaryCounts = [0, 1, 49, 50, 51, 100] as const;

  for (const tier of tiers) {
    for (const status of statuses) {
      for (const count of boundaryCounts) {
        test(`invariance: tier=${tier}, status=${status}, count=${count}`, () => {
          const result = checkSubscriptionAccess({
            subscriptionTier: tier,
            subscriptionStatus: status,
            conversationsThisMonth: count,
          });
          if (tier === 'pro' && status === 'active') {
            expect(result.allowed).toBe(true);
            expect(result.reason).toBeUndefined();
          } else if (tier === 'pro' && status === 'cancelled') {
            // cancelled pro gets free tier fallback (unlimited, no count cap)
            expect(result.allowed).toBe(true);
            expect(result.reason).toBeUndefined();
          } else if (tier === 'pro' && status !== 'active') {
            expect(result.allowed).toBe(false);
            expect(result.reason).toBe('Subscription is not active');
          } else if (count >= 50) {
            expect(result.allowed).toBe(false);
            expect(result.reason).toContain('monthly conversation limit');
          } else {
            expect(result.allowed).toBe(true);
          }
        });
      }
    }
  }

  test('invariance: undefined conversationsThisMonth treated as 0 for free + active', () => {
    const r = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'active' });
    expect(r.allowed).toBe(true);
  });

  test('invariance: undefined conversationsThisMonth treated as 0 for free + cancelled', () => {
    const r = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'cancelled' });
    expect(r.allowed).toBe(true);
  });

  test('invariance: undefined subscriptionTier (free default) with 60 conversations is blocked', () => {
    const r = checkSubscriptionAccess({ conversationsThisMonth: 60 });
    expect(r.allowed).toBe(false);
  });

  test('invariance: undefined subscriptionTier (free default) with 10 conversations is allowed', () => {
    const r = checkSubscriptionAccess({ conversationsThisMonth: 10 });
    expect(r.allowed).toBe(true);
  });

  test('invariance: pro + active bypasses any conversation count', () => {
    const r = checkSubscriptionAccess({ subscriptionTier: 'pro', subscriptionStatus: 'active', conversationsThisMonth: 9999 });
    expect(r.allowed).toBe(true);
  });

  test('invariance: pro + undefined status is blocked (non-active)', () => {
    const r = checkSubscriptionAccess({ subscriptionTier: 'pro', conversationsThisMonth: 5 });
    expect(r.allowed).toBe(false);
    expect(r.reason).toBe('Subscription is not active');
  });

  test('invariance: return value always has the correct shape', () => {
    const result = checkSubscriptionAccess({ subscriptionTier: 'free', subscriptionStatus: 'active', conversationsThisMonth: 25 });
    expect(typeof result.allowed).toBe('boolean');
    if (result.reason) {
      expect(typeof result.reason).toBe('string');
    }
  });
});

// ============================================================
// PBT-203: validateTransition — 6×6 state matrix
// ============================================================

describe('validateTransition — 6×6 exhaustive matrix (PBT-203)', () => {
  const STATES = ['idle', 'probing', 'active', 'paused', 'dismissed', 'resolved'] as const;
  const ALLOWED: Record<string, string[]> = {
    idle: ['probing', 'active', 'paused', 'dismissed', 'resolved'],
    probing: ['active', 'paused', 'dismissed', 'resolved'],
    active: ['paused', 'dismissed', 'resolved'],
    paused: ['active', 'dismissed', 'resolved'],
    dismissed: ['active', 'resolved'],
    resolved: ['active'],
  };

  for (const from of STATES) {
    for (const to of STATES) {
      const expectedAllowed = ALLOWED[from].includes(to);

      if (expectedAllowed) {
        test(`invariance: ${from} → ${to} does not throw`, () => {
          expect(() => validateTransition(from, to)).not.toThrow();
        });
      } else {
        test(`invariance: ${from} → ${to} throws`, () => {
          expect(() => validateTransition(from, to)).toThrow(/Invalid state transition/);
        });
      }
    }
  }

  const unknownStates = ['', '  ', 'unknown', 'resolved ', 'IDLE', 'Active', 'null', 'undefined'] as const;
  for (const state of unknownStates) {
    test(`invariance: unknown from-state "${state}" throws`, () => {
      expect(() => validateTransition(state, 'active')).toThrow(/Invalid state transition/);
    });

    test(`invariance: unknown to-state "${state}" throws from idle`, () => {
      if (state !== 'idle' && !['', '  ', 'unknown', 'resolved ', 'IDLE', 'Active', 'null', 'undefined'].slice(0, 8).includes(state)) {
        // skip redundant
      }
      expect(() => validateTransition('idle', state)).toThrow(/Invalid state transition/);
    });
  }

  const stateGen = fc.constantFrom(...STATES);
  test.prop([stateGen, stateGen])(
    'invariance: self-transitions always throw (no state can stay in same state)',
    (from) => {
      expect(() => validateTransition(from, from)).toThrow(/Invalid state transition/);
    },
  );
});

// ============================================================
// PBT-204: checkMessageLimit — 0 to 100 messages
// ============================================================

describe('checkMessageLimit — 0 to 100 messages (PBT-204)', () => {
  test.prop([fc.integer({ min: 0, max: 49 })])(
    'invariance: < 50 messages returns limited: false',
    (length) => {
      const r = checkMessageLimit({ length });
      expect(r.limited).toBe(false);
    },
  );

  test.prop([fc.integer({ min: 50, max: 100 })])(
    'invariance: >= 50 messages returns limited: true with message',
    (length) => {
      const r = checkMessageLimit({ length });
      expect(r.limited).toBe(true);
      expect(typeof r.message).toBe('string');
      expect(r.message.length).toBeGreaterThan(0);
    },
  );

  test.prop([fc.integer({ min: 0, max: 100 })])(
    'invariance: output is always well-typed',
    (length) => {
      const r = checkMessageLimit({ length });
      if (r.limited) {
        expect(typeof (r as { limited: true; message: string }).message).toBe('string');
      } else {
        expect((r as { limited: false }).limited).toBe(false);
      }
    },
  );

  test('boundary: exactly 0 messages is allowed', () => {
    expect(checkMessageLimit({ length: 0 }).limited).toBe(false);
  });

  test('boundary: exactly 49 messages is allowed', () => {
    expect(checkMessageLimit({ length: 49 }).limited).toBe(false);
  });

  test('boundary: exactly 50 messages is limited', () => {
    expect(checkMessageLimit({ length: 50 }).limited).toBe(true);
  });

  test('boundary: exactly 51 messages is limited', () => {
    expect(checkMessageLimit({ length: 51 }).limited).toBe(true);
  });
});

// ============================================================
// PBT-205: classifyUncertainty — empty, boundary, keyword combos
// ============================================================

describe('classifyUncertainty — empty/boundary/keyword (PBT-205)', () => {
  test('invariance: empty response with null RAG context has no uncertainty', () => {
    const r = classifyUncertainty('', null);
    expect(r.hasUncertainty).toBe(false);
    expect(r.uncertaintyReasons).toEqual([]);
  });

  test('invariance: empty response with undefined RAG context has no uncertainty', () => {
    const r = classifyUncertainty('', undefined);
    expect(r.hasUncertainty).toBe(false);
    expect(r.uncertaintyReasons).toEqual([]);
  });

  const UNCERTAINTY_KEYWORDS = [
    "i'm not sure", "i don't know", "i'm not certain",
    "let me connect you", "i can't answer that",
  ];

  for (const kw of UNCERTAINTY_KEYWORDS) {
    test(`invariance: keyword "${kw}" triggers keyword_match`, () => {
      const r = classifyUncertainty(kw, null);
      expect(r.hasUncertainty).toBe(true);
      expect(r.uncertaintyReasons).toContain('keyword_match');
    });
  }

  test('invariance: keyword match is case-insensitive', () => {
    const r = classifyUncertainty("I'M NOT SURE", null);
    expect(r.hasUncertainty).toBe(true);
    expect(r.uncertaintyReasons).toContain('keyword_match');
  });

  test('invariance: keyword in longer sentence is detected', () => {
    const r = classifyUncertainty("Actually, i'm not sure about that answer", null);
    expect(r.hasUncertainty).toBe(true);
    expect(r.uncertaintyReasons).toContain('keyword_match');
  });

  test('invariance: ragContextData.empty === true adds self_reflection', () => {
    const r = classifyUncertainty('Here is the product info.', { empty: true });
    expect(r.hasUncertainty).toBe(true);
    expect(r.uncertaintyReasons).toContain('self_reflection');
  });

  test('invariance: ragContextData with empty chunks adds self_reflection', () => {
    const r = classifyUncertainty('Here is the product info.', { chunks: [] });
    expect(r.hasUncertainty).toBe(true);
    expect(r.uncertaintyReasons).toContain('self_reflection');
  });

  test('invariance: low similarity (< 0.85) + keyword adds both reasons', () => {
    const r = classifyUncertainty("i'm not sure about this.", { chunks: [{ similarity: 0.5 }] });
    expect(r.hasUncertainty).toBe(true);
    expect(r.uncertaintyReasons).toContain('low_rag_similarity');
    expect(r.uncertaintyReasons).toContain('keyword_match');
  });

  test('invariance: high similarity (>= 0.85) does NOT add low_rag_similarity', () => {
    const r = classifyUncertainty('I can answer that clearly.', { chunks: [{ similarity: 0.95 }] });
    expect(r.uncertaintyReasons).not.toContain('low_rag_similarity');
    expect(r.uncertaintyReasons).not.toContain('keyword_match');
    expect(r.hasUncertainty).toBe(false);
  });

  test('invariance: boundary at exactly 0.85 similarity does not trigger low_rag_similarity', () => {
    const r = classifyUncertainty('Clear answer.', { chunks: [{ similarity: 0.85 }] });
    expect(r.uncertaintyReasons).not.toContain('low_rag_similarity');
  });

  test('invariance: boundary at 0.849999 similarity triggers low_rag_similarity', () => {
    const r = classifyUncertainty('Vague.', { chunks: [{ similarity: 0.849999 }] });
    expect(r.uncertaintyReasons).toContain('low_rag_similarity');
  });

  test('invariance: null similarity in chunk defaults to 0, triggers low_rag_similarity', () => {
    const r = classifyUncertainty('Vague.', { chunks: [{ similarity: null as any }] });
    expect(r.uncertaintyReasons).toContain('low_rag_similarity');
  });

  test('invariance: undefined similarity in chunk defaults to 0, triggers low_rag_similarity', () => {
    const r = classifyUncertainty('Vague.', { chunks: [{} as any] });
    expect(r.uncertaintyReasons).toContain('low_rag_similarity');
  });

  test('invariance: mixed chunks use max similarity', () => {
    const r = classifyUncertainty('Answer.', { chunks: [{ similarity: 0.5 }, { similarity: 0.9 }] });
    expect(r.uncertaintyReasons).not.toContain('low_rag_similarity');
  });

  const responseGen = fc.string({ minLength: 1, maxLength: 200 });

  test.prop([responseGen])(
    'invariance: output always has valid shape regardless of response content',
    (response) => {
      const r = classifyUncertainty(response, null);
      expect(Array.isArray(r.uncertaintyReasons)).toBe(true);
      expect(typeof r.hasUncertainty).toBe('boolean');
      for (const reason of r.uncertaintyReasons) {
        expect(typeof reason).toBe('string');
        expect(reason.length).toBeGreaterThan(0);
      }
    },
  );

  const ragChunksGen = fc.array(
    fc.record({
      similarity: fc.oneof(fc.double({ min: 0, max: 1 }), fc.constant(undefined as any)),
    }),
    { minLength: 0, maxLength: 10 },
  );

  test.prop([responseGen, ragChunksGen])(
    'invariance: output shape is always correct regardless of RAG chunks',
    (response, chunks) => {
      const r = classifyUncertainty(response, { chunks });
      expect(Array.isArray(r.uncertaintyReasons)).toBe(true);
      expect(typeof r.hasUncertainty).toBe('boolean');
    },
  );
});
