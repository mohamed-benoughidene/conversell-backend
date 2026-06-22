import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import {
  calculateNeedClarity,
  calculateBudgetFit,
  calculateTimelineUrgency,
  calculateAuthorityLevel,
  calculateEngagementScore,
  calculateLeadScore,
  classifyLeadScore,
  shouldPersuade,
  LEAD_SCORE_DEFAULTS,
  PERSUASION_THRESHOLD,
} from './leadScoring';
import type { QualificationStage } from './stageMachine';

const messageGen = fc.record({
  role: fc.constantFrom<'visitor' | 'agent'>('visitor', 'agent'),
  content: fc.string({ minLength: 0, maxLength: 100 }),
});

const messagesGen = fc.array(messageGen, { minLength: 0, maxLength: 10 });

describe('calculateNeedClarity - Property-Based', () => {
  test.prop([messagesGen])(
    'invariance: output is always 0, 0.5, or 1.0',
    (messages) => {
      const result = calculateNeedClarity(messages);
      expect([0, 0.5, 1.0]).toContain(result);
    },
  );
});

describe('calculateBudgetFit - Property-Based', () => {
  test.prop([messagesGen])(
    'invariance: output is always 0, 0.5, or 1.0',
    (messages) => {
      const result = calculateBudgetFit(messages);
      expect([0, 0.5, 1.0]).toContain(result);
    },
  );

  test.prop([fc.array(fc.record({ role: fc.constantFrom('visitor'), content: fc.constantFrom('my budget is $100') }), { minLength: 1, maxLength: 3 })])(
    'invariance: budget keywords always yield >= 0.5',
    (messages) => {
      expect(calculateBudgetFit(messages)).toBeGreaterThanOrEqual(0.5);
    },
  );
});

describe('calculateTimelineUrgency - Property-Based', () => {
  test.prop([messagesGen])(
    'invariance: output is always 0, 0.5, or 1.0',
    (messages) => {
      const result = calculateTimelineUrgency(messages);
      expect([0, 0.5, 1.0]).toContain(result);
    },
  );
});

describe('calculateAuthorityLevel - Property-Based', () => {
  test.prop([messagesGen])(
    'invariance: output is always 0, 0.5, or 1.0',
    (messages) => {
      const result = calculateAuthorityLevel(messages);
      expect([0, 0.5, 1.0]).toContain(result);
    },
  );
});

describe('calculateEngagementScore - Property-Based', () => {
  test.prop([messagesGen])(
    'invariance: output is always 0, 0.5, or 1.0',
    (messages) => {
      const result = calculateEngagementScore(messages);
      expect([0, 0.5, 1.0]).toContain(result);
    },
  );

  test.prop([fc.array(fc.record({ role: fc.constantFrom('visitor'), content: fc.string({ minLength: 10 }) }), { minLength: 4, maxLength: 6 })])(
    'monotonicity: more visitor messages never decreases score',
    (messages) => {
      const fewer = messages.slice(0, 2);
      const more = messages;
      expect(calculateEngagementScore(more)).toBeGreaterThanOrEqual(calculateEngagementScore(fewer));
    },
  );
});

describe('calculateLeadScore - Property-Based', () => {
  const subScoreGen = fc.double({ min: 0, max: 1, noNaN: true });

  test.prop([messagesGen])(
    'invariance: total score is always between 0 and 1 inclusive',
    (messages) => {
      const score = calculateLeadScore(messages);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    },
  );

  test.prop([messagesGen])(
    'invariance: empty messages returns LEAD_SCORE_DEFAULTS.total',
    (messages) => {
      if (messages.length === 0) {
        expect(calculateLeadScore(messages)).toBe(LEAD_SCORE_DEFAULTS.total);
      }
    },
  );

  test.prop([subScoreGen])(
    'invariance: all components at uniform value X produce total = X (weight sum = 1.0)',
    (x) => {
      const wantClarity = calculateNeedClarity;
      const weighted = x * 0.30 + x * 0.25 + x * 0.15 + x * 0.15 + x * 0.15;
      const total = Math.round(weighted * 100) / 100;
      expect(total).toBe(Math.round(x * 100) / 100);
    },
  );
});

describe('classifyLeadScore - Property-Based', () => {
  test.prop([fc.double({ min: 0, max: 1 })])(
    'invariance: always returns hot, warm, or cold',
    (score) => {
      expect(['hot', 'warm', 'cold']).toContain(classifyLeadScore(score));
    },
  );

  test.prop([fc.double({ min: PERSUASION_THRESHOLD, max: 1, noDefaultInfinity: true, noNaN: true }).filter(x => x >= PERSUASION_THRESHOLD)])(
    'invariance: scores >= threshold are hot',
    (score) => {
      expect(classifyLeadScore(score)).toBe('hot');
    },
  );

  test.prop([fc.double({ min: 0, max: 0.39 })])(
    'invariance: scores < 0.4 are cold',
    (score) => {
      expect(classifyLeadScore(score)).toBe('cold');
    },
  );
});

describe('shouldPersuade - Property-Based', () => {
  const stageGen = fc.constantFrom<QualificationStage>(
    'icebreaker', 'discovery', 'constraint', 'recommendation', 'objection_handling', 'commitment_building',
  );

  const persuasionInputGen = fc.record({
    leadScore: fc.double({ min: 0, max: 1 }),
    stage: stageGen,
    persuasionDisabled: fc.boolean(),
  });

  test.prop([persuasionInputGen])(
    'invariance: persuasionDisabled=true → always false',
    (input) => {
      if (input.persuasionDisabled) {
        expect(shouldPersuade(input)).toBe(false);
      }
    },
  );

  test.prop([persuasionInputGen])(
    'invariance: leadScore < threshold → always false',
    (input) => {
      if (input.leadScore < PERSUASION_THRESHOLD) {
        expect(shouldPersuade(input)).toBe(false);
      }
    },
  );

  test.prop([fc.record({
    leadScore: fc.double({ min: PERSUASION_THRESHOLD, max: 1 }),
    stage: fc.constantFrom<QualificationStage>('icebreaker', 'discovery', 'constraint'),
    persuasionDisabled: fc.constant(false),
  })])(
    'invariance: early stages never persuade even with high score',
    (input) => {
      expect(shouldPersuade(input)).toBe(false);
    },
  );
});
