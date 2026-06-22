import { describe, it, expect } from 'vitest';
import { extractFactualClaims } from './policyCheck';

describe('Policy Check', () => {
  describe('extractFactualClaims', () => {
    it('extracts factual sentences', () => {
      const text = 'This product is made of cotton. It costs $50. Let me check on that.';
      const claims = extractFactualClaims(text);
      expect(claims).toHaveLength(2);
      expect(claims[0]).toContain('cotton');
      expect(claims[1]).toContain('$50');
    });

    it('filters out non-factual sentences', () => {
      const text = 'Let me check on that. Feel free to browse. Thanks!';
      const claims = extractFactualClaims(text);
      expect(claims).toHaveLength(0);
    });

    it('filters out short sentences', () => {
      const text = 'Hi. OK. This product has a 2-year warranty. Bye.';
      const claims = extractFactualClaims(text);
      expect(claims).toHaveLength(1);
      expect(claims[0]).toContain('2-year warranty');
    });

    it('handles empty text', () => {
      expect(extractFactualClaims('')).toEqual([]);
    });

    it('handles text without sentence endings', () => {
      expect(extractFactualClaims('just some text')).toEqual([]);
    });

    it('filters "I am not sure" variations', () => {
      const text = "I'm not sure about that. I am not sure what to say. The price is $50.";
      const claims = extractFactualClaims(text);
      expect(claims).toHaveLength(1);
      expect(claims[0]).toContain('$50');
    });

    it('filters "let me know"', () => {
      const text = 'Let me know if you need help. This ships in 2 days.';
      const claims = extractFactualClaims(text);
      expect(claims).toHaveLength(1);
      expect(claims[0]).toContain('ships');
    });
  });
});
