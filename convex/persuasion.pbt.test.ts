import { describe, it, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import {
  selectPersuasionTechniques,
  validateTechniques,
  type TechniqueName,
} from './conversation/persuasion';
import type { VisitorState } from './conversation/types';
import { shouldPersuade, PERSUASION_THRESHOLD } from './leadScoring';
import { advanceStage, checkStageRegressionLoop } from './stageMachine';
import { validateTransition } from './stateMachine';
import type { QualificationStage, DialogueAction } from './stageMachine';

// ---------------------------------------------------------------------------
// Shared generators
// ---------------------------------------------------------------------------

const ALL_STAGES: QualificationStage[] = [
  'icebreaker',
  'preference_discovery',
  'constraint_id',
  'recommendation',
  'objection_handling',
  'commitment_building',
  'disqualified',
];

const stageGen = fc.constantFrom(...ALL_STAGES);

const ALL_INTENTS = [null, 'buying_signal', 'disqualifier', 'inquiry', 'comparison', 'neutral_browse'] as const;
const intentGen = fc.constantFrom(...ALL_INTENTS);

const ACTIONS: DialogueAction[] = [
  'prob_preference',
  'prob_category',
  'suggestion',
  'objection_handle',
  'topic_transition',
];
const actionGen = fc.constantFrom<DialogueAction | null>(null, ...ACTIONS);

const leadScoreObjGen = fc
  .option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined })
  .map((total) => (total !== undefined ? { total } : undefined));

const ALL_TECHNIQUES: TechniqueName[] = [
  'authority',
  'scarcity',
  'social_proof',
  'framing',
  'argument_quality',
  'argument_quantity',
  'fluency',
  'emotional_appeal',
  'reciprocity',
  'commitment_consistency',
  'foot_in_the_door',
];

const techniqueGen = fc.constantFrom(...ALL_TECHNIQUES);

const ALL_SESSION_STATES = ['idle', 'probing', 'active', 'paused', 'dismissed', 'resolved'] as const;
const sessionStateGen = fc.constantFrom(...ALL_SESSION_STATES);

// Filtered generators — avoid the technique under test so that duplicates in input
// don't survive dedup and produce false-positive failures.
const notScarcity = techniqueGen.filter((t) => t !== 'scarcity');
const notSocialProof = techniqueGen.filter((t) => t !== 'social_proof');
const notAuthority = techniqueGen.filter((t) => t !== 'authority');
const notEmotional = techniqueGen.filter((t) => t !== 'emotional_appeal');
const notReciprocity = techniqueGen.filter((t) => t !== 'reciprocity');

// ---------------------------------------------------------------------------
// 1. selectPersuasionTechniques — exhaustive VisitorState combinations
// ---------------------------------------------------------------------------

const personaGen = fc.constantFrom<VisitorState['persona']>('active', 'neutral', 'passive');
const decisionStyleGen = fc.constantFrom<VisitorState['decisionStyle']>('rational', 'dependent', 'intuitive');
const boolGen = fc.boolean();

const visitorStateGen: fc.Arbitrary<VisitorState> = fc
  .record({
    persona: personaGen,
    decisionStyle: decisionStyleGen,
    isPriceSensitive: boolGen,
    isComparing: boolGen,
    isUncertainQuality: boolGen,
    needsToThink: boolGen,
    isDisqualified: boolGen,
    occupation: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: undefined }),
  })
  .map((r) => ({
    persona: r.persona as VisitorState['persona'],
    decisionStyle: r.decisionStyle as VisitorState['decisionStyle'],
    isPriceSensitive: r.isPriceSensitive as boolean,
    isComparing: r.isComparing as boolean,
    isUncertainQuality: r.isUncertainQuality as boolean,
    needsToThink: r.needsToThink as boolean,
    isDisqualified: r.isDisqualified as boolean,
    occupation: r.occupation as string | null,
  }));

