import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { normalize } from './normalize';

const textInput = fc.oneof(
  { weight: 3, arbitrary: fc.string({ minLength: 0, maxLength: 200 }) },
  { weight: 1, arbitrary: fc.string({ minLength: 0, maxLength: 100 }) },
  { weight: 1, arbitrary: fc.lorem({ maxWordsCount: 50 }) },
  { weight: 1, arbitrary: fc.base64String({ minLength: 0, maxLength: 100 }) },
);

describe('normalize - Property-Based', () => {
  test.prop([textInput])(
    'idempotence: normalizing twice produces same result',
    (text) => {
      const first = normalize(text);
      const second = normalize(first);
      expect(second).toBe(first);
    },
  );

  test.prop([textInput])(
    'invariance: output is never longer than input',
    (text) => {
      const result = normalize(text);
      expect(result.length).toBeLessThanOrEqual(text.length);
    },
  );

  test.prop([fc.constantFrom('\u0430', '\u0435', '\u043E', '\u0441', '\u0440', '\u0445', '\u0443')])(
    'confusables: Cyrillic homoglyphs replaced with Latin equivalents',
    (cyrillic) => {
      const result = normalize(cyrillic);
      expect(result).not.toBe(cyrillic);
    },
  );

  test.prop([fc.emailAddress()])(
    'invariance: email addresses preserve @ sign',
    (email) => {
      const result = normalize(email);
      expect(result).toContain('@');
    },
  );
});

describe('normalize with stripPunctuation - Property-Based', () => {
  test.prop([textInput])(
    'idempotence: stripPunctuation normalizing twice produces same result',
    (text) => {
      const first = normalize(text, true);
      const second = normalize(first, true);
      expect(second).toBe(first);
    },
  );

  test.prop([textInput])(
    'invariance: stripPunctuation output is never longer than normal normalize',
    (text) => {
      const normal = normalize(text);
      const stripped = normalize(text, true);
      expect(stripped.length).toBeLessThanOrEqual(normal.length);
    },
  );

  test.prop([fc.string({ minLength: 0, maxLength: 20 })])(
    'invariance: normal contractions are preserved',
    (prefix) => {
      const input = `${prefix}don't ${prefix}it's ${prefix}you'll`;
      const result = normalize(input, true);
      expect(result).toContain("'t ");
      expect(result).toContain("'s ");
      expect(result).toContain("'ll");
    },
  );
});
