/// <reference types="vite/client" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('ai', () => ({
  generateText: vi.fn(),
}));

describe('classifyQuery — LLM path', () => {
  let origEnv: any;
  let generateTextMock: any;

  beforeEach(async () => {
    origEnv = { ...process.env };
    process.env.OPENROUTER_API_KEY = 'test-key';
    const aiMod = await import('ai');
    generateTextMock = (aiMod as any).generateText;
  });

  afterEach(() => {
    process.env = origEnv;
    vi.restoreAllMocks();
  });

  it('returns simple when LLM returns valid JSON for greeting', async () => {
    generateTextMock.mockResolvedValue({
      text: '{"complexity": "simple", "reason": "greeting"}',
    });
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: 'hi there', storeId: 'S1' });
    expect(result.complexity).toBe('simple');
    expect(result.reason).toBe('greeting');
    expect(generateTextMock).toHaveBeenCalled();
  });

  it('returns medium when LLM returns valid JSON for product question', async () => {
    generateTextMock.mockResolvedValue({
      text: '{"complexity": "medium", "reason": "product question"}',
    });
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: 'how much is this?', storeId: 'S1' });
    expect(result.complexity).toBe('medium');
  });

  it('returns medium fallback when LLM returns malformed JSON', async () => {
    generateTextMock.mockResolvedValue({ text: 'not valid json' });
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: 'hello', storeId: 'S1' });
    expect(result.complexity).toBe('medium');
    expect(result.reason).toContain('fallback');
  });

  it('returns medium fallback when LLM throws', async () => {
    generateTextMock.mockRejectedValue(new Error('API timeout'));
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: 'hello', storeId: 'S1' });
    expect(result.complexity).toBe('medium');
  });

  it('returns complex classification', async () => {
    generateTextMock.mockResolvedValue({
      text: '{"complexity": "complex", "reason": "comparing products"}',
    });
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: 'compare A and B', storeId: 'S1' });
    expect(result.complexity).toBe('complex');
  });

  it('returns persuasion classification', async () => {
    generateTextMock.mockResolvedValue({
      text: '{"complexity": "persuasion", "reason": "objection detected"}',
    });
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: 'too expensive', storeId: 'S1' });
    expect(result.complexity).toBe('persuasion');
  });
});