describe('selectPersuasionTechniques — Property-Based', () => {
  test.prop([visitorStateGen])(
    'invariance: output is always a string array with 0-3 elements',
    (state) => {
      const result = selectPersuasionTechniques(state);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeGreaterThanOrEqual(0);
      expect(result.length).toBeLessThanOrEqual(3);
      for (const t of result) {
        expect(ALL_TECHNIQUES).toContain(t);
      }
    },
  );

  test.prop([visitorStateGen])(
    'invariance: all elements are unique (no duplicates)',
    (state) => {
      const result = selectPersuasionTechniques(state);
      expect(new Set(result).size).toBe(result.length);
    },
  );

  test.prop([visitorStateGen])(
    'PERS-007: disqualified returns empty array regardless of other flags',
    (state) => {
      fc.pre(state.isDisqualified === true);
      const result = selectPersuasionTechniques(state);
      expect(result).toEqual([]);
    },
  );

  test.prop([visitorStateGen])(
    'PERS-007: passive returns empty array regardless of other flags',
    (state) => {
      fc.pre(state.persona === 'passive');
      const result = selectPersuasionTechniques(state);
      expect(result).toEqual([]);
    },
  );

  test.prop([visitorStateGen])(
    'invariance: isDisqualified takes priority over passive',
    (state) => {
      fc.pre(state.isDisqualified === true && state.persona === 'passive');
      const result = selectPersuasionTechniques(state);
      expect(result).toEqual([]);
    },
  );

  test.prop([visitorStateGen])(
    'PERS-013: output never contains duplicates even with overlapping primary flags',
    (state) => {
      const result = selectPersuasionTechniques(state);
      expect(new Set(result).size).toBe(result.length);
    },
  );
});

// ---------------------------------------------------------------------------
// 2. validateTechniques — stock boundary, reviews boundary, duplicates, cap
// ---------------------------------------------------------------------------

describe('validateTechniques — Property-Based', () => {
  test.prop([fc.array(techniqueGen, { minLength: 0, maxLength: 10 })])(
    'invariance: output is always string[], length <= 3, no duplicates',
    (raw) => {
      const result = validateTechniques(raw);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
      expect(new Set(result).size).toBe(result.length);
      for (const t of result) expect(ALL_TECHNIQUES).toContain(t);
    },
  );

  // --- stock boundary: stock=10 → scarcity preserved ---
  test('PERS-001: stock=10 preserves scarcity (standalone)', () => {
    expect(validateTechniques(['scarcity'], 10)).toContain('scarcity');
  });

  test.prop([notScarcity])(
    'PERS-001: stock=10 preserves scarcity (with other techniques)',
    (other) => {
      const result = validateTechniques(['scarcity', other], 10);
      expect(result).toContain('scarcity');
    },
  );

  test.prop([notScarcity])(
    'PERS-001: stock=11 replaces scarcity with framing',
    (other) => {
      const result = validateTechniques(['scarcity', other], 11);
      // Write assertion: only one scarcity was in input, it got replaced
      expect(result).not.toContain('scarcity');
      expect(result).toContain('framing');
    },
  );

  test.prop([notScarcity])(
    'stock=null → framing (no scarcity)',
    (other) => {
      const result = validateTechniques(['scarcity', other], null);
      expect(result).not.toContain('scarcity');
      expect(result).toContain('framing');
    },
  );

  test.prop([notScarcity])(
    'PERS-002: stock=undefined → framing (no scarcity)',
    (other) => {
      const result = validateTechniques(['scarcity', other], undefined);
      expect(result).not.toContain('scarcity');
      expect(result).toContain('framing');
    },
  );

  test('PERS-002: stock=-1 (negative) → scarcity preserved (-1 > 10 is false)', () => {
    expect(validateTechniques(['scarcity'], -1)).toContain('scarcity');
  });

  // --- reviews boundary ---
  test.prop([notSocialProof])(
    'PERS-004: hasReviews=true → social_proof stays',
    (other) => {
      const result = validateTechniques(['social_proof', other], undefined, true);
      expect(result).toContain('social_proof');
    },
  );

  test.prop([notAuthority.filter((t) => t !== 'social_proof')])(
    'PERS-004: hasReviews=false AND authority not present → social_proof becomes authority',
    (other) => {
      const result = validateTechniques(['social_proof', other], undefined, false);
      expect(result).not.toContain('social_proof');
      expect(result).toContain('authority');
    },
  );

  test.prop([notSocialProof])(
    'PERS-003: hasReviews=false AND authority already present → social_proof is spliced out',
    (other) => {
      const result = validateTechniques(['social_proof', 'authority', other], undefined, false);
      expect(result).not.toContain('social_proof');
      expect(result).toContain('authority');
    },
  );

  test.prop([notReciprocity.filter((t) => t !== 'emotional_appeal')])(
    'PERS-004: hasReviews=undefined → emotional becomes reciprocity (when reciprocity not present)',
    (other) => {
      const result = validateTechniques(['emotional_appeal', other], undefined, undefined);
      expect(result).not.toContain('emotional_appeal');
      expect(result).toContain('reciprocity');
    },
  );

  test('hasReviews=undefined → emotional stays if reciprocity already present', () => {
    const result = validateTechniques(['emotional_appeal', 'reciprocity'], undefined, undefined);
    expect(result).toContain('emotional_appeal');
    expect(result).toContain('reciprocity');
  });

  test('hasReviews=null → triggers emotional→reciprocity replacement (ADV-007 fix)', () => {
    const result = validateTechniques(['emotional_appeal', 'social_proof'], undefined, null as any);
    expect(result).not.toContain('emotional_appeal');
    expect(result).toContain('reciprocity');
    expect(result).toContain('social_proof');
  });

  // --- duplicates and cap ---
  test.prop([fc.array(techniqueGen, { minLength: 0, maxLength: 5 })])(
    'invariance: duplicates are removed',
    (raw) => {
      const withDupes = [...raw, ...raw];
      const result = validateTechniques(withDupes);
      expect(new Set(result).size).toBe(result.length);
    },
  );

  test.prop([fc.array(techniqueGen, { minLength: 0, maxLength: 6 })])(
    'invariance: result is always capped at 3',
    (raw) => {
      const result = validateTechniques(raw);
      expect(result.length).toBeLessThanOrEqual(3);
    },
  );

  // --- invalid technique names ---
  test.prop([fc.constantFrom(...ALL_TECHNIQUES), fc.string({ minLength: 1, maxLength: 10 })])(
    'invalid names are filtered out by type system at runtime (no crash)',
    (valid, invalid) => {
      const input = [valid, invalid as TechniqueName];
      const result = validateTechniques(input);
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(3);
    },
  );
});

