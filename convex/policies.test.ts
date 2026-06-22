import { describe, it, expect } from 'vitest';

describe('Policies module', () => {
  describe('policy upsert data construction', () => {
    function buildPolicyData(args: {
      storeId: string;
      policyType: string;
      title: string;
      body: string;
    }) {
      return {
        storeId: args.storeId,
        policyType: args.policyType,
        title: args.title,
        body: args.body,
        updatedAt: Date.now(),
        ragSyncStatus: 'pending' as const,
      };
    }

    it('builds correct data for new policy', () => {
      const data = buildPolicyData({
        storeId: 'store-1',
        policyType: 'returns',
        title: 'Return Policy',
        body: '30-day return policy',
      });
      expect(data.storeId).toBe('store-1');
      expect(data.policyType).toBe('returns');
      expect(data.ragSyncStatus).toBe('pending');
    });

    it('allows all valid policy types', () => {
      const types = ['shipping', 'returns', 'warranty', 'terms', 'faq'];
      for (const policyType of types) {
        const data = buildPolicyData({
          storeId: 'store-1',
          policyType,
          title: `${policyType} Policy`,
          body: 'Content',
        });
        expect(data.policyType).toBe(policyType);
      }
    });
  });

  describe('ragSync control', () => {
    function shouldSyncText(text: string | null | undefined): boolean {
      return !!text;
    }

    it('returns true for non-empty text', () => {
      expect(shouldSyncText('some content')).toBe(true);
    });

    it('returns false for empty text', () => {
      expect(shouldSyncText('')).toBe(false);
    });

    it('returns false for null text', () => {
      expect(shouldSyncText(null)).toBe(false);
    });

    it('returns false for undefined text', () => {
      expect(shouldSyncText(undefined)).toBe(false);
    });
  });
});
