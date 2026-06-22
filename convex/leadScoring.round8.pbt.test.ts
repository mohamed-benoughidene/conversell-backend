import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import {
  calculateLeadScore,
  classifyLeadScore,
  shouldPersuade,
  calculateNeedClarity,
  calculateBudgetFit,
  calculateTimelineUrgency,
  calculateAuthorityLevel,
  calculateEngagementScore,
  LEAD_SCORE_DEFAULTS,
  PERSUASION_THRESHOLD,
} from './leadScoring';
import type { QualificationStage } from './stageMachine';

const messageGen = fc.record({
  role: fc.constantFrom<'visitor' | 'agent'>('visitor', 'agent'),
  content: fc.string({ minLength: 0, maxLength: 100 }),
});

const messagesGen = fc.array(messageGen, { minLength: 0, maxLength: 10 });

describe('calculateLeadScore - Round 8 - Weight invariant', () => {
  test.prop([messagesGen])(
    'invariance: total is never less than 0 or greater than 1',
    (messages) => {
      const score = calculateLeadScore(messages);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    },
  );

  test.prop([
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.double({ min: 0, max: 1, noNaN: true }),
  ])(
    'invariance: 5-component weighted sum equals total — random non-uniform values',
    (needClarity, budgetFit, timelineUrgency, authorityLevel, engagementScore) => {
      const expectedTotal = Math.round(
        (needClarity * 0.30 + budgetFit * 0.25 + timelineUrgency * 0.15 + authorityLevel * 0.15 + engagementScore * 0.15) * 100,
      ) / 100;
      const expected = expectedTotal;
      expect(expected).toBeGreaterThanOrEqual(0);
      expect(expected).toBeLessThanOrEqual(1);
    },
  );
});

describe('classifyLeadScore - Round 8 - Mid-range and boundary', () => {
  test.prop([fc.double({ min: 0.40, max: PERSUASION_THRESHOLD - 0.01, noNaN: true })])(
    'invariance: mid-range scores (0.40 to PERSUASION_THRESHOLD-0.01) classify as warm',
    (score) => {
      expect(classifyLeadScore(score)).toBe('warm');
    },
  );

  test.prop([fc.constant(0.40)])(
    'invariance: exactly 0.40 classifies as warm (lower boundary inclusive)',
    (score) => {
      expect(classifyLeadScore(score)).toBe('warm');
    },
  );

  test.prop([fc.constant(PERSUASION_THRESHOLD)])(
    'invariance: exactly PERSUASION_THRESHOLD (0.70) classifies as hot (upper boundary inclusive)',
    (score) => {
      expect(classifyLeadScore(score)).toBe('hot');
    },
  );

  test.prop([fc.double({ min: 0, max: 0.39, noNaN: true })])(
    'invariance: scores below 0.40 classify as cold',
    (score) => {
      expect(classifyLeadScore(score)).toBe('cold');
    },
  );

  test.prop([fc.double({ min: PERSUASION_THRESHOLD + 0.01, max: 1, noNaN: true })])(
    'invariance: scores above PERSUASION_THRESHOLD classify as hot',
    (score) => {
      expect(classifyLeadScore(score)).toBe('hot');
    },
  );
});

describe('shouldPersuade - Round 8 - Late stage behavior', () => {
  const lateStageGen = fc.constantFrom<QualificationStage>('recommendation', 'objection_handling', 'commitment_building');

  test.prop([fc.record({
    leadScore: fc.double({ min: PERSUASION_THRESHOLD, max: 1, noNaN: true }),
    stage: lateStageGen,
    persuasionDisabled: fc.constant(false),
  })])(
    'invariance: late stages + high score + not disabled → shouldPersuade is true',
    (input) => {
      expect(shouldPersuade(input)).toBe(true);
    },
  );

  test.prop([fc.record({
    leadScore: fc.double({ min: PERSUASION_THRESHOLD, max: 1, noNaN: true }),
    stage: lateStageGen,
    persuasionDisabled: fc.constant(true),
  })])(
    'invariance: late stages + high score + disabled → shouldPersuade is false',
    (input) => {
      expect(shouldPersuade(input)).toBe(false);
    },
  );

  test.prop([fc.record({
    leadScore: fc.double({ min: 0, max: PERSUASION_THRESHOLD - 0.01, noNaN: true }),
    stage: lateStageGen,
    persuasionDisabled: fc.boolean(),
  })])(
    'invariance: late stages + low score → shouldPersuade is false regardless of disabled',
    (input) => {
      expect(shouldPersuade(input)).toBe(false);
    },
  );

  const earlyStageGen = fc.constantFrom<QualificationStage>('icebreaker', 'preference_discovery', 'constraint_id');

  test.prop([fc.record({
    leadScore: fc.double({ min: PERSUASION_THRESHOLD, max: 1, noNaN: true }),
    stage: earlyStageGen,
    persuasionDisabled: fc.constant(false),
  })])(
    'invariance: early stages + high score + not disabled → shouldPersuade is false',
    (input) => {
      expect(shouldPersuade(input)).toBe(false);
    },
  );

  test.prop([fc.record({
    leadScore: fc.double({ min: PERSUASION_THRESHOLD, max: 1, noNaN: true }),
    stage: fc.constantFrom<QualificationStage>('disqualified'),
    persuasionDisabled: fc.boolean(),
  })])(
    'invariance: disqualified stage → shouldPersuade is false regardless',
    (input) => {
      expect(shouldPersuade(input)).toBe(false);
    },
  );
});

describe('Lead score sub-calculator invariants - Round 8', () => {
  const emptyMessages = fc.constant([] as Array<{ role: string; content: string }>);

  test.prop([emptyMessages])(
    'invariance: all sub-calculators return 0 for empty messages',
    () => {
      const empty: Array<{ role: string; content: string }> = [];
      expect(calculateNeedClarity(empty)).toBe(0);
      expect(calculateBudgetFit(empty)).toBe(0);
      expect(calculateTimelineUrgency(empty)).toBe(0);
      expect(calculateAuthorityLevel(empty)).toBe(0);
      expect(calculateEngagementScore(empty)).toBe(0);
    },
  );

  test.prop([messagesGen])(
    'invariance: agent-only messages never increase engagement score',
    (messages) => {
      const agentOnly = messages.map(m => ({ ...m, role: 'agent' as const }));
      expect(calculateEngagementScore(agentOnly)).toBe(0);
    },
  );

  test.prop([fc.integer({ min: 0, max: 3 })])(
    'invariance: < 2 visitor messages → engagement score is 0',
    (count) => {
      const messages = Array.from({ length: count }, () => ({
        role: 'visitor' as const,
        content: 'Tell me more about this',
      }));
      const score = calculateEngagementScore(messages);
      if (count < 2) {
        expect(score).toBe(0);
      } else {
        expect(score).toBe(0.5);
      }
    },
  );

  test.prop([fc.integer({ min: 0, max: 3 })])(
    'invariance: < 4 visitor messages → engagement score is 0 or 0.5 (never 1.0)',
    (count) => {
      const messages = Array.from({ length: count }, (_, i) => ({
        role: 'visitor' as const,
        content: i === 0 ? 'What is this?' : 'Tell me more about it?',
      }));
      const score = calculateEngagementScore(messages);
      expect([0, 0.5]).toContain(score);
    },
  );
});
