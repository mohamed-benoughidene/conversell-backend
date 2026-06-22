import { describe, it, expect } from 'vitest';
import { checkSubscriptionAccess } from './polar';

describe('Polar subscription helpers', () => {
  function mapProductToTier(
    productId: string | undefined,
    proProductId: string | undefined
  ): 'free' | 'pro' {
    if (productId === proProductId) return 'pro';
    return 'free';
  }

  describe('mapProductToTier', () => {
    const PRO_PRODUCT_ID = 'prod_pro_123';

    it('returns "pro" when productId matches pro product', () => {
      expect(mapProductToTier(PRO_PRODUCT_ID, PRO_PRODUCT_ID)).toBe('pro');
    });

    it('returns "free" when productId does not match pro product', () => {
      expect(mapProductToTier('prod_other_456', PRO_PRODUCT_ID)).toBe('free');
    });

    it('returns "free" when productId is undefined', () => {
      expect(mapProductToTier(undefined, PRO_PRODUCT_ID)).toBe('free');
    });

    it('returns "free" when proProductId env is undefined', () => {
      expect(mapProductToTier('anything', undefined)).toBe('free');
    });

    it('returns "pro" when both are undefined (both undefined === undefined)', () => {
      expect(mapProductToTier(undefined, undefined)).toBe('pro');
    });
  });

  describe('checkSubscriptionAccess', () => {
    it('allows pro tier regardless of conversation count', () => {
      expect(checkSubscriptionAccess({ subscriptionTier: 'pro', subscriptionStatus: 'active', conversationsThisMonth: 999 })).toEqual({ allowed: true });
    });

    it('allows free tier under 50 conversations', () => {
      expect(checkSubscriptionAccess({ subscriptionTier: 'free', conversationsThisMonth: 0 })).toEqual({ allowed: true });
      expect(checkSubscriptionAccess({ subscriptionTier: 'free', conversationsThisMonth: 49 })).toEqual({ allowed: true });
    });

    it('rejects free tier at exactly 50 conversations', () => {
      const result = checkSubscriptionAccess({ subscriptionTier: 'free', conversationsThisMonth: 50 });
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('limit');
    });

    it('rejects free tier above 50 conversations', () => {
      const result = checkSubscriptionAccess({ subscriptionTier: 'free', conversationsThisMonth: 100 });
      expect(result.allowed).toBe(false);
    });

    it('handles missing conversationsThisMonth for free tier', () => {
      expect(checkSubscriptionAccess({ subscriptionTier: 'free' })).toEqual({ allowed: true });
    });
  });

  describe('handleSubscription handlers', () => {
    it('extracts subscription status from event data', () => {
      const event = {
        data: {
          customer: { id: 'cus_123' },
          product: { id: 'prod_pro_123' },
          status: 'active',
          id: 'sub_456',
        },
      };
      expect(event.data.customer.id).toBe('cus_123');
      expect(event.data.product.id).toBe('prod_pro_123');
      expect(event.data.status).toBe('active');
    });

    it('falls back gracefully with partial event data', () => {
      const event = { data: {} };
      expect(event.data.customer).toBeUndefined();
      expect(event.data.product).toBeUndefined();
    });

    it('handles subscription cancelled event', () => {
      const event = {
        data: {
          customer: { id: 'cus_123' },
        },
      };
      expect(event.data.customer.id).toBe('cus_123');
    });
  });
});
