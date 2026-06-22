/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const mag = Math.sqrt(magA) * Math.sqrt(magB);
  return mag === 0 ? 0 : dot / mag;
}

describe('Regression Test Evaluation', () => {
  describe('cosineSimilarity', () => {
    it('returns 1 for identical vectors', () => {
      const v = [0.1, 0.2, 0.3, 0.4, 0.5];
      expect(cosineSimilarity(v, v)).toBeCloseTo(1, 5);
    });

    it('returns 0 for orthogonal vectors', () => {
      expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);
    });

    it('returns ~0.5 for 45-degree vectors', () => {
      const sim = cosineSimilarity([1, 0], [1, 1]);
      expect(sim).toBeCloseTo(0.707, 2);
    });

    it('returns 0 for empty vectors', () => {
      expect(cosineSimilarity([], [])).toBe(0);
    });

    it('returns 0 for mismatched length', () => {
      expect(cosineSimilarity([1, 2], [1])).toBe(0);
    });

    it('handles negative values', () => {
      const sim = cosineSimilarity([1, -1], [1, -1]);
      expect(sim).toBeCloseTo(1, 5);
    });

    it('handles zero vector', () => {
      expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
    });
  });

  describe('pass/fail threshold (0.85)', () => {
    it('passes when similarity >= 0.85', () => {
      const a = [0.9, 0.1, 0.2, 0.3];
      const b = [0.85, 0.15, 0.25, 0.35];
      const sim = cosineSimilarity(a, b);
      expect(sim).toBeGreaterThanOrEqual(0.85);
    });

    it('fails when similarity < 0.85', () => {
      const a = [1, 0, 0];
      const b = [0, 1, 1];
      const sim = cosineSimilarity(a, b);
      expect(sim).toBeLessThan(0.85);
    });
  });
});
