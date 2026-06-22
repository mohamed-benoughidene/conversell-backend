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

describe('Free Tier Cap Decision Logic - Property-Based', () => {
  const tierGen = fc.constantFrom<'free' | 'pro'>('free', 'pro');
  const conversationCountGen = fc.nat({ max: 200 });

  const storeGen = fc.record({
    subscriptionTier: tierGen,
    conversationsThisMonth: conversationCountGen,
  });

  test.prop([storeGen])(
    'invariance: pro tier is always allowed regardless of conversation count',
    (store) => {
      const proStore: StoreConfig = { ...store, subscriptionTier: 'pro' };
      const result = checkFreeTierLogic(proStore);
      expect(result.allowed).toBe(true);
    },
  );

  test.prop([conversationCountGen])(
    'invariance: free tier with < 50 conversations is always allowed',
    (count) => {
      fc.pre(count < 50);
      const store: StoreConfig = { subscriptionTier: 'free', conversationsThisMonth: count };
      expect(checkFreeTierLogic(store).allowed).toBe(true);
    },
  );

  test.prop([conversationCountGen])(
    'invariance: free tier with >= 50 conversations is always blocked',
    (count) => {
      fc.pre(count >= 50);
      const store: StoreConfig = { subscriptionTier: 'free', conversationsThisMonth: count };
      const result = checkFreeTierLogic(store);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBeDefined();
    },
  );

  test.prop([storeGen])(
    'invariance: null/undefined store is always blocked',
    (store) => {
      const result = checkFreeTierLogic(null);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Store not found');
    },
  );

  test.prop([fc.boolean(), conversationCountGen])(
    'invariance: boundary at exactly 49 (allowed) vs 50 (blocked) for free tier',
    (isBelowThreshold, count) => {
      const actualCount = isBelowThreshold ? 49 : 50;
      const store: StoreConfig = { subscriptionTier: 'free', conversationsThisMonth: actualCount };
      const result = checkFreeTierLogic(store);
      if (isBelowThreshold) {
        expect(result.allowed).toBe(true);
      } else {
        expect(result.allowed).toBe(false);
      }
    },
  );

  test.prop([fc.boolean(), conversationCountGen])(
    'invariance: pro tier bypasses any conversation count',
    (_, count) => {
      const store: StoreConfig = { subscriptionTier: 'pro', conversationsThisMonth: count };
      expect(checkFreeTierLogic(store).allowed).toBe(true);
    },
  );
});
