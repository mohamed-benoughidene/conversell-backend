import { describe, it, expect } from 'vitest';

describe('rag instance shape', () => {
  it('has the expected high-level methods', async () => {
    const { rag } = await import('./index');
    expect(typeof rag.add).toBe('function');
    expect(typeof rag.search).toBe('function');
    expect(typeof rag.delete).toBe('function');
    expect(typeof rag.deleteByKey).toBe('function');
    expect(typeof rag.getNamespace).toBe('function');
    expect(typeof rag.getOrCreateNamespace).toBe('function');
  });
});
