import { describe, it, expect } from 'vitest';
import { getReflectionInstructions } from './reflection';
import type { RAGContext } from './types';

describe('getReflectionInstructions', () => {
  it('should return "I\'m not sure" instructions for empty context', () => {
    const ctx: RAGContext = { chunks: [], catalogChunks: [], policyChunks: [], qaChunks: [], objectionChunks: [], retrievalCalls: 0, empty: true };
    const instructions = getReflectionInstructions(ctx);
    expect(instructions).toContain("I'm not sure");
    expect(instructions).toContain('Do NOT fabricate');
  });

  it('should return citation instructions when chunks are present', () => {
    const ctx: RAGContext = {
      chunks: [{ indexType: 'catalog', documentId: 'p1', content: 'Running shoe', similarity: 0.92 }],
      catalogChunks: [{ indexType: 'catalog', documentId: 'p1', content: 'Running shoe', similarity: 0.92 }],
      policyChunks: [], qaChunks: [], objectionChunks: [], retrievalCalls: 1, empty: false,
    };
    const instructions = getReflectionInstructions(ctx);
    expect(instructions).toContain('Cite specific details');
    expect(instructions).toContain('relevant');
  });

  it('should handle empty chunks with non-empty context', () => {
    const ctx: RAGContext = { chunks: [], catalogChunks: [], policyChunks: [], qaChunks: [], objectionChunks: [], retrievalCalls: 1, empty: false };
    const instructions = getReflectionInstructions(ctx);
    expect(instructions).toContain("I'm not sure");
  });
});