// ---------------------------------------------------------------------------
// 3. shouldPersuade — 3 AND conditions, boundary at 0.70
// ---------------------------------------------------------------------------

describe('shouldPersuade — Property-Based', () => {
  const persuasionStageGen = fc.constantFrom<QualificationStage>(
    'recommendation',
    'objection_handling',
    'commitment_building',
  );
  const nonPersuasionStageGen = fc.constantFrom<QualificationStage>(
    'icebreaker',
    'preference_discovery',
    'constraint_id',
    'disqualified',
  );

  test.prop([fc.double({ min: 0, max: 1, noNaN: true }), stageGen, fc.boolean()])(
    'invariance: returns boolean',
    (score, stage, disabled) => {
      const result = shouldPersuade({ leadScore: score, stage, persuasionDisabled: disabled });
      expect(typeof result).toBe('boolean');
    },
  );

  test.prop([fc.double({ min: 0, max: 1, noNaN: true }), stageGen])(
    'invariance: persuasionDisabled=true → false',
    (score, stage) => {
      expect(shouldPersuade({ leadScore: score, stage, persuasionDisabled: true })).toBe(false);
    },
  );

  test.prop([fc.double({ min: 0, max: 0.6999999, noNaN: true }), persuasionStageGen])(
    'PERS-008: score < 0.70 → false (sub-threshold boundary)',
    (score, stage) => {
      fc.pre(score < PERSUASION_THRESHOLD);
      const result = shouldPersuade({ leadScore: score, stage, persuasionDisabled: false });
      expect(result).toBe(false);
    },
  );

  test.prop([fc.double({ min: 0.70, max: 1, noNaN: true }), persuasionStageGen])(
    'PERS-008: score >= 0.70 on persuasion stage → true',
    (score, stage) => {
      fc.pre(score >= PERSUASION_THRESHOLD);
      const result = shouldPersuade({ leadScore: score, stage, persuasionDisabled: false });
      expect(result).toBe(true);
    },
  );

  test.prop([fc.double({ min: 0, max: 1, noNaN: true }), nonPersuasionStageGen])(
    'invariance: non-persuasion stages always return false regardless of score',
    (score, stage) => {
      const result = shouldPersuade({ leadScore: score, stage, persuasionDisabled: false });
      expect(result).toBe(false);
    },
  );

  // Specifically test PERS-007: icebreaker / preference_discovery / constraint_id / disqualified
  // are NOT persuasion stages even with max score.
  test.prop([fc.double({ min: 0.70, max: 1, noNaN: true })])(
    'PERS-007: icebreaker, preference_discovery, constraint_id, disqualified never persuade',
    (score) => {
      for (const s of ['icebreaker', 'preference_discovery', 'constraint_id', 'disqualified'] as const) {
        expect(
          shouldPersuade({ leadScore: score, stage: s, persuasionDisabled: false }),
        ).toBe(false);
      }
    },
  );

  test('exact boundary: 0.6999999 → false', () => {
    expect(
      shouldPersuade({ leadScore: 0.6999999, stage: 'recommendation', persuasionDisabled: false }),
    ).toBe(false);
  });

  test('exact boundary: 0.70 → true', () => {
    expect(
      shouldPersuade({ leadScore: 0.7, stage: 'recommendation', persuasionDisabled: false }),
    ).toBe(true);
  });

  // PERS-009: advanceStage boundary at exactly leadScore 0.40
  test('PERS-009: advanceStage — constraint_id with leadScore 0.40 stays (0.40 is NOT < 0.40)', () => {
    const result = advanceStage('constraint_id', null, null, { total: 0.4 });
    expect(result).toBe('constraint_id');
  });

  test('PERS-009: advanceStage — constraint_id with leadScore 0.3999999 stays', () => {
    const result = advanceStage('constraint_id', 'buying_signal', 'suggestion', { total: 0.3999999 });
    expect(result).toBe('constraint_id');
  });

  test('PERS-009: advanceStage — constraint_id with leadScore 0.40 + buying_signal+suggestion → recommendation', () => {
    const result = advanceStage('constraint_id', 'buying_signal', 'suggestion', { total: 0.4 });
    expect(result).toBe('recommendation');
  });
});

