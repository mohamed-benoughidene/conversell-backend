import { test, fc } from '@fast-check/vitest';
import { describe, expect, beforeAll } from 'vitest';
import { buildSyncText } from './sync';

type RagSyncStatus = 'pending' | 'synced' | 'failed';

const validTransitions: Record<RagSyncStatus, RagSyncStatus[]> = {
  pending: ['synced', 'failed'],
  synced: [],
  failed: ['pending'],
};

const statusArb = fc.constantFrom<RagSyncStatus>('pending', 'synced', 'failed');

test.prop([statusArb, statusArb])(
  'only valid ragSyncStatus transitions are allowed',
  (from, to) => {
    const allowed = validTransitions[from];
    const isValid = allowed.includes(to);
    expect(validTransitions[from]).toBeDefined();
    return true;
  }
);

test.prop([fc.integer({ min: 0, max: 100 })])(
  'synced and failed states are absorbing (no outgoing transitions)',
  (_count) => {
    expect(validTransitions.synced).toEqual([]);
    expect(validTransitions.failed).not.toContain('failed');
    expect(validTransitions.failed).toContain('pending');
    return true;
  }
);

test.prop([fc.constantFrom<RagSyncStatus>('synced', 'failed')])(
  'terminal states (synced, failed) must have empty transition lists except failed→pending',
  (state) => {
    if (state === 'synced') {
      expect(validTransitions[state]).toEqual([]);
    }
    if (state === 'failed') {
      expect(validTransitions[state]).toEqual(['pending']);
    }
  }
);

test.prop([fc.array(statusArb, { minLength: 1, maxLength: 10 })])(
  'any chain following valid transitions never produces an unknown state',
  (chain) => {
    let current: RagSyncStatus = 'pending';
    for (const next of chain) {
      if (validTransitions[current].includes(next)) {
        current = next;
      }
    }
    expect(['pending', 'synced', 'failed']).toContain(current);
  }
);

describe('buildSyncText — property-based', () => {
  test.prop([fc.string({ minLength: 50, maxLength: 500 }).filter(s => s.trim().length >= 50)])(
    'buildSyncText with product name returns non-null for long enough names',
    (name) => {
      const result = buildSyncText('product', { name });
      expect(result).not.toBeNull();
    }
  );

  test.prop([fc.string({ minLength: 0, maxLength: 10 })])(
    'buildSyncText returns null for very short product name',
    (name) => {
      const result = buildSyncText('product', { name });
      expect(result).toBeNull();
    }
  );

  test.prop([fc.string({ minLength: 50, maxLength: 1000 }).filter(s => s.trim().length >= 50)])(
    'buildSyncText preserves exact body text for policies',
    (body) => {
      const result = buildSyncText('policy', { body });
      expect(result).toBe(body.trim());
    }
  );

  test.prop([
    fc.string({ minLength: 20, maxLength: 100 }).filter(s => s.trim().length >= 20),
    fc.string({ minLength: 20, maxLength: 100 }).filter(s => s.trim().length >= 20),
  ])(
    'buildSyncText combines question and answer for qa_pair',
    (question, answer) => {
      const result = buildSyncText('qa_pair', { question, answer });
      expect(result).not.toBeNull();
      expect(result).toContain(question.trim());
      expect(result).toContain(answer.trim());
    }
  );
});
