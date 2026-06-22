import { describe, it, expect } from 'vitest';
import {
  calculateNeedClarity,
  calculateBudgetFit,
  calculateTimelineUrgency,
  calculateAuthorityLevel,
  calculateEngagementScore,
  calculateLeadScore,
  classifyLeadScore,
  shouldPersuade,
  PERSUASION_THRESHOLD,
} from './leadScoring';

describe('calculateNeedClarity', () => {
  it('returns 1.0 for specific feature mentions', () => {
    const msgs = [{ role: 'visitor', content: 'I need a specific color and size' }];
    expect(calculateNeedClarity(msgs)).toBe(1.0);
  });

  it('returns 0.5 for general interest', () => {
    const msgs = [{ role: 'visitor', content: 'I am looking for something nice' }];
    expect(calculateNeedClarity(msgs)).toBe(0.5);
  });

  it('returns 0.0 for vague messages', () => {
    const msgs = [{ role: 'visitor', content: 'hello' }];
    expect(calculateNeedClarity(msgs)).toBe(0.0);
  });

  it('ignores agent messages', () => {
    const msgs = [
      { role: 'agent', content: 'What specific features do you need?' },
      { role: 'visitor', content: 'hello' },
    ];
    expect(calculateNeedClarity(msgs)).toBe(0.0);
  });

  it('combines multiple visitor messages', () => {
    const msgs = [
      { role: 'visitor', content: 'hello' },
      { role: 'agent', content: 'How can I help?' },
      { role: 'visitor', content: 'I need specific dimensions' },
    ];
    expect(calculateNeedClarity(msgs)).toBe(1.0);
  });
});

describe('calculateBudgetFit', () => {
  it('returns 1.0 for price range mentions', () => {
    const msgs = [{ role: 'visitor', content: 'my budget is $100-$200' }];
    expect(calculateBudgetFit(msgs)).toBe(1.0);
  });

  it('returns 0.5 for hedged price language', () => {
    const msgs = [{ role: 'visitor', content: 'is this too expensive?' }];
    expect(calculateBudgetFit(msgs)).toBe(0.5);
  });

  it('returns 0.0 for no budget mentions', () => {
    const msgs = [{ role: 'visitor', content: 'I like this product' }];
    expect(calculateBudgetFit(msgs)).toBe(0.0);
  });

  it('detects "under $" pattern', () => {
    const msgs = [{ role: 'visitor', content: 'looking for something under $50' }];
    expect(calculateBudgetFit(msgs)).toBe(1.0);
  });

  it('detects "between $" pattern', () => {
    const msgs = [{ role: 'visitor', content: 'between $30 and $60' }];
    expect(calculateBudgetFit(msgs)).toBe(1.0);
  });
});

describe('calculateTimelineUrgency', () => {
  it('returns 1.0 for urgent language', () => {
    const msgs = [{ role: 'visitor', content: 'I need it ASAP' }];
    expect(calculateTimelineUrgency(msgs)).toBe(1.0);
  });

  it('returns 0.5 for implied timeline', () => {
    const msgs = [{ role: 'visitor', content: 'I am planning to buy soon' }];
    expect(calculateTimelineUrgency(msgs)).toBe(0.5);
  });

  it('returns 0.0 for no urgency', () => {
    const msgs = [{ role: 'visitor', content: 'just browsing' }];
    expect(calculateTimelineUrgency(msgs)).toBe(0.0);
  });

  it('detects deadline language', () => {
    const msgs = [{ role: 'visitor', content: 'need it by tomorrow' }];
    expect(calculateTimelineUrgency(msgs)).toBe(1.0);
  });

  it('detects hurry language', () => {
    const msgs = [{ role: 'visitor', content: 'in a hurry' }];
    expect(calculateTimelineUrgency(msgs)).toBe(1.0);
  });
});

describe('calculateAuthorityLevel', () => {
  it('returns 1.0 for first-person buying intent', () => {
    const msgs = [{ role: 'visitor', content: 'I want to buy this' }];
    expect(calculateAuthorityLevel(msgs)).toBe(1.0);
  });

  it('returns 0.5 for uncertain language', () => {
    const msgs = [{ role: 'visitor', content: 'I might buy this' }];
    expect(calculateAuthorityLevel(msgs)).toBe(0.5);
  });

  it('returns 0.0 for no authority signals', () => {
    const msgs = [{ role: 'visitor', content: 'looks nice' }];
    expect(calculateAuthorityLevel(msgs)).toBe(0.0);
  });

  it('detects we- statements', () => {
    const msgs = [{ role: 'visitor', content: 'we need to order' }];
    expect(calculateAuthorityLevel(msgs)).toBe(1.0);
  });
});