// ---------------------------------------------------------------------------
// 4. advanceStage — exhaustive stage × intent × action × score combinations
// ---------------------------------------------------------------------------

describe('advanceStage — Extended Property-Based', () => {
  test.prop([stageGen, intentGen, actionGen, leadScoreObjGen])(
    'invariance: output is always a valid QualificationStage',
    (currentStage, intent, action, leadScore) => {
      const result = advanceStage(currentStage, intent, action, leadScore);
      expect(ALL_STAGES).toContain(result);
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: disqualified is truly terminal',
    (intent, action, leadScore) => {
      expect(advanceStage('disqualified', intent, action, leadScore)).toBe('disqualified');
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: commitment_building is truly terminal',
    (intent, action, leadScore) => {
      expect(advanceStage('commitment_building', intent, action, leadScore)).toBe(
        'commitment_building',
      );
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: icebreaker always advances to preference_discovery',
    (intent, action, leadScore) => {
      expect(advanceStage('icebreaker', intent, action, leadScore)).toBe('preference_discovery');
    },
  );

  test.prop([actionGen, leadScoreObjGen])(
    'invariance: preference_discovery + buying_signal → constraint_id',
    (action, leadScore) => {
      expect(advanceStage('preference_discovery', 'buying_signal', action, leadScore)).toBe(
        'constraint_id',
      );
    },
  );

  test.prop([intentGen, leadScoreObjGen])(
    'invariance: preference_discovery + suggestion → constraint_id',
    (intent, leadScore) => {
      expect(advanceStage('preference_discovery', intent, 'suggestion', leadScore)).toBe(
        'constraint_id',
      );
    },
  );

  test.prop([
    fc.constantFrom(null, 'neutral_browse', 'inquiry', 'comparison', 'disqualifier'),
    fc.constantFrom(null, 'prob_preference', 'prob_category', 'topic_transition'),
  ])(
    'invariance: preference_discovery stays without buying_signal or suggestion',
    (intent, action) => {
      expect(advanceStage('preference_discovery', intent, action)).toBe('preference_discovery');
    },
  );

  test.prop([intentGen, actionGen])(
    'invariance: recommendation without objection/ disqualifier → commitment_building',
    (intent, action) => {
      fc.pre(action !== 'objection_handle' && intent !== 'disqualifier');
      expect(advanceStage('recommendation', intent, action)).toBe('commitment_building');
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: recommendation + objection_handle → objection_handling',
    (intent, _action, leadScore) => {
      expect(advanceStage('recommendation', intent, 'objection_handle', leadScore)).toBe(
        'objection_handling',
      );
    },
  );

  test.prop([intentGen, fc.constantFrom(null, 'suggestion', 'topic_transition', 'prob_preference', 'prob_category')])(
    'invariance: recommendation + disqualifier → objection_handling',
    (_intent, action) => {
      // Generator excludes objection_handle so there's no ambiguity
      expect(advanceStage('recommendation', 'disqualifier', action)).toBe(
        'objection_handling',
      );
    },
  );

  test.prop([intentGen, actionGen, leadScoreObjGen])(
    'invariance: objection_handling always → commitment_building',
    (intent, action, leadScore) => {
      expect(advanceStage('objection_handling', intent, action, leadScore)).toBe(
        'commitment_building',
      );
    },
  );

  test.prop([actionGen])(
    'PERS-015: unknown stage falls back to preference_discovery',
    (action) => {
      const unknown = 'unknown_stage' as QualificationStage;
      expect(advanceStage(unknown, null, action)).toBe('preference_discovery');
    },
  );

  test.prop([
    fc.constantFrom('invalid_stage', '', 'INVALID', '__proto__', 'undefined', 'null'),
    intentGen,
    actionGen,
  ])(
    'PERS-015: multiple unknown stages all fall back to preference_discovery',
    (unknownStage, intent, action) => {
      const result = advanceStage(unknownStage as QualificationStage, intent, action);
      expect(result).toBe('preference_discovery');
    },
  );
});

// ---------------------------------------------------------------------------
// 5. validateTransition — exhaustive 6×6 matrix + degenerative inputs
// ---------------------------------------------------------------------------

describe('validateTransition — Property-Based', () => {
  // Valid transitions from the VALID_TRANSITIONS map (stateMachine.ts lines 1-8)
  const VALID_PAIRS: Array<[string, string]> = [
    ['idle', 'probing'],
    ['idle', 'active'],
    ['idle', 'paused'],
    ['idle', 'dismissed'],
    ['idle', 'resolved'],
    ['probing', 'active'],
    ['probing', 'paused'],
    ['probing', 'dismissed'],
    ['probing', 'resolved'],
    ['active', 'paused'],
    ['active', 'dismissed'],
    ['active', 'resolved'],
    ['paused', 'active'],
    ['paused', 'dismissed'],
    ['paused', 'resolved'],
    ['dismissed', 'active'],
    ['dismissed', 'resolved'],
    ['resolved', 'active'],
  ];

  const INVALID_PAIRS: Array<[string, string]> = [];
  for (const from of ALL_SESSION_STATES) {
    for (const to of ALL_SESSION_STATES) {
      const pair: [string, string] = [from, to];
      if (!VALID_PAIRS.some(([f, t]) => f === from && t === to)) {
        INVALID_PAIRS.push(pair);
      }
    }
  }

  test('exhaustive 6×6: all valid transitions pass', () => {
    for (const [current, next] of VALID_PAIRS) {
      expect(() => validateTransition(current, next), `${current} → ${next}`).not.toThrow();
    }
  });

  test('exhaustive 6×6: all invalid transitions throw', () => {
    for (const [current, next] of INVALID_PAIRS) {
      expect(() => validateTransition(current, next), `${current} → ${next}`).toThrow(
        `Invalid state transition: ${current} → ${next}`,
      );
    }
  });

  test('exhaustive 6×6: exactly 18 valid and 18 invalid transitions', () => {
    expect(VALID_PAIRS.length).toBe(18);
    expect(INVALID_PAIRS.length).toBe(18);
  });

  test.prop([sessionStateGen, sessionStateGen])(
    'PBT: validation matches known 6×6 transition matrix',
    (from, to) => {
      const isValid = VALID_PAIRS.some(([f, t]) => f === from && t === to);
      if (isValid) {
        expect(() => validateTransition(from, to)).not.toThrow();
      } else {
        expect(() => validateTransition(from, to)).toThrow(
          `Invalid state transition: ${from} → ${to}`,
        );
      }
    },
  );

  // degenerative inputs — non-state strings
  test.prop([fc.string()])(
    'degenerative: random "from" always throws (no implicit coercion to valid states)',
    (from) => {
      const isValidState = ALL_SESSION_STATES.includes(from as any);
      if (!isValidState) {
        expect(() => validateTransition(from, 'active')).toThrow();
      }
    },
  );

  test.prop([fc.string()])(
    'degenerative: random "to" always throws (no implicit coercion)',
    (to) => {
      const isValidState = ALL_SESSION_STATES.includes(to as any);
      if (!isValidState) {
        expect(() => validateTransition('idle', to)).toThrow();
      }
    },
  );

  test('degenerative: null/undefined/empty/boolean/number inputs all throw', () => {
    const degenerateInputs = [null, undefined, '', true, false, 0, 123, '  '];
    for (const bad of degenerateInputs) {
      expect(() => validateTransition(bad as any, 'active')).toThrow();
      expect(() => validateTransition('idle', bad as any)).toThrow();
    }
  });
});

// ---------------------------------------------------------------------------
// 6. checkStageRegressionLoop — identical entries & buying_signal bypass
// ---------------------------------------------------------------------------

describe('checkStageRegressionLoop — Buying Signal Bypass', () => {
  test.prop([fc.array(stageGen, { minLength: 0, maxLength: 10 })])(
    'identical entries: when all entries are the same, count matches (up to 10)',
    (history) => {
      if (history.length === 0) {
        const r = checkStageRegressionLoop(history, 'icebreaker');
        expect(r.count).toBe(0);
        expect(r.blocked).toBe(false);
        return;
      }
      const stage = history[0];
      const result = checkStageRegressionLoop(history, stage);
      if (history.length < 2) {
        expect(result.count).toBe(0);
        expect(result.blocked).toBe(false);
      } else {
        const expectedCount = Math.min(history.slice(-10).filter((s) => s === stage).length, 10);
        expect(result.count).toBe(expectedCount);
        expect(result.blocked).toBe(expectedCount >= 4);
      }
    },
  );

  // checkStageRegressionLoop does NOT take an intent parameter.
  // buying_signal bypass must be in the caller.
  test('buying_signal bypass not in checkStageRegressionLoop (caller must handle it)', () => {
    const history = ['recommendation', 'recommendation', 'recommendation', 'recommendation'];
    const result = checkStageRegressionLoop(history, 'recommendation');
    expect(result.blocked).toBe(true);
    expect(result.count).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// 7. selectPersuasionTechniques — Technique-Specific (each of the 11 techniques)
// ---------------------------------------------------------------------------

describe('selectPersuasionTechniques — Technique-Specific', () => {
  const base: VisitorState = {
    persona: 'active',
    decisionStyle: 'rational',
    isPriceSensitive: false,
    isComparing: false,
    isUncertainQuality: false,
    needsToThink: false,
    isDisqualified: false,
    occupation: null,
  };

  it('selects authority when visitor is comparing', () => {
    const result = selectPersuasionTechniques({ ...base, isComparing: true });
    expect(result).toContain('authority');
  });

  it('selects scarcity when visitor is price sensitive', () => {
    const result = selectPersuasionTechniques({ ...base, isPriceSensitive: true });
    expect(result).toContain('scarcity');
  });

  it('selects social_proof when visitor is uncertain about quality', () => {
    const result = selectPersuasionTechniques({ ...base, isUncertainQuality: true });
    expect(result).toContain('social_proof');
  });

  it('selects framing when visitor is price sensitive', () => {
    const result = selectPersuasionTechniques({ ...base, isPriceSensitive: true });
    expect(result).toContain('framing');
  });

  it('selects argument_quality for rational decisionStyle with no flags', () => {
    const result = selectPersuasionTechniques({ ...base, decisionStyle: 'rational' });
    expect(result).toContain('argument_quality');
  });

  it('selects argument_quantity for intuitive decisionStyle with no flags', () => {
    const result = selectPersuasionTechniques({ ...base, decisionStyle: 'intuitive' });
    expect(result).toContain('argument_quantity');
  });

  it('selects fluency for intuitive decisionStyle with no flags', () => {
    const result = selectPersuasionTechniques({ ...base, decisionStyle: 'intuitive' });
    expect(result).toContain('fluency');
  });

  it('selects emotional_appeal for dependent decisionStyle with no flags', () => {
    const result = selectPersuasionTechniques({ ...base, decisionStyle: 'dependent' });
    expect(result).toContain('emotional_appeal');
  });

  it('produces reciprocity via validateTechniques when emotional_appeal has no reviews', () => {
    const raw = selectPersuasionTechniques({ ...base, decisionStyle: 'dependent' });
    const result = validateTechniques(raw);
    expect(result).toContain('reciprocity');
  });

  it('selects commitment_consistency when visitor needs to think', () => {
    const result = selectPersuasionTechniques({ ...base, needsToThink: true });
    expect(result).toContain('commitment_consistency');
  });

  it('selects foot_in_the_door when visitor needs to think', () => {
    const result = selectPersuasionTechniques({ ...base, needsToThink: true });
    expect(result).toContain('foot_in_the_door');
  });
});
