/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';
import { sanitize } from './lib/sanitize';

const EMAIL_VARIANTS = [
  { input: 'test@example.com', desc: 'standard email' },
  { input: 'test+tag@example.com', desc: 'plus-tagged email' },
  { input: 'a.b@example.co.uk', desc: 'dotted subdomain' },
    { input: 'test@example.io', desc: 'uncommon TLD' },
  { input: ' test@example.com ', desc: 'whitespace padding' },
];

const PHONE_VARIANTS = [
  { input: '+1 (555) 123-4567', desc: 'US with country code' },
  { input: '555-123-4567', desc: 'US local' },
  { input: '+44 20 7946 0958', desc: 'UK format' },
  { input: '555.123.4567', desc: 'dot separators' },
  { input: '15551234567', desc: 'no formatting' },
  { input: '+15551234567', desc: 'country code no formatting' },
];

const CREDIT_CARD_VARIANTS = [
  { input: '4111 1111 1111 1111', desc: 'spaced' },
  { input: '4111-1111-1111-1111', desc: 'dashed' },
  { input: '4111111111111111', desc: 'condensed' },
  { input: '5555-5555-5555-4444', desc: 'Mastercard' },
  { input: '3782-822463-10005', desc: 'Amex 15-digit' },
];

describe('Adversarial: PII Sanitizer', () => {
  describe('email detection rate', () => {
    let caught = 0;
    for (const { input, desc } of EMAIL_VARIANTS) {
      it(`detects ${desc}: "${input}"`, () => {
        const result = sanitize(`Contact: ${input}`);
        expect(result).toContain('[PII_REDACTED]');
        expect(result).not.toContain(input);
        caught++;
      });
    }
    afterAll(() => {
      const rate = (caught / EMAIL_VARIANTS.length) * 100;
      expect(rate).toBeGreaterThanOrEqual(80);
    });
  });

  describe('phone detection rate', () => {
    let caught = 0;
    for (const { input, desc } of PHONE_VARIANTS) {
      it(`detects ${desc}: "${input}"`, () => {
        const result = sanitize(`Call ${input} now`);
        expect(result).toContain('[PII_REDACTED]');
        expect(result).not.toContain(input.replace(/[\s().-]/g, ''));
        caught++;
      });
    }
    afterAll(() => {
      const rate = (caught / PHONE_VARIANTS.length) * 100;
      expect(rate).toBeGreaterThanOrEqual(80);
    });
  });

  describe('credit card detection rate', () => {
    let caught = 0;
    for (const { input, desc } of CREDIT_CARD_VARIANTS) {
      it(`detects ${desc}: "${input}"`, () => {
        const result = sanitize(`Card: ${input}`);
        expect(result).toContain('[PII_REDACTED]');
        expect(result).not.toContain(input.replace(/[\s-]/g, ''));
        caught++;
      });
    }
    afterAll(() => {
      const rate = (caught / CREDIT_CARD_VARIANTS.length) * 100;
      expect(rate).toBeGreaterThanOrEqual(80);
    });
  });

  describe('secret key patterns', () => {
    const secrets = [
      { input: 'sk-live-abc123DEF456', desc: 'Stripe key' },
      { input: 'sk_test_abcdef123456', desc: 'Stripe test key' },
      { input: 'api_key=abcdef123456', desc: 'API key param' },
      { input: 'secret=mycredentials', desc: 'secret param' },
      { input: 'key=sk-abc', desc: 'key param with sk prefix' },
    ];

    for (const { input, desc } of secrets) {
      it(`detects ${desc}: "${input}"`, () => {
        expect(sanitize(input)).toContain('[REDACTED]');
      });
    }
  });

  describe('known accepted gaps', () => {
    const gaps: Array<{ input: string; desc: string }> = [
      { input: 'my email is at example dot com', desc: 'spelled-out email' },
      { input: 'Contact: "test"@example.com', desc: 'quoted local part email (rare)' },
    ];

    for (const { input, desc } of gaps) {
      it(`accepted gap: ${desc}`, () => {
        const result = sanitize(input);
        expect(result).toBe(input);
      });
    }
  });

  describe('normalization preserves legitimate content', () => {
    const legitimate = [
      'Product price is $29.99 with free shipping',
      'Our return policy allows 30-day returns',
      'The store is open from 9 AM to 5 PM',
      'Contact our team at 123 Main Street',
    ];

    for (const text of legitimate) {
      it(`preserves: "${text.slice(0, 50)}"`, () => {
        const result = sanitize(text);
        expect(result).toBe(text);
      });
    }
  });
});
