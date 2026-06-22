import { describe, it, expect } from 'vitest';
import {
  parseAction,
  getCurrentStage,
  getAllowedActionsForStage,
  advanceStage,
  checkStageRegressionLoop,
} from './stageMachine';

describe('Stage Machine', () => {
  describe('parseAction', () => {
    it('parses valid actions', () => {
      expect(parseAction('prob_preference')).toBe('prob_preference');
      expect(parseAction('suggestion')).toBe('suggestion');
      expect(parseAction('objection_handle')).toBe('objection_handle');
    });

    it('returns null for undefined input', () => {
      expect(parseAction(undefined)).toBeNull();
    });

    it('returns null for invalid action', () => {
      expect(parseAction('invalid_action')).toBeNull();
    });

    it('trims and lowercases input', () => {
      expect(parseAction('  SUGGESTION  ')).toBe('suggestion');
    });
  });

  describe('getCurrentStage', () => {
    it('returns stage from session', () => {
      expect(getCurrentStage({ currentStage: 'icebreaker' })).toBe('icebreaker');
    });

    it('returns default preference_discovery when no stage', () => {
      expect(getCurrentStage({})).toBe('preference_discovery');
    });

    it('returns default when currentStage is undefined', () => {
      expect(getCurrentStage({ currentStage: undefined })).toBe('preference_discovery');
    });
  });

  describe('getAllowedActionsForStage', () => {
    it('returns actions for icebreaker', () => {
      expect(getAllowedActionsForStage('icebreaker')).toEqual(['prob_preference']);
    });

    it('returns actions for preference_discovery', () => {
      expect(getAllowedActionsForStage('preference_discovery')).toEqual(['prob_preference', 'prob_category']);
    });

    it('returns actions for recommendation', () => {
      expect(getAllowedActionsForStage('recommendation')).toEqual(['suggestion', 'objection_handle']);
    });

    it('returns empty for commitment_building', () => {
      expect(getAllowedActionsForStage('commitment_building')).toEqual([]);
    });

    it('returns empty for disqualified', () => {
      expect(getAllowedActionsForStage('disqualified')).toEqual([]);
    });
  });

  describe('advanceStage', () => {
    it('stays disqualified', () => {
      expect(advanceStage('disqualified', 'buying_signal', 'suggestion')).toBe('disqualified');
    });

    it('advances icebreaker to preference_discovery', () => {
      expect(advanceStage('icebreaker', null, null)).toBe('preference_discovery');
    });

    it('stays in preference_discovery without buying signal', () => {
      expect(advanceStage('preference_discovery', 'neutral_browse', null)).toBe('preference_discovery');
    });

    it('advances to constraint_id on buying signal', () => {
      expect(advanceStage('preference_discovery', 'buying_signal', null)).toBe('constraint_id');
    });

    it('advances to constraint_id on suggestion action', () => {
      expect(advanceStage('preference_discovery', null, 'suggestion')).toBe('constraint_id');
    });

    it('stays in constraint_id when lead score is low', () => {
      expect(advanceStage('constraint_id', 'buying_signal', 'suggestion', { total: 0.3 })).toBe('constraint_id');
    });

    it('advances to recommendation when lead score is high with buying signal', () => {
      expect(advanceStage('constraint_id', 'buying_signal', 'suggestion', { total: 0.7 })).toBe('recommendation');
    });

    it('stays in constraint_id when no buying signal despite high score', () => {
      expect(advanceStage('constraint_id', 'neutral_browse', null, { total: 0.7 })).toBe('constraint_id');
    });

    it('advances recommendation to objection_handling on objection', () => {
      expect(advanceStage('recommendation', null, 'objection_handle')).toBe('objection_handling');
    });

    it('advances recommendation to objection_handling on disqualifier', () => {
      expect(advanceStage('recommendation', 'disqualifier', null)).toBe('objection_handling');
    });

    it('advances recommendation to commitment_building normally', () => {
      expect(advanceStage('recommendation', null, 'suggestion')).toBe('commitment_building');
    });

    it('advances objection_handling to commitment_building', () => {
      expect(advanceStage('objection_handling', null, null)).toBe('commitment_building');
    });

    it('stays in commitment_building', () => {
      expect(advanceStage('commitment_building', null, null)).toBe('commitment_building');
    });
  });

  describe('checkStageRegressionLoop', () => {
    it('returns not blocked when history is short', () => {
      expect(checkStageRegressionLoop(['a'], 'b')).toEqual({ blocked: false, count: 0 });
    });

    it('returns not blocked when under threshold', () => {
      const history = ['a', 'b', 'a', 'b', 'a', 'b', 'a', 'b', 'a', 'b'];
      expect(checkStageRegressionLoop(history, 'a', 6)).toEqual({ blocked: false, count: 5 });
    });

    it('blocks when stage repeats >= threshold within window', () => {
      const history = ['a', 'a', 'a', 'a', 'a', 'a', 'a', 'a'];
      expect(checkStageRegressionLoop(history, 'a', 6)).toEqual({ blocked: true, count: 8 });
    });

    it('uses default threshold of 6', () => {
      const history = Array(10).fill('a');
      const result = checkStageRegressionLoop(history, 'a');
      expect(result.blocked).toBe(true);
      expect(result.count).toBe(10);
    });

    it('only looks at last 10 entries in history', () => {
      const history = Array(20).fill('a');
      const result = checkStageRegressionLoop(history, 'a', 6);
      expect(result.blocked).toBe(true);
      expect(result.count).toBe(10);
    });
  });
});
