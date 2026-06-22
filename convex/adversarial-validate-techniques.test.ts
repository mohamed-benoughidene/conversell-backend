/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { describe, it, expect } from 'vitest';
import { validateTechniques } from './conversation/persuasion';

describe('validateTechniques — adversarial inputs (ADV-007, ADV-008)', () => {
  describe('technique array edge cases', () => {
    it('accepts empty array', () => {
      const result = validateTechniques([]);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBe(0);
    });

    it('handles array with empty string', () => {
      const result = validateTechniques(['' as any]);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
      // empty string is not a valid technique, gets kept but should not crash
    });

    it('handles array with whitespace-only string', () => {
      const result = validateTechniques([' ' as any]);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
    });

    it('handles array with zero-width character', () => {
      const result = validateTechniques(['\u200B' as any]);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
    });

    it('handles array with unknown technique name', () => {
      const result = validateTechniques(['FAKE' as any]);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
      // FAKE is not a known technique, so no substitutions happen
    });

    it('handles array with duplicate techniques', () => {
      // duplicates should be deduplicated by [...new Set(validated)]
      const result = validateTechniques(['scarcity', 'scarcity', 'scarcity'], 5);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
      expect(result.filter(t => t === 'scarcity').length).toBe(1);
    });

    it('handles array with 11 elements (max TechniqueName count)', () => {
      const allTechniques: any[] = [
        'authority', 'scarcity', 'social_proof', 'framing', 'argument_quality',
        'argument_quantity', 'fluency', 'emotional_appeal', 'reciprocity',
        'commitment_consistency', 'foot_in_the_door',
      ];
      const result = validateTechniques(allTechniques, 5, true);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
    });

    it('handles array with completely unknown values', () => {
      const result = validateTechniques(['totally_made_up', 'also_fake'] as any);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
    });
  });

  describe('productStock edge cases (ADV-008)', () => {
    it('handles stock = 0', () => {
      const result = validateTechniques(['scarcity'], 0);
      expect(Array.isArray(result)).toBe(true);
      // stock 0 <= 10, so scarcity should be kept
      expect(result).toContain('scarcity');
    });

    it('handles stock = 1', () => {
      const result = validateTechniques(['scarcity'], 1);
      expect(result).toContain('scarcity');
    });

    it('handles stock = 10', () => {
      const result = validateTechniques(['scarcity'], 10);
      expect(result).toContain('scarcity');
    });

    it('handles stock = 11 (just above threshold)', () => {
      const result = validateTechniques(['scarcity'], 11);
      expect(result).not.toContain('scarcity');
    });

    it('handles stock = -1', () => {
      const result = validateTechniques(['scarcity'], -1);
      // -1 <= 10, so scarcity is kept (adversarial: negative stock)
      expect(result).toContain('scarcity');
    });

    it('handles stock = NaN', () => {
      const result = validateTechniques(['scarcity'], NaN);
      // NaN comparisons are always false: NaN > 10 is false, NaN <= 10 is false
      // But productStock !== undefined && productStock !== null, so NaN > 10 is false
      // so scarcity stays
      expect(Array.isArray(result)).toBe(true);
    });

    it('handles stock = Infinity', () => {
      const result = validateTechniques(['scarcity'], Infinity);
      // Infinity > 10 is true, so scarcity -> framing
      expect(result).not.toContain('scarcity');
    });

    it('handles stock = null', () => {
      const result = validateTechniques(['scarcity'], null);
      expect(result).not.toContain('scarcity');
      expect(result).toContain('framing');
    });

    it('handles stock = undefined', () => {
      const result = validateTechniques(['scarcity'], undefined);
      expect(result).not.toContain('scarcity');
      expect(result).toContain('framing');
    });

    it('handles stock omitted entirely', () => {
      const result = validateTechniques(['scarcity']);
      expect(result).not.toContain('scarcity');
      expect(result).toContain('framing');
    });
  });

  describe('hasReviews edge cases (ADV-007)', () => {
    it('handles hasReviews = true', () => {
      const result = validateTechniques(['social_proof'], undefined, true);
      expect(result).toContain('social_proof');
    });

    it('handles hasReviews = false', () => {
      const result = validateTechniques(['social_proof'], undefined, false);
      expect(result).not.toContain('social_proof');
      expect(result).toContain('authority');
    });

    it('handles hasReviews = null (ADV-007 fix)', () => {
      const result = validateTechniques(['emotional_appeal'], undefined, null as any);
      // hasReviews === null now treated same as hasReviews === undefined
      // emotional -> reciprocity substitution fires correctly
      expect(result).not.toContain('emotional_appeal');
      expect(result).toContain('reciprocity');
    });

    it('handles hasReviews = undefined', () => {
      const result = validateTechniques(['emotional_appeal'], undefined, undefined);
      // hasReviews === undefined, substitution fires
      expect(result).not.toContain('emotional_appeal');
      expect(result).toContain('reciprocity');
    });

    it('handles hasReviews = 0 (falsy number)', () => {
      const result = validateTechniques(['social_proof', 'emotional_appeal'], undefined, 0 as any);
      // 0 is not === undefined, so:
      // - social_proof: hasReviews !== false (0 !== false), so social_proof stays
      // - emotional_appeal: hasReviews !== undefined, so stays as emotional_appeal
      expect(result).toContain('social_proof');
      expect(result).toContain('emotional_appeal');
    });

    it('handles hasReviews = 1 (truthy number)', () => {
      const result = validateTechniques(['social_proof'], undefined, 1 as any);
      expect(result).toContain('social_proof');
    });

    it('handles hasReviews = "yes" (string)', () => {
      const result = validateTechniques(['social_proof'], undefined, 'yes' as any);
      // 'yes' !== false, so social_proof stays
      expect(result).toContain('social_proof');
    });
  });

  describe('combined edge cases', () => {
    it('handles completely empty input', () => {
      const result = validateTechniques([] as any, undefined, undefined);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBe(0);
    });

    it('never returns more than 3 techniques regardless of input size', () => {
      const large = ['authority', 'scarcity', 'social_proof', 'framing', 'emotional_appeal'] as any;
      const result = validateTechniques(large, 5, true);
      expect(result.length).toBeLessThanOrEqual(3);
    });

    it('deduplicates while respecting the 3-element limit', () => {
      const result = validateTechniques(['authority', 'authority', 'authority', 'authority']);
      expect(result.length).toBeLessThanOrEqual(3);
      expect(result.filter(t => t === 'authority').length).toBe(1);
    });
  });
});
