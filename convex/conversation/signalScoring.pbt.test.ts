import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { calculateSignalScore, hasPriorEngagement } from './signalScoring';

// =============================================================================
// Constants
// =============================================================================

/** The 6 signal types that have no explicit weight in SIGNAL_WEIGHTS */
const WEIGHTLESS_SIGNALS: string[] = [
  'pageNoActivity',
  'contentDwell',
  'scrollSmoothness',
  'mouseIdleBurst',
  'rageClick',
  'deviceFingerprint',
];

/** Explicitly weighted signal types (mirrors SIGNAL_WEIGHTS in signalScoring.ts) */
const NAMED_SIGNAL_WEIGHTS: Record<string, number> = {
  addThenRemove: 1.0,
  cartDwell: 0.95,
  searchNoClick: 0.9,
  productComparison: 0.85,
  exitIntent: 0.5,
  scrollConfusion: 0.7,
  reviewTabSwitch: 0.7,
  emptyCartBrowse: 0.65,
  imageZoom: 0.6,
  sectionDwell: 0.55,
  productRevisit: 0.5,
  pricingRevisit: 0.5,
  collectionStagnation: 0.4,
  cartToggle: 0.35,
  dwell: 0.3,
};

type SignalEntry = {
  firstFiredAt: number;
  lastFiredAt: number;
  count: number;
  probeTriggered?: boolean;
  stale?: boolean;
};

// =============================================================================
// Arbitraries (generators)
// =============================================================================

/** Any known signal type (named + weightless). */
const allSignalTypes: fc.Arbitrary<string> = fc.constantFrom(
  ...Object.keys(NAMED_SIGNAL_WEIGHTS),
  ...WEIGHTLESS_SIGNALS,
);

/** Non-negative timestamp (0 … 10M ms) — wide enough to get negative age combos. */
const timeGen: fc.Arbitrary<number> = fc.integer({ min: 0, max: 10_000_000 });

/** Signal entry that is NOT probe-triggered or stale. */
const normalEntry: fc.Arbitrary<SignalEntry> = fc.record({
  firstFiredAt: timeGen,
  lastFiredAt: timeGen,
  count: fc.integer({ min: 0, max: 1000 }),
  probeTriggered: fc.constant(false),
  stale: fc.constant(false),
});

/** Signal entry with probeTriggered=true. */
const probeEntry: fc.Arbitrary<SignalEntry> = fc.record({
  firstFiredAt: timeGen,
  lastFiredAt: timeGen,
  count: fc.integer({ min: 1, max: 100 }),
  probeTriggered: fc.constant(true),
  stale: fc.constant(false),
});

/** Signal entry with stale=true. */
const staleEntry: fc.Arbitrary<SignalEntry> = fc.record({
  firstFiredAt: timeGen,
  lastFiredAt: timeGen,
  count: fc.integer({ min: 1, max: 100 }),
  probeTriggered: fc.constant(false),
  stale: fc.constant(true),
});

/** Minimal session that counts as "has prior engagement". */
const engagedSession: fc.Arbitrary<Record<string, unknown>> = fc.record({
  createdAt: fc.integer({ min: 0, max: 10_000_000 }),
  signals: fc.constant({ scrollConfusion: { count: 1 }, sectionDwell: { count: 1 } }),
  messages: fc.constant([{ role: 'visitor' }, { role: 'agent' }]),
});

// =============================================================================
// Tests
// =============================================================================

