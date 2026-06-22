import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';

type StoreConfig = {
  subscriptionTier: 'free' | 'pro';
  conversationsThisMonth: number;
};

function checkFreeTierLogic(store: StoreConfig | null): { allowed: boolean; reason?: string } {
  if (!store) return { allowed: false, reason: 'Store not found' };
  if (store.subscriptionTier === 'pro') return { allowed: true };
  if (store.conversationsThisMonth >= 50) {
    return {
      allowed: false,
      reason: 'This store has reached its monthly conversation limit — upgrade to Pro for unlimited conversations.',
    };
  }
  return { allowed: true };
}

describe('Free Tier - Round 8 - Precise boundary at 49/50/51', () => {
  test.prop([fc.constant(49)])(
    'invariance: exactly 49 conversations is allowed for free tier (boundary just below)',
    (count) => {
      const store: StoreConfig = { subscriptionTier: 'free', conversationsThisMonth: count };
      expect(checkFreeTierLogic(store).allowed).toBe(true);
    },
  );

  test.prop([fc.constant(50)])(
    'invariance: exactly 50 conversations is blocked for free tier (exact cap)',
    (count) => {
      const store: StoreConfig = { subscriptionTier: 'free', conversationsThisMonth: count };
      const result = checkFreeTierLogic(store);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBeDefined();
    },
  );

  test.prop([fc.constant(51)])(
    'invariance: exactly 51 conversations is blocked for free tier (just over cap)',
    (count) => {
      const store: StoreConfig = { subscriptionTier: 'free', conversationsThisMonth: count };
      const result = checkFreeTierLogic(store);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBeDefined();
    },
  );

  test.prop([fc.integer({ min: 0, max: 49 })])(
    'invariance: all values 0-49 are allowed for free tier',
    (count) => {
      const store: StoreConfig = { subscriptionTier: 'free', conversationsThisMonth: count };
      expect(checkFreeTierLogic(store).allowed).toBe(true);
    },
  );

  test.prop([fc.integer({ min: 50, max: 10000 })])(
    'invariance: all values >= 50 are blocked for free tier',
    (count) => {
      const store: StoreConfig = { subscriptionTier: 'free', conversationsThisMonth: count };
      const result = checkFreeTierLogic(store);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('conversation limit');
    },
  );
});

describe('Free Tier - Round 8 - Pro equivalence', () => {
  test.prop([fc.integer({ min: 0, max: 10000 })])(
    'invariance: pro tier is always allowed regardless of conversation count (any value)',
    (count) => {
      const store: StoreConfig = { subscriptionTier: 'pro', conversationsThisMonth: count };
      expect(checkFreeTierLogic(store).allowed).toBe(true);
    },
  );
});

describe('Free Tier - Round 8 - Null/undefined', () => {
  test.prop([fc.constant(null)])(
    'invariance: null store always blocked with correct reason',
    () => {
      const result = checkFreeTierLogic(null);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('Store not found');
    },
  );
});
