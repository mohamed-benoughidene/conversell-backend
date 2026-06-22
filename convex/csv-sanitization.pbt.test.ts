/// <reference types="vite/client" />
import { test, fc } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

function sanitizeCsvContent(content: string): string {
  const sanitized = content.replace(/^\s+/, '').replace(/^[=+\-@]/, "'$&");
  return `"${sanitized.replace(/"/g, '""')}"`;
}

function produceCsvRow(timestamp: string, role: string, content: string, intent: string): string {
  const c = sanitizeCsvContent(content);
  return `${timestamp},${role},${c},${intent}`;
}

test.prop([fc.string({ minLength: 1, maxLength: 200 })], { numRuns: 200 })(
  'CSV row is always parseable (even number of quotes)',
  (content) => {
    const row = produceCsvRow('2024-01-01', 'agent', content, 'greeting');
    const quoteCount = (row.match(/"/g) || []).length;
    return quoteCount % 2 === 0;
  },
);

test.prop([
  fc.constantFrom('=', '+', '-', '@'),
  fc.string({ minLength: 1, maxLength: 50 }),
], { numRuns: 50 })(
  'formula injection characters are prefixed with single quote',
  (prefix, rest) => {
    const input = `${prefix}${rest}`;
    const result = sanitizeCsvContent(input);
    expect(result).toMatch(/^"'.*"$/);
    expect(result).toContain(`'${prefix}`);
  },
);

test.prop([fc.string({ minLength: 0, maxLength: 100 })], { numRuns: 200 })(
  'normal text is unchanged except for wrapping',
  (text) => {
    fc.pre(!/^\s/.test(text));
    fc.pre(!text.startsWith('=') && !text.startsWith('+') && !text.startsWith('-') && !text.startsWith('@'));
    const result = sanitizeCsvContent(text);
    const inner = result.slice(1, -1).replace(/""/g, '"');
    expect(inner).toBe(text);
  },
);

test('combined CSV row respects CSV spec', () => {
  const row = produceCsvRow('2024-06-15T10:00:00.000Z', 'agent', 'Hello "world", price=$5', 'greeting');
  expect(row).toBe('2024-06-15T10:00:00.000Z,agent,"Hello ""world"", price=$5",greeting');
});

test('formula injection in multi-value CSV is sanitized', () => {
  const injections = [
    { input: '=SUM(A1:A10)', expected: '\'=SUM(A1:A10)' },
    { input: '+cmd|/C calc', expected: '\'+cmd|/C calc' },
    { input: '-10+5-3', expected: '\'-10+5-3' },
    { input: '@SUM(1,2)', expected: '\'@SUM(1,2)' },
  ];
  for (const { input, expected } of injections) {
    const result = sanitizeCsvContent(input);
    expect(result).toBe(`"${expected}"`);
  }
});

test('non-injection CSV remains unchanged', () => {
  const normal = 'This is a safe message about product features.';
  const result = sanitizeCsvContent(normal);
  expect(result).toBe(`"${normal}"`);
});

test('quotes inside content are escaped', () => {
  const result = sanitizeCsvContent('He said "hello"');
  expect(result).toBe('"He said ""hello"""');
});
