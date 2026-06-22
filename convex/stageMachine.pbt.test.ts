import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { checkStageRegressionLoop, advanceStage } from './stageMachine';

const STAGES = ['icebreaker', 'preference_discovery', 'constraint_id', 'recommendation', 'objection_handling', 'commitment_building', 'disqualified'] as const;
const stageGen = fc.constantFrom(...STAGES);
const historyGen = fc.array(stageGen, { minLength: 0, maxLength: 20 });
const thresholdGen = fc.integer({ min: 1, max: 10 });

describe('checkStageRegressionLoop - Property-Based', () => {
  test.prop([historyGen, stageGen])(
    'invariance: count is always between 0 and 10',
    (history, currentStage) => {
      const result = checkStageRegressionLoop(history, currentStage);
      expect(result.count).toBeGreaterThanOrEqual(0);
      expect(result.count).toBeLessThanOrEqual(10);
    },
  );

  test.prop([historyGen, stageGen])(
    'invariance: blocked is true iff count >= threshold (default 4)',
    (history, currentStage) => {
      const result = checkStageRegressionLoop(history, currentStage);
      expect(result.blocked).toBe(result.count >= 4);
    },
  );

  test.prop([historyGen, stageGen, thresholdGen])(
    'invariance: blocked respects custom threshold',
    (history, currentStage, threshold) => {
      const result = checkStageRegressionLoop(history, currentStage, threshold);
      expect(result.blocked).toBe(result.count >= threshold);
    },
  );

  test.prop([fc.array(stageGen, { minLength: 0, maxLength: 1 }), stageGen])(
    'invariance: short history (< 2) never blocks',
    (shortHistory, currentStage) => {
      const result = checkStageRegressionLoop(shortHistory, currentStage);
      expect(result.blocked).toBe(false);
      expect(result.count).toBe(0);
    },
  );

  test.prop([historyGen, stageGen])(
    'invariance: count equals occurrences of currentStage in last 10 (when history >= 2)',
    (history, currentStage) => {
      fc.pre(history.length >= 2);
      const result = checkStageRegressionLoop(history, currentStage);
      const expectedCount = history.slice(-10).filter(s => s === currentStage).length;
      expect(result.count).toBe(expectedCount);
    },
  );

  test.prop([historyGen, stageGen])(
    'invariance: return types are correct',
    (history, currentStage) => {
      const result = checkStageRegressionLoop(history, currentStage);
      expect(typeof result.blocked).toBe('boolean');
      expect(Number.isInteger(result.count)).toBe(true);
    },
  );

  test.prop([fc.array(stageGen, { minLength: 10, maxLength: 20 }), stageGen])(
    'invariance: only the last 10 entries are considered',
    (longHistory, currentStage) => {
      const window10 = longHistory.slice(-10);
      const expectedCount = window10.filter(s => s === currentStage).length;
      const result = checkStageRegressionLoop(longHistory, currentStage);
      expect(result.count).toBe(expectedCount);
    },
  );
});

describe('advanceStage - Property-Based', () => {
  const intentGen = fc.constantFrom(null, 'buying_signal', 'disqualifier', 'inquiry', 'comparison', 'neutral_browse');
  const actionGen = fc.constantFrom<import('./stageMachine').DialogueAction | null>(null, 'prob_preference', 'prob_category', 'suggestion', 'objection_handle', 'topic_transition');
  const leadScoreGen = fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined });
  const leadScoreObjGen = leadScoreGen.map(total => total !== undefined ? { total } : undefined);

  test.prop([stageGen, intentGen, actionGen])(
    'invariance: disqualified stage never transitions away',
    (_, intent, action) => {
      const result = advanceStage('disqualified', intent, action);
      expect(result).toBe('disqualified');
    },
  );

  test.prop([stageGen, intentGen, actionGen, leadScoreObjGen])(
    'invariance: output is always a valid stage',
    (currentStage, intent, action, leadScore) => {
      const result = advanceStage(currentStage, intent, action, leadScore);
      expect(STAGES).toContain(result);
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: icebreaker always advances to preference_discovery',
    (intent, action, leadScore) => {
      expect(advanceStage('icebreaker', intent, action, leadScore)).toBe('preference_discovery');
    },
  );

  test.prop([actionGen, leadScoreObjGen])(
    'invariance: commitment_building is absorbing (no forward transitions)',
    (action, leadScore) => {
      expect(advanceStage('commitment_building', 'buying_signal', action, leadScore)).toBe('commitment_building');
    },
  );
});