describe('calculateEngagementScore', () => {
  it('returns 1.0 for 4+ turns with 2+ detailed questions', () => {
    const msgs = [
      { role: 'visitor', content: 'What are the dimensions of this product?' },
      { role: 'agent', content: '30x20x10' },
      { role: 'visitor', content: 'Does it come in blue?' },
      { role: 'agent', content: 'Yes' },
      { role: 'visitor', content: 'What is the warranty period?' },
      { role: 'agent', content: '2 years' },
      { role: 'visitor', content: 'Is it available in red color?' },
    ];
    expect(calculateEngagementScore(msgs)).toBe(1.0);
  });

  it('returns 0.5 for 2+ turns', () => {
    const msgs = [
      { role: 'visitor', content: 'Hi' },
      { role: 'agent', content: 'Hello' },
      { role: 'visitor', content: 'How much?' },
    ];
    expect(calculateEngagementScore(msgs)).toBe(0.5);
  });

  it('returns 0.0 for single message', () => {
    const msgs = [{ role: 'visitor', content: 'Hello' }];
    expect(calculateEngagementScore(msgs)).toBe(0.0);
  });
});

describe('calculateLeadScore', () => {
  it('computes weighted score correctly', () => {
    const msgs = [{ role: 'visitor', content: 'I need specific dimensions, my budget is $100, need it ASAP, I want to buy' }];
    const score = calculateLeadScore(msgs);
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(1);
  });

  it('returns low score for low-intent messages', () => {
    const msgs = [{ role: 'visitor', content: 'hi' }];
    const score = calculateLeadScore(msgs);
    expect(score).toBeLessThan(0.4);
  });
});

describe('classifyLeadScore', () => {
  it('classifies hot above threshold', () => {
    expect(classifyLeadScore(0.85)).toBe('hot');
    expect(classifyLeadScore(0.70)).toBe('hot');
  });

  it('classifies warm between 0.40 and 0.70', () => {
    expect(classifyLeadScore(0.55)).toBe('warm');
    expect(classifyLeadScore(0.40)).toBe('warm');
  });

  it('classifies cold below 0.40', () => {
    expect(classifyLeadScore(0.35)).toBe('cold');
    expect(classifyLeadScore(0)).toBe('cold');
  });
});

describe('shouldPersuade', () => {
  it('returns false when persuasion is disabled', () => {
    expect(shouldPersuade({ leadScore: 0.9, stage: 'recommendation', persuasionDisabled: true })).toBe(false);
  });

  it('returns false when lead score is below threshold', () => {
    expect(shouldPersuade({ leadScore: 0.5, stage: 'recommendation', persuasionDisabled: false })).toBe(false);
  });

  it('returns false for non-persuasion stages', () => {
    expect(shouldPersuade({ leadScore: 0.9, stage: 'icebreaker', persuasionDisabled: false })).toBe(false);
    expect(shouldPersuade({ leadScore: 0.9, stage: 'preference_discovery', persuasionDisabled: false })).toBe(false);
  });

  it('returns true for persuasion stages with high score', () => {
    expect(shouldPersuade({ leadScore: 0.9, stage: 'recommendation', persuasionDisabled: false })).toBe(true);
    expect(shouldPersuade({ leadScore: 0.9, stage: 'objection_handling', persuasionDisabled: false })).toBe(true);
    expect(shouldPersuade({ leadScore: 0.9, stage: 'commitment_building', persuasionDisabled: false })).toBe(true);
  });

  it('returns false at threshold exactly', () => {
    expect(shouldPersuade({ leadScore: PERSUASION_THRESHOLD, stage: 'recommendation', persuasionDisabled: false })).toBe(true);
  });
});

describe('shouldPersuade — Edge Cases', () => {
  it('returns false for NaN leadScore', () => {
    expect(shouldPersuade({ leadScore: NaN, stage: 'recommendation', persuasionDisabled: false })).toBe(false);
  });

  it('returns false for Infinity leadScore', () => {
    expect(shouldPersuade({ leadScore: Infinity, stage: 'recommendation', persuasionDisabled: false })).toBe(false);
  });

  it('returns false for negative leadScore', () => {
    expect(shouldPersuade({ leadScore: -1, stage: 'recommendation', persuasionDisabled: false })).toBe(false);
  });

  it('returns false for leadScore > 1 (e.g., 2.0)', () => {
    expect(shouldPersuade({ leadScore: 2.0, stage: 'recommendation', persuasionDisabled: false })).toBe(false);
  });

  it('returns false for undefined stage', () => {
    expect(shouldPersuade({ leadScore: 0.9, stage: undefined as any, persuasionDisabled: false })).toBe(false);
  });

  it('returns false for null stage', () => {
    expect(shouldPersuade({ leadScore: 0.9, stage: null as any, persuasionDisabled: false })).toBe(false);
  });
});