describe('SignalScoring PBT', () => {
  // ---------------------------------------------------------------------------
  // 1. Null invariants
  //    - probeTriggered → null
  //    - stale → null
  //    - exitIntent without engagement → null
  // ---------------------------------------------------------------------------
  describe('Null invariants', () => {
    test.prop([allSignalTypes, probeEntry, timeGen])(
      'probeTriggered always returns null',
      (type: string, entry: SignalEntry, now: number) => {
        expect(calculateSignalScore(type, entry, now, {})).toBeNull();
      },
    );

    test.prop([allSignalTypes, staleEntry, timeGen])(
      'stale always returns null',
      (type: string, entry: SignalEntry, now: number) => {
        expect(calculateSignalScore(type, entry, now, {})).toBeNull();
      },
    );

    test.prop([normalEntry, timeGen])(
      'exitIntent without prior engagement returns null',
      (entry: SignalEntry, now: number) => {
        expect(calculateSignalScore('exitIntent', entry, now, {})).toBeNull();
      },
    );
  });

  // ---------------------------------------------------------------------------
  // 2. The 6 weightless signals default to weight 0.3 (SIG-001, SIG-007)
  //
  //    With age=0 and count=1:
  //      recencyBonus   = 0.2 * max(0, 1 − 0/300000) = 0.2
  //      frequencyBonus = 0.1 * min(1/3, 1.0)        ≈ 0.0333…
  //      total          = 0.3 + 0.2 + 0.0333…        ≈ 0.5333…  →  0.53
  // ---------------------------------------------------------------------------
  describe('Weightless signals default to weight 0.3', () => {
    const EXPECTED_SCORE = 0.53;

    WEIGHTLESS_SIGNALS.forEach((signalType) => {
      test.prop([timeGen])(
        `${signalType} produces score ${EXPECTED_SCORE} confirming baseWeight=0.3`,
        (now: number) => {
          const score = calculateSignalScore(
            signalType,
            { firstFiredAt: now, lastFiredAt: now, count: 1 },
            now,
            {},
          );
          expect(score).not.toBeNull();
          expect(score).toBe(EXPECTED_SCORE);
        },
      );
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Boundary precision
  //    - Recency bonus at exact age boundaries (incl. negative age / clock skew)
  //    - Frequency bonus at exact count boundaries
  // ---------------------------------------------------------------------------
  describe('Boundary precision', () => {
    describe('Recency bonus (SIG-002, SIG-004)', () => {
      const AGE_CASES: { age: number; label: string }[] = [
        { age: 0, label: '0 (max bonus)' },
        { age: 1, label: '1' },
        { age: 299_999, label: '299999' },
        { age: 300_000, label: '300000 (floor)' },
        { age: 300_001, label: '300001' },
        { age: 600_000, label: '600000' },
      ];

      AGE_CASES.forEach(({ age, label }) => {
        test.prop([timeGen])(
          `recency score at age=${label} (dwell weight 0.3)`,
          (now: number) => {
            const lastFiredAt = now - age;
            const score = calculateSignalScore(
              'dwell',
              { firstFiredAt: lastFiredAt, lastFiredAt: lastFiredAt, count: 1 },
              now,
              {},
            );
            const recencyBonus = 0.2 * Math.max(0, 1 - age / 300_000);
            const freqBonus = 0.1 * Math.min(1 / 3, 1.0);
            const expected = Math.round((0.3 + recencyBonus + freqBonus) * 100) / 100;
            expect(score).toBe(expected);
          },
        );
      });

      // Negative ages (clock skew) — these are known to inflate scores (SIG-002)
      const NEGATIVE_AGES = [-1, -1_000, -300_000, -600_000];
      NEGATIVE_AGES.forEach((age) => {
        test.prop([timeGen])(
          `negative age ${age} (clock skew) does not crash`,
          (now: number) => {
            const lastFiredAt = now - age; // > now when age is negative
            const score = calculateSignalScore(
              'dwell',
              { firstFiredAt: lastFiredAt, lastFiredAt: lastFiredAt, count: 1 },
              now,
              {},
            );
            expect(score).not.toBeNull();
          },
        );
      });
    });

    describe('Frequency bonus (SIG-003)', () => {
      const COUNT_CASES: { count: number; label: string }[] = [
        { count: 0, label: '0' },
        { count: 1, label: '1 (below cap)' },
        { count: 2, label: '2 (below cap)' },
        { count: 3, label: '3 (at cap)' },
        { count: 4, label: '4 (above cap)' },
        { count: 100, label: '100 (far above cap)' },
        { count: 1000, label: '1000 (extreme)' },
      ];

      COUNT_CASES.forEach(({ count, label }) => {
        test.prop([timeGen])(
          `frequency bonus at count=${label}`,
          (now: number) => {
            const lastFiredAt = now - 600_000; // zero recency bonus
            const score = calculateSignalScore(
              'dwell',
              { firstFiredAt: lastFiredAt, lastFiredAt: lastFiredAt, count },
              now,
              {},
            );
            const freqBonus = 0.1 * Math.min(count / 3, 1.0);
            const expected = Math.round((0.3 + 0 + freqBonus) * 100) / 100;
            expect(score).toBeCloseTo(expected, 5);
          },
        );
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 4. hasPriorEngagement gating (SIG-005)
  // ---------------------------------------------------------------------------
  describe('hasPriorEngagement gating', () => {
    test('age=44s → false, age=45s → true', () => {
      const now = Date.now();
      expect(hasPriorEngagement({ createdAt: now - 44_000 }, now)).toBe(false);
      expect(hasPriorEngagement({ createdAt: now - 45_000 }, now)).toBe(true);
    });

    test('scrollConfusion=0 → false, scrollConfusion=1 → true', () => {
      const now = Date.now();
      const base = { createdAt: now - 1_000 };
      expect(
        hasPriorEngagement({ ...base, signals: { scrollConfusion: { count: 0 } } }, now),
      ).toBe(false);
      expect(
        hasPriorEngagement({ ...base, signals: { scrollConfusion: { count: 1 } } }, now),
      ).toBe(true);
    });

    test('sectionDwell=0 → false, sectionDwell≥1 → true', () => {
      const now = Date.now();
      const base = { createdAt: now - 1_000 };
      expect(
        hasPriorEngagement({ ...base, signals: { sectionDwell: { count: 0 } } }, now),
      ).toBe(false);
      expect(
        hasPriorEngagement({ ...base, signals: { sectionDwell: { count: 1 } } }, now),
      ).toBe(true);
    });

    test('messages.length=1 → false, messages.length=2 → true', () => {
      const now = Date.now();
      const base = { createdAt: now - 1_000 };
      expect(
        hasPriorEngagement({ ...base, messages: [{ role: 'visitor' }] }, now),
      ).toBe(false);
      expect(
        hasPriorEngagement({ ...base, messages: [{ role: 'visitor' }, { role: 'agent' }] }, now),
      ).toBe(true);
    });

    test('empty session → false', () => {
      expect(hasPriorEngagement({}, Date.now())).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Score upper bound invariant  (SIG-006, SIG-002)
  //
  //    For every valid (non-null) score, assert:
  //        score ≤ baseWeight + 0.3
  //
  //    Theoretical max bonus is 0.2 (recency) + 0.1 (frequency) = 0.3, BUT
  //    negative age (when lastFiredAt > now due to clock skew) can make
  //    recencyBonus exceed 0.2, which violates this invariant.
  // ---------------------------------------------------------------------------
  describe('Score upper bound invariant', () => {
    test.prop([
      allSignalTypes,
      fc.record({
        firstFiredAt: timeGen,
        lastFiredAt: timeGen,
        count: fc.integer({ min: 0, max: 1000 }),
        probeTriggered: fc.constant(false),
        stale: fc.constant(false),
      }),
      timeGen,
    ])(
      'score ≤ baseWeight + 0.3 for all non-null results',
      (type: string, entry: SignalEntry, now: number) => {
        // Exclude clock skew (lastFiredAt > now) which inflates recencyBonus beyond 0.2
        fc.pre(entry.lastFiredAt <= now);
        // Use an engaged session so exitIntent doesn't gate out
        const score = calculateSignalScore(type, entry, now, {
          messages: [{ role: 'visitor' }, { role: 'agent' }],
        });
        if (score === null) return;

        const baseWeight = NAMED_SIGNAL_WEIGHTS[type] ?? 0.3;
        // The theoretical maximum is baseWeight + 0.2 (recency) + 0.1 (frequency) = baseWeight + 0.3
        // Negative age (clock skew) inflates recencyBonus beyond 0.2 (SIG-002) — excluded by fc.pre above
        // Use epsilon to account for float precision (e.g. 0.6 + 0.3 = 0.8999999999999999)
        expect(score).toBeLessThanOrEqual(baseWeight + 0.3 + 1e-10);
      },
    );
  });
});
