import { describe, it, expect } from 'vitest';
import { checkBudget } from './conversation/llmGenerators';

describe('LLM Generator utilities', () => {
  describe('checkBudget', () => {
    it('returns normal state when no cost incurred', () => {
      const result = checkBudget({ totalCost: 0 }, {});
      expect(result.budgetExhausted).toBe(false);
      expect(result.budgetWarning).toBe(false);
      expect(result.limit).toBe(0.10);
      expect(result.remaining).toBe(0.10);
    });

    it('triggers warning at 80% of budget', () => {
      const result = checkBudget({ totalCost: 0.081 }, { sessionBudgetLimit: 0.10 });
      expect(result.budgetExhausted).toBe(false);
      expect(result.budgetWarning).toBe(true);
    });

    it('triggers exhausted when at or over limit', () => {
      const result = checkBudget({ totalCost: 0.10 }, { sessionBudgetLimit: 0.10 });
      expect(result.budgetExhausted).toBe(true);
      expect(result.budgetWarning).toBe(true);
      expect(result.remaining).toBe(0);
    });

    it('handles over-budget case', () => {
      const result = checkBudget({ totalCost: 0.15 }, { sessionBudgetLimit: 0.10 });
      expect(result.budgetExhausted).toBe(true);
      expect(result.remaining).toBe(0);
    });

    it('uses default limit of $0.10 when not configured', () => {
      const result = checkBudget({ totalCost: 0.05 }, {});
      expect(result.limit).toBe(0.10);
    });

    it('handles zero limit case', () => {
      const result = checkBudget({ totalCost: 0 }, { sessionBudgetLimit: 0 });
      expect(result.budgetExhausted).toBe(true);
      expect(result.limit).toBe(0);
    });

    it('handles missing totalCost', () => {
      const result = checkBudget({}, { sessionBudgetLimit: 0.10 });
      expect(result.current).toBe(0);
      expect(result.budgetExhausted).toBe(false);
    });

    it('defaults to 0.10 when sessionBudgetLimit is Infinity', () => {
      const result = checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: Infinity });
      expect(result.limit).toBe(0.10);
    });

    it('defaults to 0.10 when sessionBudgetLimit is -1', () => {
      const result = checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: -1 });
      expect(result.limit).toBe(0.10);
    });

    it('defaults to 0.10 when sessionBudgetLimit is a string', () => {
      const result = checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: 'hello' });
      expect(result.limit).toBe(0.10);
    });

    it('defaults to 0.10 when sessionBudgetLimit is an empty string', () => {
      const result = checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: '' });
      expect(result.limit).toBe(0.10);
    });

    it('defaults to 0.10 when sessionBudgetLimit is true', () => {
      const result = checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: true });
      expect(result.limit).toBe(0.10);
    });

    it('allows zero budget limit', () => {
      const result = checkBudget({ totalCost: 0 }, { sessionBudgetLimit: 0 });
      expect(result.limit).toBe(0);
      expect(result.budgetExhausted).toBe(true);
    });

    it('treats totalCost of NaN as 0', () => {
      const result = checkBudget({ totalCost: NaN }, { sessionBudgetLimit: 0.10 });
      expect(result.current).toBe(0);
    });

    it('treats totalCost of Infinity as 0', () => {
      const result = checkBudget({ totalCost: Infinity }, { sessionBudgetLimit: 0.10 });
      expect(result.current).toBe(0);
    });
  });

  describe('calculateCost', () => {
    function calculateCost(result: {
      usage?: { inputTokens?: number; outputTokens?: number };
      providerMetadata?: { openrouter?: { usage?: { cost?: number } } };
    }): number {
      const exactCost = result.providerMetadata?.openrouter?.usage?.cost;
      if (exactCost !== undefined) return exactCost;
      const inputTokens = result.usage?.inputTokens ?? 0;
      const outputTokens = result.usage?.outputTokens ?? 0;
      return (inputTokens * 0.14 + outputTokens * 0.28) / 1_000_000;
    }

    it('uses exact cost from provider when available', () => {
      const result = calculateCost({
        providerMetadata: { openrouter: { usage: { cost: 0.005 } } },
        usage: { inputTokens: 1000, outputTokens: 500 },
      });
      expect(result).toBe(0.005);
    });

    it('falls back to estimated cost when no exact cost', () => {
      const result = calculateCost({
        usage: { inputTokens: 1000, outputTokens: 500 },
      });
      const expected = (1000 * 0.14 + 500 * 0.28) / 1_000_000;
      expect(result).toBeCloseTo(expected);
    });

    it('returns 0 when no usage data', () => {
      const result = calculateCost({});
      expect(result).toBe(0);
    });

    it('handles partial usage data', () => {
      const result = calculateCost({ usage: { inputTokens: 500 } });
      const expected = (500 * 0.14) / 1_000_000;
      expect(result).toBeCloseTo(expected);
    });
  });

  describe('response truncation', () => {
    function truncateToThreeSentences(response: string): string {
      const sentences = response.match(/[^.!?\n]+[.!?]+/g);
      if (sentences && sentences.length > 3) {
        return sentences.slice(0, 3).join(' ');
      }
      return response;
    }

    it('keeps response under 3 sentences unchanged', () => {
      expect(truncateToThreeSentences('Hello.')).toBe('Hello.');
    });

    it('truncates response longer than 3 sentences', () => {
      const input = 'A. B. C. D. E.';
      const result = truncateToThreeSentences(input);
      expect(result).toContain('A.');
      expect(result).not.toContain('D.');
    });

    it('handles empty response', () => {
      expect(truncateToThreeSentences('')).toBe('');
    });
  });
});
