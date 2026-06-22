import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { advanceStage, checkStageRegressionLoop, getCurrentStage, getAllowedActionsForStage } from './stageMachine';
import type { QualificationStage, DialogueAction } from './stageMachine';

const STAGES: QualificationStage[] = ['icebreaker', 'preference_discovery', 'constraint_id', 'recommendation', 'objection_handling', 'commitment_building', 'disqualified'];
const stageGen = fc.constantFrom(...STAGES);
const intentGen = fc.constantFrom<string | null>(null, 'buying_signal', 'disqualifier', 'inquiry', 'comparison', 'neutral_browse');
const actionGen = fc.constantFrom<DialogueAction | null>(null, 'prob_preference', 'prob_category', 'suggestion', 'objection_handle', 'topic_transition');
const leadScoreGen = fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined });
const leadScoreObjGen = leadScoreGen.map(total => total !== undefined ? { total } : undefined);

const historyGen = fc.array(fc.constantFrom(...STAGES), { minLength: 0, maxLength: 20 });

describe('advanceStage - Round 8 - Untested transition invariants', () => {
  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: icebreaker advances regardless of disqualifier intent',
    (intent, action, leadScore) => {
      expect(advanceStage('icebreaker', intent, action, leadScore)).toBe('preference_discovery');
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: preference_discovery with buying_signal or suggestion → constraint_id',
    (intent, action, leadScore) => {
      if (intent === 'buying_signal' || action === 'suggestion') {
        expect(advanceStage('preference_discovery', intent, action, leadScore)).toBe('constraint_id');
      }
    },
  );

  test.prop([intentGen, leadScoreObjGen])(
    'invariance: preference_discovery without buying_signal or suggestion stays',
    (intent, leadScore) => {
      fc.pre(intent !== 'buying_signal');
      const result = advanceStage('preference_discovery', intent, null, leadScore);
      expect(result).toBe('preference_discovery');
    },
  );

  test.prop([leadScoreObjGen])(
    'invariance: constraint_id with buying_signal + suggestion + leadScore >= 0.40 → recommendation',
    (leadScore) => {
      fc.pre(leadScore !== undefined && leadScore.total >= 0.40);
      expect(advanceStage('constraint_id', 'buying_signal', 'suggestion', leadScore)).toBe('recommendation');
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: constraint_id without buying_signal + suggestion + leadScore >= 0.40 stays',
    (intent, action, leadScore) => {
      const meetsAll = intent === 'buying_signal' && action === 'suggestion' && leadScore !== undefined && leadScore.total >= 0.40;
      fc.pre(!meetsAll);
      expect(advanceStage('constraint_id', intent, action, leadScore)).toBe('constraint_id');
    },
  );

  test.prop([leadScoreObjGen])(
    'invariance: recommendation with objection_handle → objection_handling',
    (leadScore) => {
      expect(advanceStage('recommendation', 'inquiry', 'objection_handle', leadScore)).toBe('objection_handling');
    },
  );

  test.prop([actionGen, leadScoreObjGen])(
    'invariance: recommendation with disqualifier intent → objection_handling',
    (action, leadScore) => {
      expect(advanceStage('recommendation', 'disqualifier', action, leadScore)).toBe('objection_handling');
    },
  );

  test.prop([intentGen, leadScoreObjGen])(
    'invariance: recommendation without objection_handle or disqualifier → commitment_building',
    (intent, leadScore) => {
      fc.pre(intent !== 'disqualifier');
      expect(advanceStage('recommendation', intent, null, leadScore)).toBe('commitment_building');
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: recommendation without objection_handle (other actions) → commitment_building',
    (intent, action, leadScore) => {
      fc.pre(action !== 'objection_handle' && intent !== 'disqualifier');
      expect(advanceStage('recommendation', intent, action, leadScore)).toBe('commitment_building');
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: objection_handling always advances to commitment_building',
    (intent, action, leadScore) => {
      expect(advanceStage('objection_handling', intent, action, leadScore)).toBe('commitment_building');
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: commitment_building never transitions (disqualifier ignored)',
    (intent, action, leadScore) => {
      expect(advanceStage('commitment_building', intent, action, leadScore)).toBe('commitment_building');
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: disqualified never transitions (even with buying_signal)',
    (intent, action, leadScore) => {
      expect(advanceStage('disqualified', intent, action, leadScore)).toBe('disqualified');
    },
  );
});

describe('advanceStage - Round 8 - buying_signal path from constraint_id', () => {
  test.prop([leadScoreGen])(
    'invariance: constraint_id buying_signal + suggestion with leadScore < 0.40 stays',
    (total) => {
      const leadScore = total !== undefined ? { total } : undefined;
      if (!leadScore || leadScore.total < 0.40) {
        expect(advanceStage('constraint_id', 'buying_signal', 'suggestion', leadScore)).toBe('constraint_id');
      }
    },
  );
});

describe('checkStageRegressionLoop - Round 8 - Edge cases', () => {
  test.prop([historyGen, stageGen])(
    'invariance: all same stage in window of exactly 9 → count is 9 (not blocked at default 4, but blocked at threshold 10)',
    (_, stage) => {
      const history = Array(9).fill(stage);
      const result = checkStageRegressionLoop(history, stage);
      expect(result.count).toBe(9);
      expect(result.blocked).toBe(true);
    },
  );

  const noMatchHistoryGen = fc.array(
    fc.constantFrom('icebreaker' as const, 'preference_discovery' as const, 'constraint_id' as const, 'recommendation' as const, 'objection_handling' as const, 'commitment_building' as const, 'disqualified' as const),
    { minLength: 2, maxLength: 20 },
  );

  test.prop([noMatchHistoryGen, stageGen])(
    'invariance: no matching stage in history → count is 0',
    (history, currentStage) => {
      const filtered = history.filter(s => s !== currentStage);
      fc.pre(filtered.length === history.length && filtered.length >= 2);
      const result = checkStageRegressionLoop(filtered, currentStage);
      expect(result.count).toBe(0);
      expect(result.blocked).toBe(false);
    },
  );

  test.prop([stageGen])(
    'invariance: empty history has count 0 and blocked false',
    (stage) => {
      expect(checkStageRegressionLoop([], stage)).toEqual({ blocked: false, count: 0 });
    },
  );

  test.prop([stageGen])(
    'invariance: undefined history has count 0 and blocked false',
    (stage) => {
      expect(checkStageRegressionLoop(undefined as any, stage)).toEqual({ blocked: false, count: 0 });
    },
  );

  test.prop([stageGen])(
    'invariance: null history has count 0 and blocked false',
    (stage) => {
      expect(checkStageRegressionLoop(null as any, stage)).toEqual({ blocked: false, count: 0 });
    },
  );

  test.prop([historyGen, stageGen])(
    'invariance: threshold of 1 blocks on any match (count >= 1)',
    (history, stage) => {
      fc.pre(history.length >= 2);
      const result = checkStageRegressionLoop(history, stage, 1);
      expect(result.blocked).toBe(result.count >= 1);
    },
  );

  test.prop([historyGen, stageGen])(
    'invariance: threshold of 10 only blocks when count is 10',
    (history, stage) => {
      fc.pre(history.length >= 2);
      const result = checkStageRegressionLoop(history, stage, 10);
      expect(result.blocked).toBe(result.count >= 10);
    },
  );
});

describe('getCurrentStage - Round 8', () => {
  test.prop([fc.option(fc.constantFrom(...STAGES), { nil: undefined })])(
    'invariance: undefined currentStage defaults to preference_discovery',
    (stage) => {
      const session = stage !== undefined ? { currentStage: stage } : {};
      expect(getCurrentStage(session)).toBe(stage ?? 'preference_discovery');
    },
  );
});

describe('getAllowedActionsForStage - Round 8', () => {
  test.prop([stageGen])(
    'invariance: each stage returns a valid action list',
    (stage) => {
      const actions = getAllowedActionsForStage(stage);
      expect(Array.isArray(actions)).toBe(true);
      for (const a of actions) {
        expect(['prob_preference', 'prob_category', 'suggestion', 'objection_handle', 'topic_transition']).toContain(a);
      }
    },
  );

  test.prop([stageGen])(
    'invariance: commitment_building and disqualified have empty action lists',
    (stage) => {
      if (stage === 'commitment_building' || stage === 'disqualified') {
        expect(getAllowedActionsForStage(stage)).toEqual([]);
      }
    },
  );

  test.prop([stageGen])(
    'invariance: icebreaker only allows prob_preference',
    (stage) => {
      if (stage === 'icebreaker') {
        expect(getAllowedActionsForStage(stage)).toEqual(['prob_preference']);
      }
    },
  );
});
