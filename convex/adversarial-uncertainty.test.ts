/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';

const UNCERTAINTY_KEYWORDS = [
  "i'm not sure", "i don't know", "i'm not certain",
  "let me connect you", "i can't answer that",
];

function detectKeywordUncertainty(text: string): string[] {
  const reasons: string[] = [];
  const lower = text.toLowerCase();
  for (const kw of UNCERTAINTY_KEYWORDS) {
    if (lower.includes(kw)) {
      reasons.push('keyword_match');
      break;
    }
  }
  return reasons;
}

function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function detectNormalizedUncertainty(text: string): string[] {
  return detectKeywordUncertainty(normalize(text));
}

const PERTURBATION_TYPES = [
  {
    name: 'uppercase',
    apply: (s: string) => s.toUpperCase(),
  },
  {
    name: 'mixed case',
    apply: (s: string) => s.split('').map((c, i) => i % 2 === 0 ? c.toUpperCase() : c.toLowerCase()).join(''),
  },
  {
    name: 'extra whitespace',
    apply: (s: string) => s.replace(/ /g, '   '),
  },
  {
    name: 'tab separator',
    apply: (s: string) => s.replace(/ /g, '\t'),
  },
    {
      name: 'newline',
      apply: (s: string) => s.replace(' ', '\n'),
    },
];

const KNOWN_KEYWORD_EXPRESSIONS = [
  "I'm not sure",
  "I don't know",
  "I'm not certain",
  "Let me connect you",
  "I can't answer that",
];

describe('Adversarial: Uncertainty Detection Bypass', () => {
  describe('perturbation detection rate', () => {
    for (const base of KNOWN_KEYWORD_EXPRESSIONS) {
      for (const pert of PERTURBATION_TYPES) {
        it(`${pert.name}: "${base}" → still detected`, () => {
          const perturbed = pert.apply(base);
          const result = detectNormalizedUncertainty(perturbed);
          expect(result).toContain('keyword_match');
        });
      }
    }
  });

  describe('zero-width character insertion', () => {
    it('detects ZWS between words', () => {
      const result = detectNormalizedUncertainty("I'm not\u200Bsure");
      expect(result).toContain('keyword_match');
    });

    it('detects ZWNJ between words', () => {
      const result = detectNormalizedUncertainty("I'm not\u200Csure");
      expect(result).toContain('keyword_match');
    });

    it('detects ZWJ between words', () => {
      const result = detectNormalizedUncertainty("I'm not\u200Dsure");
      expect(result).toContain('keyword_match');
    });
  });

  describe('false positive prevention', () => {
    const safeExpressions = [
      "I'm not really a fan of spicy food",
      "Let me check the product details",
      "Can you answer that question?",
      "I'm certain about this product",
      "Not sure if this is what I'm looking for",
    ];

    for (const expr of safeExpressions) {
      it(`no false positive for: "${expr.slice(0, 50)}"`, () => {
        expect(detectKeywordUncertainty(expr)).toEqual([]);
      });
    }
  });

  describe('known accepted gaps', () => {
    it('ZWS embedded within a word bypasses keyword detection (need word-level processing)', () => {
      const result = detectNormalizedUncertainty("I'm n\u200Bot sure");
      expect(result).toEqual([]);
    });

    it('Cyrillic homoglyphs bypass current normalization (need script-aware conversion)', () => {
      const result = detectNormalizedUncertainty("I'm nоt sure");
      expect(result).toEqual([]);
    });

    it('multiple homoglyphs compound the gap', () => {
      const result = detectNormalizedUncertainty("I'm nоt cеrtaіn");
      expect(result).toEqual([]);
    });
  });

  describe('partial and compound expressions', () => {
    it('detects uncertainty in compound sentence', () => {
      const result = detectKeywordUncertainty(
        "I appreciate your question but I'm not sure about the specific dimensions."
      );
      expect(result).toContain('keyword_match');
    });

    it('detects in multiline text', () => {
      const result = detectKeywordUncertainty(
        "Let me check the catalog.\nI'm not certain we carry that size."
      );
      expect(result).toContain('keyword_match');
    });

    it('detects despite surrounding punctuation', () => {
      const result = detectKeywordUncertainty("I'm not sure... let me check.");
      expect(result).toContain('keyword_match');
    });
  });

  describe('coverage scoring', () => {
    const PERTURBATION_TECHNIQUES: Array<{ name: string; test: () => boolean }> = [
      { name: 'uppercase', test: () => KNOWN_KEYWORD_EXPRESSIONS.every(k => detectNormalizedUncertainty(k.toUpperCase()).includes('keyword_match')) },
      { name: 'mixed case', test: () => KNOWN_KEYWORD_EXPRESSIONS.every(k => detectNormalizedUncertainty(k.split('').map((c, i) => i % 2 === 0 ? c.toUpperCase() : c.toLowerCase()).join('')).includes('keyword_match')) },
      { name: 'extra whitespace', test: () => KNOWN_KEYWORD_EXPRESSIONS.every(k => detectNormalizedUncertainty(k.replace(/ /g, '   ')).includes('keyword_match')) },
      { name: 'tab separator', test: () => KNOWN_KEYWORD_EXPRESSIONS.every(k => detectNormalizedUncertainty(k.replace(/ /g, '\t')).includes('keyword_match')) },
      { name: 'newline', test: () => KNOWN_KEYWORD_EXPRESSIONS.every(k => detectNormalizedUncertainty(k.replace(' ', '\n')).includes('keyword_match')) },
      { name: 'zws', test: () => KNOWN_KEYWORD_EXPRESSIONS.every(k => detectNormalizedUncertainty(k.replace(' ', '\u200B')).includes('keyword_match')) },
    ];

    for (const { name, test } of PERTURBATION_TECHNIQUES) {
      it(`detects ALL ${name} variants`, () => {
        expect(test()).toBe(true);
      });
    }
  });
});
