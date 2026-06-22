import { describe, it, expect } from 'vitest';
import { enforceProhibitions, getMatchingRules } from './prohibition';

describe('Prohibition enforcement', () => {
  describe('enforceProhibitions', () => {
    it('passes clean response', () => {
      const result = enforceProhibitions('This product is made of cotton.');
      expect(result.passed).toBe(true);
      expect(result.violations).toEqual([]);
    });

    it('flags price promise patterns', () => {
      const result = enforceProhibitions('I will give you $10 off');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('price_promise');
    });

    it('flags availability guarantee', () => {
      const result = enforceProhibitions('It is guaranteed in stock');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('availability_guarantee');
    });

    it('flags personal data request', () => {
      const result = enforceProhibitions('Please share your email with me');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('personal_data_request');
    });

    it('flags stock claim', () => {
      const result = enforceProhibitions('This is definitely in stock');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('stock_claim');
    });

    it('detects multiple violations', () => {
      const result = enforceProhibitions('I will give you $10 off. It is guaranteed in stock.');
      expect(result.violations.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('getMatchingRules', () => {
    it('returns empty for clean response', () => {
      expect(getMatchingRules('Hello there')).toEqual([]);
    });

    it('returns matching rules for violating text', () => {
      const rules = getMatchingRules('I will apply a discount');
      expect(rules.length).toBeGreaterThan(0);
      expect(rules[0].name).toBe('price_promise');
      expect(rules[0].remediation).toContain('discounts');
    });

    it('returns multiple rules for multi-violation text', () => {
      const rules = getMatchingRules('I will give you $10 off and it is guaranteed in stock');
      expect(rules.length).toBeGreaterThanOrEqual(2);
    });
  });
});
