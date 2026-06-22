import { describe, it, expect } from 'vitest';
import { parseClassificationJSON, FALLBACK_CLASSIFICATION } from './classifier';

describe('parseClassificationJSON', () => {
  it('should parse valid classification JSON', () => {
    const result = parseClassificationJSON('{"complexity": "simple", "reason": "Greeting"}');
    expect(result.complexity).toBe('simple');
    expect(result.reason).toBe('Greeting');
  });

  it('should fallback for malformed JSON', () => {
    const result = parseClassificationJSON('not json');
    expect(result).toEqual(FALLBACK_CLASSIFICATION);
  });

  it('should fallback for missing complexity field', () => {
    const result = parseClassificationJSON('{"reason": "test"}');
    expect(result).toEqual(FALLBACK_CLASSIFICATION);
  });

  it('should fallback for invalid complexity value', () => {
    const result = parseClassificationJSON('{"complexity": "ultra", "reason": "test"}');
    expect(result).toEqual(FALLBACK_CLASSIFICATION);
  });

  it('should handle extra text around JSON', () => {
    const result = parseClassificationJSON('Here is the JSON: {"complexity": "complex", "reason": "comparing products"}');
    expect(result).toEqual(FALLBACK_CLASSIFICATION);
  });

  it('should handle null input gracefully', () => {
    const result = parseClassificationJSON('null');
    expect(result).toEqual(FALLBACK_CLASSIFICATION);
  });

  it('should handle empty string', () => {
    const result = parseClassificationJSON('');
    expect(result).toEqual(FALLBACK_CLASSIFICATION);
  });
});
