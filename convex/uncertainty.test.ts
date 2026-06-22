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

function detectLowRAGSimilarity(chunks: Array<{ similarity: number }>): string[] {
  if (chunks.length === 0) return ['self_reflection'];
  const maxSim = Math.max(...chunks.map(c => c.similarity));
  if (maxSim < 0.85) return ['low_rag_similarity'];
  return [];
}

describe('Uncertainty Detection', () => {
  describe('keyword matching', () => {
    it('detects "I\'m not sure"', () => {
      const result = detectKeywordUncertainty("I'm not sure about that");
      expect(result).toContain('keyword_match');
    });

    it('detects "I don\'t know"', () => {
      const result = detectKeywordUncertainty("I don't know the answer");
      expect(result).toContain('keyword_match');
    });

    it('detects "I\'m not certain"', () => {
      const result = detectKeywordUncertainty("I'm not certain about that");
      expect(result).toContain('keyword_match');
    });

    it('detects "Let me connect you"', () => {
      const result = detectKeywordUncertainty("Let me connect you with someone");
      expect(result).toContain('keyword_match');
    });

    it('detects "I can\'t answer that"', () => {
      const result = detectKeywordUncertainty("I can't answer that question");
      expect(result).toContain('keyword_match');
    });

    it('is case insensitive', () => {
      const result = detectKeywordUncertainty("I'M NOT SURE");
      expect(result).toContain('keyword_match');
    });

    it('no false positive on normal response', () => {
      const result = detectKeywordUncertainty("This product costs $25 and has great reviews");
      expect(result).toEqual([]);
    });

    it('handles partial word matches', () => {
      const result = detectKeywordUncertainty("I'm not surely going to buy this");
      expect(result).toContain('keyword_match');
    });

    it('returns empty for unrelated text', () => {
      const result = detectKeywordUncertainty("Let me check the product details for you");
      expect(result).toEqual([]);
    });
  });

  describe('self-reflection detection', () => {
    it('detects reflection via empty RAG chunks', () => {
      expect(detectLowRAGSimilarity([])).toContain('self_reflection');
    });

    it('does not flag when chunks exist', () => {
      expect(detectLowRAGSimilarity([{ similarity: 0.9 }])).not.toContain('self_reflection');
    });
  });

  describe('low RAG similarity detection', () => {
    it('detects when max similarity < 0.85', () => {
      const chunks = [{ similarity: 0.7 }, { similarity: 0.8 }];
      expect(detectLowRAGSimilarity(chunks)).toContain('low_rag_similarity');
    });

    it('does not flag when max similarity >= 0.85', () => {
      const chunks = [{ similarity: 0.9 }, { similarity: 0.7 }];
      expect(detectLowRAGSimilarity(chunks)).toEqual([]);
    });

    it('handles single chunk at threshold', () => {
      expect(detectLowRAGSimilarity([{ similarity: 0.85 }])).toEqual([]);
      expect(detectLowRAGSimilarity([{ similarity: 0.84 }])).toContain('low_rag_similarity');
    });
  });

  describe('multiple concurrent reasons', () => {
    it('can detect both keyword and low RAG', () => {
      const keywords = detectKeywordUncertainty("I'm not sure about that");
      const rag = detectLowRAGSimilarity([{ similarity: 0.5 }]);
      expect([...keywords, ...rag]).toEqual(['keyword_match', 'low_rag_similarity']);
    });

    it('can detect keyword and self-reflection together', () => {
      const keywords = detectKeywordUncertainty("I don't know");
      const reflection = detectLowRAGSimilarity([]);
      expect([...keywords, ...reflection]).toEqual(['keyword_match', 'self_reflection']);
    });
  });
});
