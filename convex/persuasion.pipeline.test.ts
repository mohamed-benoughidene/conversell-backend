import { describe, expect, it } from 'vitest';
import {
  selectPersuasionTechniques,
  validateTechniques,
  type TechniqueName,
} from './conversation/persuasion';
import { resolveFeatures, type FeatureSet } from './lib/featureGates';
import type { VisitorState } from './conversation/types';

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

const FUTURE_TIMESTAMP = 9_999_999_999_999;

describe('Persuasion Pipeline — Integration', () => {
  it('free tier returns no techniques regardless of visitor state', () => {
    const features = resolveFeatures('free', 'active');
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'rational',
      isPriceSensitive: true,
      isComparing: true,
      isUncertainQuality: true,
      needsToThink: true,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    expect(raw.length).toBeGreaterThan(0);

    const validated = validateTechniques(raw);
    const tierFiltered = validated.filter((t) =>
      features.persuasionTechniques.includes(t),
    );
    expect(tierFiltered.length).toBe(0);
  });

  it('starter tier only allows framing, fluency, reciprocity', () => {
    const features = resolveFeatures('starter', 'active');
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'rational',
      isPriceSensitive: true,
      isComparing: true,
      isUncertainQuality: false,
      needsToThink: false,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    const validated = validateTechniques(raw);
    const tierFiltered = validated.filter((t) =>
      features.persuasionTechniques.includes(t),
    );

    for (const technique of tierFiltered) {
      expect(['framing', 'fluency', 'reciprocity']).toContain(technique);
    }
  });

  it('starter tier + intuitive style → framing survives, authority filtered', () => {
    const features = resolveFeatures('starter', 'active');
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'intuitive',
      isPriceSensitive: false,
      isComparing: false,
      isUncertainQuality: false,
      needsToThink: false,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    // intuitive with no flags → secondary = [framing, argument_quantity, fluency]
    expect(raw).toContain('framing');
    expect(raw).toContain('argument_quantity');
    expect(raw).toContain('fluency');

    const validated = validateTechniques(raw);
    const tierFiltered = validated.filter((t) =>
      features.persuasionTechniques.includes(t),
    );

    expect(tierFiltered).toContain('framing');
    expect(tierFiltered).not.toContain('authority');
  });

  it('growth tier allows all 11 techniques', () => {
    const features = resolveFeatures('growth', 'active');
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'rational',
      isPriceSensitive: true,
      isComparing: true,
      isUncertainQuality: false,
      needsToThink: false,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    const validated = validateTechniques(raw);
    const tierFiltered = validated.filter((t) =>
      features.persuasionTechniques.includes(t),
    );

    // growth has all 11 techniques → no filter applied in practice
    expect(tierFiltered.length).toBe(validated.length);
    for (const t of validated) {
      expect(tierFiltered).toContain(t);
    }
  });

  it('pro tier allows all 11 techniques', () => {
    const features = resolveFeatures('pro', 'active');
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'rational',
      isPriceSensitive: true,
      isComparing: true,
      isUncertainQuality: false,
      needsToThink: false,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    const validated = validateTechniques(raw);
    const tierFiltered = validated.filter((t) =>
      features.persuasionTechniques.includes(t),
    );

    expect(tierFiltered.length).toBe(validated.length);
    for (const t of validated) {
      expect(tierFiltered).toContain(t);
    }
  });

  it('null features skips filtering (safe fallback)', () => {
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'rational',
      isPriceSensitive: true,
      isComparing: false,
      isUncertainQuality: false,
      needsToThink: false,
      isDisqualified: false,
      occupation: null,
    };

    const features = null as FeatureSet | null;
    const raw = selectPersuasionTechniques(state);
    const validated = validateTechniques(raw);

    // simulate production guard: `if (features) { filter }` — null = no filter
    let tierFiltered = validated;
    if (features) {
      tierFiltered = validated.filter((t) =>
        features.persuasionTechniques.includes(t),
      );
    }

    expect(tierFiltered).toEqual(validated);
  });

  it('free tier + isPriceSensitive → still empty', () => {
    const features = resolveFeatures('free', 'active');
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'rational',
      isPriceSensitive: true,
      isComparing: false,
      isUncertainQuality: false,
      needsToThink: false,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    // isPriceSensitive → [scarcity, framing]
    expect(raw.length).toBeGreaterThan(0);
    expect(raw).toContain('scarcity');
    expect(raw).toContain('framing');

    const validated = validateTechniques(raw);
    const tierFiltered = validated.filter((t) =>
      features.persuasionTechniques.includes(t),
    );

    expect(tierFiltered.length).toBe(0);
  });

  it('starter tier + needsToThink → commitment_consistency and foot_in_the_door filtered out', () => {
    const features = resolveFeatures('starter', 'active');
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'rational',
      isPriceSensitive: false,
      isComparing: false,
      isUncertainQuality: false,
      needsToThink: true,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    // needsToThink → [commitment_consistency, scarcity, foot_in_the_door]
    expect(raw).toEqual([
      'commitment_consistency',
      'scarcity',
      'foot_in_the_door',
    ]);

    const validated = validateTechniques(raw);
    // scarcity → framing (stock unknown), so validated = [commitment_consistency, framing, foot_in_the_door]
    expect(validated).toContain('framing');
    expect(validated).toContain('commitment_consistency');
    expect(validated).toContain('foot_in_the_door');

    const tierFiltered = validated.filter((t) =>
      features.persuasionTechniques.includes(t),
    );
    // starter allows [framing, fluency, reciprocity] → only framing survives
    expect(tierFiltered).not.toContain('commitment_consistency');
    expect(tierFiltered).not.toContain('foot_in_the_door');
    expect(tierFiltered).toContain('framing');
    expect(tierFiltered.length).toBe(1);
  });

  it('trialing free-tier user gets starter features (persuasionTechniques = [framing, fluency, reciprocity])', () => {
    const features = resolveFeatures('free', 'trialing', undefined, FUTURE_TIMESTAMP);
    // trial still active → resolves to starter gates
    expect(features.persuasionTechniques).toContain('framing');
    expect(features.persuasionTechniques).toContain('fluency');
    expect(features.persuasionTechniques).toContain('reciprocity');
  });

  it('cancelled growth-tier user with active periodEnd keeps growth features', () => {
    const features = resolveFeatures('growth', 'cancelled', FUTURE_TIMESTAMP);
    // cancelled but periodEnd in future → keeps current tier gates
    expect(features.persuasionTechniques).toEqual(ALL_TECHNIQUES);
  });

  it('scarcity with high stock (stock=50) → validateTechniques replaces with framing', () => {
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'rational',
      isPriceSensitive: true,
      isComparing: false,
      isUncertainQuality: false,
      needsToThink: false,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    // isPriceSensitive → [scarcity, framing]
    expect(raw).toContain('scarcity');

    const validated = validateTechniques(raw, 50);
    // stock=50 > 10 → scarcity swapped to framing
    expect(validated).not.toContain('scarcity');
    expect(validated).toContain('framing');
  });

  it('emotional_appeal with hasReviews=true → NOT swapped to reciprocity', () => {
    const state: VisitorState = {
      persona: 'active',
      decisionStyle: 'dependent',
      isPriceSensitive: false,
      isComparing: false,
      isUncertainQuality: false,
      needsToThink: false,
      isDisqualified: false,
      occupation: null,
    };

    const raw = selectPersuasionTechniques(state);
    // dependent with no flags → secondary = [social_proof, emotional_appeal]
    expect(raw).toContain('emotional_appeal');

    const validated = validateTechniques(raw, undefined, true);
    expect(validated).toContain('emotional_appeal');
    expect(validated).not.toContain('reciprocity');
  });

  it('validateTechniques dedup cap works at 3 with 11 technique input', () => {
    const result = validateTechniques(ALL_TECHNIQUES);
    expect(result.length).toBeLessThanOrEqual(3);
    expect(new Set(result).size).toBe(result.length);
  });
});
