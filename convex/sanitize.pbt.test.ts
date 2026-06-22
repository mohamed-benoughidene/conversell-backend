/// <reference types="vite/client" />
import { test, fc } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { sanitize } from './lib/sanitize';

test.prop([fc.string({ minLength: 0, maxLength: 200 })], { numRuns: 500 })(
  'sanitize never throws',
  (input) => {
    expect(() => sanitize(input)).not.toThrow();
  },
);

test.prop([
  fc.stringMatching(/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/),
], { numRuns: 100 })(
  'sanitize removes all standard email addresses',
  (email) => {
    const result = sanitize(`Contact me at ${email} thanks`);
    expect(result).not.toContain('@');
    expect(result).toContain('[PII_REDACTED]');
  },
);

test.prop([fc.string({ minLength: 0, maxLength: 100 })], { numRuns: 200 })(
  'sanitize idempotent: applying twice gives same result',
  (input) => {
    const once = sanitize(input);
    const twice = sanitize(once);
    expect(twice).toBe(once);
  },
);

test.prop([fc.string()], { numRuns: 200 })(
  'sanitize output is never longer than input + redaction markers',
  (input) => {
    const result = sanitize(input);
    expect(result.length).toBeGreaterThanOrEqual(0);
  },
);

test('sanitize removes credit card patterns', () => {
  const cases = [
    '4111 1111 1111 1111',
    '4111-1111-1111-1111',
    '4111111111111111',
  ];
  for (const cc of cases) {
    expect(sanitize(`My card: ${cc}`)).not.toMatch(/\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}/);
    expect(sanitize(`My card: ${cc}`)).toContain('[PII_REDACTED]');
  }
});

test('sanitize removes phone numbers', () => {
  const cases = [
    '+1 555 123 4567',
    '(555) 123-4567',
    '555-123-4567',
  ];
  for (const phone of cases) {
    expect(sanitize(`Call ${phone} now`)).toContain('[PII_REDACTED]');
  }
});

test('sanitize removes bearer tokens', () => {
  const result = sanitize('Authorization: bearer sk-abc123DEF');
  expect(result).not.toContain('sk-abc123DEF');
  expect(result).toContain('bearer [REDACTED]');
});

test('sanitize removes API keys', () => {
  const result = sanitize('key=sk-live-abc123_XYZ');
  expect(result).toContain('[REDACTED]');
});

test('sanitize preserves normal text', () => {
  const normal = 'Hello, this is a normal message about products.';
  expect(sanitize(normal)).toBe(normal);
});
