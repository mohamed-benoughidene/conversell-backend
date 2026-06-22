import { describe, it, expect } from 'vitest';
import { initLangfuse } from './observability';

describe('Observability', () => {
  describe('initLangfuse', () => {
    it('is a function', () => {
      expect(typeof initLangfuse).toBe('function');
    });

    it('returns a promise', () => {
      const result = initLangfuse();
      expect(result).toBeInstanceOf(Promise);
    });

    it('is idempotent after first call', async () => {
      const r1 = initLangfuse();
      const r2 = initLangfuse();
      // Both should resolve without throwing
      await expect(r1).resolves.toBeUndefined();
      await expect(r2).resolves.toBeUndefined();
    });
  });
});
