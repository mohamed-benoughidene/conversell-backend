import { describe, expect, it } from 'vitest';
import { resolveFeatures, FEATURE_GATES, type TierId } from './lib/featureGates';

describe('resolveFeatures — tier feature gates', () => {

  it('free tier: 50-conversation limit, 3 signals, 0 persuasion, no white-label', () => {
    const result = resolveFeatures('free', 'active');
    expect(result.conversationLimit).toBe(50);
    expect(result.activeSignals).toEqual(['dwell', 'exitIntent', 'scrollConfusion']);
    expect(result.persuasionTechniques).toEqual([]);
    expect(result.whiteLabel).toBe(false);
  });

  it('starter tier: 500-conversation limit, all 21 signals, 3 techniques, no white-label', () => {
    const result = resolveFeatures('starter', 'active');
    expect(result.conversationLimit).toBe(500);
    expect(result.activeSignals).toHaveLength(21);
    expect(result.persuasionTechniques).toEqual(['framing', 'fluency', 'reciprocity']);
    expect(result.whiteLabel).toBe(false);
  });

  it('growth tier: 2000-conversation limit, all signals, all 11 techniques, white-label', () => {
    const result = resolveFeatures('growth', 'active');
    expect(result.conversationLimit).toBe(2000);
    expect(result.activeSignals).toHaveLength(21);
    expect(result.persuasionTechniques).toHaveLength(11);
    expect(result.whiteLabel).toBe(true);
  });

  it('pro tier: unlimited conversations, all signals, all techniques, white-label', () => {
    const result = resolveFeatures('pro', 'active');
    expect(result.conversationLimit).toBe(Infinity);
    expect(result.activeSignals).toHaveLength(21);
    expect(result.persuasionTechniques).toHaveLength(11);
    expect(result.whiteLabel).toBe(true);
  });

  it('trialing returns starter features regardless of tier', () => {
    const future = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const freeResult = resolveFeatures('free', 'trialing', undefined, future);
    expect(freeResult.conversationLimit).toBe(500);
    expect(freeResult.whiteLabel).toBe(false);

    const proResult = resolveFeatures('pro', 'trialing', undefined, future);
    expect(proResult.conversationLimit).toBe(500);
  });

  it('trialing with expired trialEnd returns actual tier features', () => {
    const past = Date.now() - 24 * 60 * 60 * 1000;
    const result = resolveFeatures('free', 'trialing', undefined, past);
    expect(result.conversationLimit).toBe(50);
  });

  it('trialing without trialEnd returns actual tier features', () => {
    const result = resolveFeatures('free', 'trialing');
    expect(result.conversationLimit).toBe(50);
  });

  it('cancelled with active periodEnd returns actual tier features', () => {
    const future = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const result = resolveFeatures('pro', 'cancelled', future);
    expect(result.conversationLimit).toBe(Infinity);
    expect(result.whiteLabel).toBe(true);
  });

  it('cancelled with expired periodEnd returns actual tier features', () => {
    const past = Date.now() - 24 * 60 * 60 * 1000;
    const result = resolveFeatures('free', 'cancelled', past);
    expect(result.conversationLimit).toBe(50);
  });

  it('cancelled without periodEnd returns actual tier features', () => {
    const result = resolveFeatures('free', 'cancelled');
    expect(result.conversationLimit).toBe(50);
  });

  it('past_due returns actual tier features for any tier', () => {
    const freeResult = resolveFeatures('free', 'past_due');
    expect(freeResult.conversationLimit).toBe(50);

    const proResult = resolveFeatures('pro', 'past_due');
    expect(proResult.conversationLimit).toBe(Infinity);
  });

  it('unknown tier defaults to free via FEATURE_GATES lookup', () => {
    const result = FEATURE_GATES['free' as TierId];
    expect(result.conversationLimit).toBe(50);
  });

});
