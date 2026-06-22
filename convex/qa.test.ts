import { describe, it, expect } from 'vitest';

describe('QA module', () => {
  describe('upsertQAPair data construction', () => {
    function buildQAData(args: {
      storeId: string;
      question: string;
      answer: string;
      source: 'dashboard' | 'transcript_review';
      approvedBy: string;
    }) {
      return {
        storeId: args.storeId,
        question: args.question,
        answer: args.answer,
        source: args.source,
        approvedBy: args.approvedBy,
        approvedAt: Date.now(),
        ragSyncStatus: 'pending' as const,
      };
    }

    it('builds correct data for new QA pair', () => {
      const data = buildQAData({
        storeId: 'store-1',
        question: 'What is your return policy?',
        answer: '30-day returns',
        source: 'dashboard',
        approvedBy: 'store_owner',
      });
      expect(data.storeId).toBe('store-1');
      expect(data.question).toBe('What is your return policy?');
      expect(data.source).toBe('dashboard');
      expect(data.ragSyncStatus).toBe('pending');
    });
  });

  describe('duplicate detection', () => {
    function findDuplicate(
      existing: Array<{ question: string }>,
      newQuestion: string
    ): string | null {
      const duplicate = existing.find(
        e => e.question.toLowerCase() === newQuestion.toLowerCase()
      );
      return duplicate
        ? `Similar question already exists: "${duplicate.question}"`
        : null;
    }

    it('detects exact duplicate (case-insensitive)', () => {
      const existing = [{ question: 'What is your return policy?' }];
      const warning = findDuplicate(existing, 'what is your return policy?');
      expect(warning).toContain('already exists');
    });

    it('returns null for new question', () => {
      const existing = [{ question: 'What is your return policy?' }];
      expect(findDuplicate(existing, 'How do I track my order?')).toBeNull();
    });

    it('returns null for empty existing list', () => {
      expect(findDuplicate([], 'Any question?')).toBeNull();
    });
  });

  describe('update patch construction', () => {
    function buildQAPatch<T extends Record<string, any>>(args: {
      qaId: string;
      storeId: string;
      question?: string;
      answer?: string;
    }): T {
      const patch: Record<string, any> = { ragSyncStatus: 'pending' as const };
      if (args.question !== undefined) patch.question = args.question;
      if (args.answer !== undefined) patch.answer = args.answer;
      return patch as T;
    }

    it('only includes provided fields in patch', () => {
      const patch = buildQAPatch({
        qaId: 'qa-1',
        storeId: 'store-1',
        question: 'Updated question?',
      });
      expect(patch.question).toBe('Updated question?');
      expect((patch as any).answer).toBeUndefined();
      expect(patch.ragSyncStatus).toBe('pending');
    });

    it('sets ragSyncStatus to pending on any update', () => {
      const patch = buildQAPatch({
        qaId: 'qa-1',
        storeId: 'store-1',
        answer: 'New answer',
      });
      expect(patch.ragSyncStatus).toBe('pending');
    });
  });
});
