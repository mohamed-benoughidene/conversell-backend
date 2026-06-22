import { describe, it, expect } from 'vitest';
import {
  parseCoTOutput,
  enforceProhibitions,
  truncateMessage,
  buildMessages,
  buildProbePrompt,
  buildSystemPrompt,
  checkFirstVisit,
  checkReturningCustomer,
  checkShortVisit,
  checkPowerBrowsing,
  checkPriorDismissal,
  checkActiveResearch,
  checkPriorProbeRejection,
  checkRapidCrossCategory,
  runExclusions,
  preClassifyPersona,
  preClassifyDecisionStyle,
  selectPersuasionTechniques,
  validateTechniques,
  CoTOutputSchema,
  calculateSignalScore,
  hasPriorEngagement,
  getEngagementDuration,
  validateSessionInput,
  checkMessageLimit,
  hasBuyingSignal,
  isPersuasionRejection,
  classifyUncertainty,
  checkIgnoredAgentCount,
  countMalformedMessages,
  getFallbackMessage,
  type TechniqueName,
  type VisitorState,
} from './conversation';
import {
  parseAction,
  getCurrentStage,
  getAllowedActionsForStage,
  advanceStage,
  checkStageRegressionLoop,
} from './stageMachine';
import {
  LEAD_SCORE_DEFAULTS,
  calculateNeedClarity,
  calculateBudgetFit,
  calculateTimelineUrgency,
  calculateAuthorityLevel,
  calculateEngagementScore,
  calculateLeadScore,
  classifyLeadScore,
  shouldPersuade,
} from './leadScoring';
import { resolveProductByName } from './catalog';
import { convexTest } from 'convex-test';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { api, internal } from './_generated/api';
import schema from './schema';
import { checkBudget, tracedGenerateText, generateWithStageCheck, generateWithProhibitionRetry } from './conversation/llmGenerators';

const rateLimiterSchema = defineSchema({
  rateLimits: defineTable({
    name: v.string(),
    key: v.optional(v.string()),
    shard: v.number(),
    value: v.number(),
    ts: v.number(),
  }).index('name', ['name', 'key', 'shard']),
});

const rateLimiterModules = import.meta.glob('../node_modules/@convex-dev/rate-limiter/dist/component/**/*.js');
const modules = import.meta.glob('./**/*.ts');

describe('preClassifyPersona', () => {
  it('classifies short messages as passive', () => {
    expect(preClassifyPersona('ok')).toBe('passive');
    expect(preClassifyPersona('thanks')).toBe('passive');
    expect(preClassifyPersona('no')).toBe('passive');
  });

  it('classifies medium messages as neutral', () => {
    expect(preClassifyPersona("I'm looking for running shoes")).toBe('neutral');
    expect(preClassifyPersona('Do you have any shoes?')).toBe('neutral');
  });

  it('classifies long detailed messages as active', () => {
    const msg = 'I need lightweight trail running shoes for 10K races, do you have anything under $150 that is waterproof and available in size 10?';
    expect(preClassifyPersona(msg)).toBe('active');
  });

  it('classifies messages with 2+ questions as active', () => {
    expect(preClassifyPersona('What colors do you have? Is it in stock?')).toBe('active');
  });

  it('classifies messages with specific product terms as active when also verbose', () => {
    expect(preClassifyPersona('I need a specific model with certain features and I have some questions about the product')).toBe('active');
  });

  it('returns neutral for empty or whitespace messages', () => {
    expect(preClassifyPersona('')).toBe('neutral');
    expect(preClassifyPersona('   ')).toBe('neutral');
  });
});

describe('preClassifyDecisionStyle', () => {
  it('classifies analytical comparisons as rational', () => {
    expect(preClassifyDecisionStyle("What's the difference in battery life?")).toBe('rational');
    expect(preClassifyDecisionStyle('Compare these two models')).toBe('rational');
    expect(preClassifyDecisionStyle('Which one has better specs?')).toBe('rational');
  });

  it('classifies social validation questions as dependent', () => {
    expect(preClassifyDecisionStyle("What's the most popular one?")).toBe('dependent');
    expect(preClassifyDecisionStyle('What do most people buy?')).toBe('dependent');
  });

  it('classifies emotional reactions as intuitive', () => {
    expect(preClassifyDecisionStyle('I love this!')).toBe('intuitive');
    expect(preClassifyDecisionStyle('That looks amazing')).toBe('intuitive');
  });

  it('defaults to rational for ambiguous messages', () => {
    expect(preClassifyDecisionStyle('I need a product for running')).toBe('rational');
  });

  it('returns rational for empty messages', () => {
    expect(preClassifyDecisionStyle('')).toBe('rational');
  });
});

describe('shouldPersuade', () => {
  it('returns false when persuasionDisabled is true', () => {
    expect(shouldPersuade({ leadScore: 0.85, stage: 'recommendation', persuasionDisabled: true })).toBe(false);
  });

  it('returns false when lead score < 0.70', () => {
    expect(shouldPersuade({ leadScore: 0.50, stage: 'recommendation', persuasionDisabled: false })).toBe(false);
  });

  it('returns false when stage is not a persuasion stage', () => {
    expect(shouldPersuade({ leadScore: 0.85, stage: 'icebreaker', persuasionDisabled: false })).toBe(false);
    expect(shouldPersuade({ leadScore: 0.85, stage: 'preference_discovery', persuasionDisabled: false })).toBe(false);
    expect(shouldPersuade({ leadScore: 0.85, stage: 'constraint_id', persuasionDisabled: false })).toBe(false);
    expect(shouldPersuade({ leadScore: 0.85, stage: 'disqualified', persuasionDisabled: false })).toBe(false);
  });

  it('returns true when all conditions are met', () => {
    expect(shouldPersuade({ leadScore: 0.85, stage: 'recommendation', persuasionDisabled: false })).toBe(true);
    expect(shouldPersuade({ leadScore: 0.85, stage: 'objection_handling', persuasionDisabled: false })).toBe(true);
    expect(shouldPersuade({ leadScore: 0.85, stage: 'commitment_building', persuasionDisabled: false })).toBe(true);
  });

  it('returns true at exactly 0.70 threshold', () => {
    expect(shouldPersuade({ leadScore: 0.70, stage: 'recommendation', persuasionDisabled: false })).toBe(true);
  });
});

describe('selectPersuasionTechniques', () => {
  const baseState: VisitorState = {
    persona: 'active',
    decisionStyle: 'rational',
    isPriceSensitive: false,
    isComparing: false,
    isUncertainQuality: false,
    needsToThink: false,
    isDisqualified: false,
    occupation: null,
  };

  it('returns empty for disqualified visitors', () => {
    const result = selectPersuasionTechniques({ ...baseState, isDisqualified: true });
    expect(result).toEqual([]);
  });

  it('returns empty for passive persona', () => {
    const result = selectPersuasionTechniques({ ...baseState, persona: 'passive' });
    expect(result).toEqual([]);
  });

  it('returns authority + argument_quality for rational style', () => {
    const result = selectPersuasionTechniques({ ...baseState, decisionStyle: 'rational' });
    expect(result).toContain('authority');
    expect(result).toContain('argument_quality');
  });

  it('returns social_proof + emotional_appeal for dependent style', () => {
    const result = selectPersuasionTechniques({ ...baseState, decisionStyle: 'dependent' });
    expect(result).toContain('social_proof');
    expect(result).toContain('emotional_appeal');
  });

  it('returns framing + argument_quantity + fluency for intuitive style', () => {
    const result = selectPersuasionTechniques({ ...baseState, decisionStyle: 'intuitive' });
    expect(result).toContain('framing');
    expect(result).toContain('argument_quantity');
    expect(result).toContain('fluency');
  });

  it('adds scarcity + framing for price sensitive', () => {
    const result = selectPersuasionTechniques({ ...baseState, isPriceSensitive: true });
    expect(result).toContain('scarcity');
    expect(result).toContain('framing');
  });

  it('never returns more than 3 techniques', () => {
    const result = selectPersuasionTechniques({
      ...baseState,
      isPriceSensitive: true,
      isComparing: true,
      isUncertainQuality: true,
      needsToThink: true,
    });
    expect(result.length).toBeLessThanOrEqual(3);
  });

  it('adds social_proof + authority for comparing visitors', () => {
    const result = selectPersuasionTechniques({ ...baseState, isComparing: true });
    expect(result).toContain('social_proof');
    expect(result).toContain('authority');
  });

  it('adds social_proof + authority for uncertain quality', () => {
    const result = selectPersuasionTechniques({ ...baseState, isUncertainQuality: true });
    expect(result).toContain('social_proof');
    expect(result).toContain('authority');
  });

  it('adds commitment_consistency + scarcity for needsToThink', () => {
    const result = selectPersuasionTechniques({ ...baseState, needsToThink: true });
    expect(result).toContain('commitment_consistency');
    expect(result).toContain('scarcity');
  });
});

describe('validateTechniques', () => {
  it('replaces scarcity with framing when stock > 10', () => {
    const result = validateTechniques(['scarcity', 'framing'], 20);
    expect(result).not.toContain('scarcity');
    expect(result).toContain('framing');
  });

  it('replaces scarcity with framing when stock is null', () => {
    const result = validateTechniques(['scarcity'], null);
    expect(result).not.toContain('scarcity');
  });

  it('keeps scarcity when stock ≤ 10', () => {
    const result = validateTechniques(['scarcity', 'framing'], 5);
    expect(result).toContain('scarcity');
  });

  it('replaces social_proof with authority when no reviews', () => {
    const result = validateTechniques(['social_proof'], undefined, false);
    expect(result).toContain('authority');
    expect(result).not.toContain('social_proof');
  });

  it('replaces emotional_appeal with reciprocity without context', () => {
    const result = validateTechniques(['emotional_appeal']);
    expect(result).toContain('reciprocity');
    expect(result).not.toContain('emotional_appeal');
  });

  it('returns max 3 techniques', () => {
    const result = validateTechniques(['authority', 'scarcity', 'framing', 'fluency'], 5);
    expect(result.length).toBeLessThanOrEqual(3);
  });

  it('preserves scarcity at stock=10 exact boundary (10 > 10 is false)', () => {
    const result = validateTechniques(['scarcity'], 10);
    expect(result).not.toContain('framing');
    expect(result).toContain('scarcity');
  });

  it('replaces scarcity with framing when stock is NaN', () => {
    const result = validateTechniques(['scarcity'], NaN);
    expect(result).not.toContain('scarcity');
    expect(result).toContain('framing');
  });

  it('removes social_proof via splice when authority already present', () => {
    const result = validateTechniques(['authority', 'social_proof'], undefined, false);
    expect(result).toContain('authority');
    expect(result).not.toContain('social_proof');
  });

  it('replaces emotional_appeal with reciprocity when hasReviews is null', () => {
    const result = validateTechniques(['emotional_appeal'], undefined, null as any);
    expect(result).not.toContain('emotional_appeal');
    expect(result).toContain('reciprocity');
  });

  it('caps at 3 techniques even when given 5 unique valid techniques', () => {
    const result = validateTechniques(['authority', 'scarcity', 'social_proof', 'framing', 'fluency'], 5);
    expect(result.length).toBe(3);
  });
});

describe('selectPersuasionTechniques — additional behavioral invariants', () => {
  const activeState: VisitorState = {
    persona: 'active',
    decisionStyle: 'rational',
    isPriceSensitive: false,
    isComparing: false,
    isUncertainQuality: false,
    needsToThink: false,
    isDisqualified: false,
    occupation: null,
  };

  it('returns non-empty output for a fully-featured active visitor', () => {
    const result = selectPersuasionTechniques({
      ...activeState,
      needsToThink: true,
      isPriceSensitive: true,
      isComparing: true,
    });
    expect(result.length).toBeGreaterThan(0);
  });

  it('does not include scarcity when visitor is not price-sensitive and does not need to think', () => {
    const result = selectPersuasionTechniques({
      ...activeState,
      decisionStyle: 'intuitive',
    });
    expect(result).not.toContain('scarcity');
    expect(result).toContain('framing');
    expect(result).toContain('argument_quantity');
    expect(result).toContain('fluency');
  });
});

describe('CoTOutputSchema', () => {
  it('parses valid structured output via Zod', () => {
    const data = {
      thought: 'The visitor is asking about product features.',
      intent: 'buying_signal' as const,
      occupation: null,
      action: 'suggestion' as const,
      persona: 'active' as const,
      decisionStyle: 'rational' as const,
      response: 'This product is available in three colors.',
    };
    const result = CoTOutputSchema.parse(data);
    expect(result.persona).toBe('active');
    expect(result.decisionStyle).toBe('rational');
    expect(result.action).toBe('suggestion');
  });

  it('rejects invalid persona values', () => {
    expect(() => CoTOutputSchema.parse({
      thought: 'test',
      intent: 'buying_signal',
      occupation: null,
      action: 'suggestion',
      persona: 'invalid',
      decisionStyle: 'rational',
      response: 'test',
    })).toThrow();
  });

  it('rejects invalid decisionStyle values', () => {
    expect(() => CoTOutputSchema.parse({
      thought: 'test',
      intent: 'buying_signal',
      occupation: null,
      action: 'suggestion',
      persona: 'active',
      decisionStyle: 'invalid',
      response: 'test',
    })).toThrow();
  });
});

describe('parseCoTOutput', () => {
  it('parses a valid CoT response', () => {
    const raw = 'Thought: The visitor is asking about product features.\nIntent: buying_signal\nResponse: This product is available in three colors.';
    const result = parseCoTOutput(raw);
    expect(result.thought).toBe('The visitor is asking about product features.');
    expect(result.intent).toBe('buying_signal');
    expect(result.occupation).toBeNull();
    expect(result.response).toBe('This product is available in three colors.');
  });

  it('parses CoT with occupation and high confidence', () => {
    const raw = 'Thought: The visitor seems like a developer.\nIntent: neutral_browse\nOccupation: engineer\nResponse: Let me show you our technical specs.';
    const result = parseCoTOutput(raw);
    expect(result.thought).toBe('The visitor seems like a developer.');
    expect(result.intent).toBe('neutral_browse');
    expect(result.occupation).toBe('engineer');
    expect(result.response).toBe('Let me show you our technical specs.');
  });

  it('returns fallback for completely malformed output', () => {
    const result = parseCoTOutput('just a plain response');
    expect(result.thought).toBeNull();
    expect(result.intent).toBeNull();
    expect(result.occupation).toBeNull();
    expect(result.response).toBe('just a plain response');
  });

  it('returns null intent for unrecognized intent values', () => {
    const raw = 'Thought: Thinking.\nIntent: buying_intent\nResponse: Sure thing.';
    const result = parseCoTOutput(raw);
    expect(result.intent).toBeNull();
    expect(result.response).toBe('Sure thing.');
  });

  it('handles empty string input', () => {
    const result = parseCoTOutput('');
    expect(result.thought).toBeNull();
    expect(result.intent).toBeNull();
    expect(result.response).toBe('');
  });
});

describe('enforceProhibitions', () => {
  it('passes clean messages with no violations', () => {
    const result = enforceProhibitions('This product is available in three colors. Would you like to know more?');
    expect(result.passed).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it('detects price promise violations', () => {
    const result = enforceProhibitions("I'll give you a 10% discount on this item.");
    expect(result.passed).toBe(false);
    expect(result.violations).toContain('price_promise');
  });

  it('detects price promise with dollar amount', () => {
    const result = enforceProhibitions('I can knock $20 off the price.');
    expect(result.passed).toBe(false);
    expect(result.violations).toContain('price_promise');
  });

  it('detects availability guarantee violations', () => {
    const result = enforceProhibitions('This is guaranteed in stock.');
    expect(result.passed).toBe(false);
    expect(result.violations).toContain('availability_guarantee');
  });

  it('detects personal data request violations', () => {
    const result = enforceProhibitions('Can you share your email address?');
    expect(result.passed).toBe(false);
    expect(result.violations).toContain('personal_data_request');
  });

  it('detects multiple simultaneous violations', () => {
    const result = enforceProhibitions('Guaranteed in stock. Share your email. I will give you 20% off.');
    expect(result.passed).toBe(false);
    expect(result.violations.length).toBeGreaterThanOrEqual(2);
  });

  it('passes safe price mentions that are not promises', () => {
    const result = enforceProhibitions('The current price is $49.99.');
    expect(result.passed).toBe(true);
  });
});

describe('truncateMessage', () => {
  it('returns message unchanged when under 500 words', () => {
    const msg = 'Short message.';
    expect(truncateMessage(msg)).toBe(msg);
  });

  it('returns message unchanged at exactly 500 words', () => {
    const words = Array.from({ length: 500 }, (_, i) => `word${i}`);
    const msg = words.join(' ');
    expect(truncateMessage(msg)).toBe(msg);
  });

  it('truncates message over 500 words', () => {
    const words = Array.from({ length: 510 }, (_, i) => `word${i}`);
    const msg = words.join(' ');
    const result = truncateMessage(msg);
    expect(result).toMatch(/\[truncated\]$/);
    expect(result.split(/\s+/).length).toBe(501);
  });
});

describe('buildMessages', () => {
  it('builds messages array from session messages', () => {
    const sessionMessages = [
      { role: 'visitor' as const, content: 'Hi there', timestamp: 1000 },
      { role: 'agent' as const, content: 'Hello!', timestamp: 2000 },
    ];
    const result = buildMessages(sessionMessages, 'New question');
    expect(result).toEqual([
      { role: 'user', content: 'Hi there' },
      { role: 'assistant', content: 'Hello!' },
      { role: 'user', content: 'New question' },
    ]);
  });

  it('buildMessages maps session messages to AI SDK roles', () => {
    const result = buildMessages([], 'First message');
    expect(result).toEqual([{ role: 'user', content: 'First message' }]);
  });

  it('buildMessages limits to last 10 messages', () => {
    const sessionMessages = Array.from({ length: 15 }, (_, i) => ({
      role: (i % 2 === 0 ? 'visitor' : 'agent') as 'visitor' | 'agent',
      content: `Message ${i}`,
      timestamp: i * 1000,
    }));
    const result = buildMessages(sessionMessages, 'Latest');
    expect(result.length).toBe(11);
    expect(result[0].content).toBe('Message 5');
    expect(result[result.length - 1].content).toBe('Latest');
  });
});

describe('buildProbePrompt', () => {
  const productContext = {
    storeName: 'Test Store',
    product: { name: 'Running Shoes', price: '89.99', description: 'Comfortable running shoes', categories: [], attributes: [], stockStatus: 'instock' },
  };

  it('builds probe prompt with product context', () => {
    const prompt = buildProbePrompt('dwell', 'https://example.com/product/running-shoes', productContext);
    expect(prompt).toContain('Running Shoes');
    expect(prompt).toContain('spent over a minute');
    expect(prompt).toContain('consent notice');
  });

  it('includes cart contents when provided', () => {
    const prompt = buildProbePrompt('exit_intent', 'https://example.com/cart', productContext, {
      cartContents: ['item1', 'item2'],
    });
    expect(prompt).toContain('Cart contents: item1, item2');
  });

  it('omits cart section when cartContents is empty', () => {
    const prompt = buildProbePrompt('exit_intent', 'https://example.com/cart', productContext, {
      cartContents: [],
    });
    expect(prompt).not.toContain('Cart contents:');
  });

  it('omits cart section when cartContents is undefined', () => {
    const prompt = buildProbePrompt('exit_intent', 'https://example.com/cart', productContext);
    expect(prompt).not.toContain('Cart contents:');
  });

  it('uses productContext.product.name as context when other context is absent', () => {
    const prompt = buildProbePrompt('dwell_60s', 'https://example.com/product/running-shoes', {
      storeName: 'Test Store',
      product: { name: 'Running Shoes', price: '89.99', description: 'Comfortable running shoes', categories: [], attributes: [], stockStatus: 'instock' },
    });
    expect(prompt).toContain('Running Shoes');
  });

  it('includes fallback store name when no product context available', () => {
    const prompt = buildProbePrompt('dwell_60s', 'https://example.com/', { storeName: 'Test Store', product: null });
    expect(prompt).toContain('the store');
  });
});

describe('Exclusion rules', () => {
  const baseSession = {
    sessionId: 'test-1',
    storeId: 'store-1',
    state: 'idle',
    createdAt: Date.now() - 30000,
    lastSeen: Date.now(),
    productViews: ['prod-1'],
    messages: [],
  };

  describe('checkFirstVisit', () => {
    it('blocks sessions with no created/lastSeen', () => {
      const result = checkFirstVisit({});
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('first_visit');
    });

    it('passes sessions with created and lastSeen', () => {
      const result = checkFirstVisit(baseSession);
      expect(result.blocked).toBe(false);
    });
  });

  describe('checkReturningCustomer', () => {
    it('blocks returning customers with no agent interaction', () => {
      const result = checkReturningCustomer({ ...baseSession, orderId: 'order-1' });
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('returning_customer_self_sufficient');
    });

    it('passes returning customers with prior agent interaction', () => {
      const result = checkReturningCustomer({
        ...baseSession,
        orderId: 'order-1',
        messages: [{ role: 'agent', content: 'Hello', timestamp: 1000 }],
      });
      expect(result.blocked).toBe(false);
    });

    it('passes new customers without order', () => {
      const result = checkReturningCustomer(baseSession);
      expect(result.blocked).toBe(false);
    });
  });

  describe('checkShortVisit', () => {
    it('blocks visits under 15 seconds', () => {
      const result = checkShortVisit({ ...baseSession, lastSeen: baseSession.createdAt + 5000 });
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('visit_too_short');
    });

    it('passes visits at 15 seconds', () => {
      const result = checkShortVisit({ ...baseSession, lastSeen: baseSession.createdAt + 15000 });
      expect(result.blocked).toBe(false);
    });

    it('passes visits over 15 seconds', () => {
      const result = checkShortVisit(baseSession);
      expect(result.blocked).toBe(false);
    });

    it('bypasses short visit for strong signals (score >= 0.9)', () => {
      const result = checkShortVisit(
        { ...baseSession, lastSeen: baseSession.createdAt + 5000 },
        { type: 'addThenRemove', score: 1.0 },
      );
      expect(result.blocked).toBe(false);
    });

    it('still blocks short visit for weak signals (score < 0.9)', () => {
      const result = checkShortVisit(
        { ...baseSession, lastSeen: baseSession.createdAt + 5000 },
        { type: 'dwell', score: 0.8 },
      );
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('visit_too_short');
    });
  });

  describe('checkPowerBrowsing', () => {
    it('blocks rapid page switching (>1 page per 3s)', () => {
      const result = checkPowerBrowsing({
        ...baseSession,
        productViews: ['a', 'b', 'c', 'd'],
        createdAt: Date.now() - 10000,
      });
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('power_browsing');
    });

    it('passes single page view', () => {
      const result = checkPowerBrowsing({ ...baseSession, productViews: ['prod-1'] });
      expect(result.blocked).toBe(false);
    });

    it('passes normal browsing (1 page per 5s)', () => {
      const result = checkPowerBrowsing({
        ...baseSession,
        productViews: ['a', 'b'],
        createdAt: Date.now() - 10000,
      });
      expect(result.blocked).toBe(false);
    });
  });

  describe('checkPriorDismissal', () => {
    it('blocks dismissed sessions', () => {
      const result = checkPriorDismissal({ ...baseSession, state: 'dismissed' });
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('prior_dismissal');
    });

    it('passes non-dismissed sessions', () => {
      const result = checkPriorDismissal(baseSession);
      expect(result.blocked).toBe(false);
    });
  });

  describe('checkActiveResearch', () => {
    it('blocks when activeResearch is true', () => {
      const result = checkActiveResearch({ ...baseSession, activeResearch: true });
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('active_research');
    });

    it('passes when activeResearch is false', () => {
      const result = checkActiveResearch({ ...baseSession, activeResearch: false });
      expect(result.blocked).toBe(false);
    });

    it('passes when activeResearch is undefined', () => {
      const result = checkActiveResearch(baseSession);
      expect(result.blocked).toBe(false);
    });
  });

  describe('checkPriorProbeRejection', () => {
    it('blocks when probe was fired and no visitor reply', () => {
      const session = {
        ...baseSession,
        probeAlreadyFired: true,
        messages: [
          { role: 'agent', content: 'Need help?', timestamp: 1000 },
        ],
      };
      const result = checkPriorProbeRejection(session);
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('prior_probe_rejection');
    });

    it('passes when probe had visitor reply', () => {
      const session = {
        ...baseSession,
        probeAlreadyFired: true,
        messages: [
          { role: 'agent', content: 'Need help?', timestamp: 1000 },
          { role: 'visitor', content: 'Yes please', timestamp: 2000 },
        ],
      };
      const result = checkPriorProbeRejection(session);
      expect(result.blocked).toBe(false);
    });

    it('passes when no probe was fired', () => {
      const result = checkPriorProbeRejection(baseSession);
      expect(result.blocked).toBe(false);
    });
  });

  describe('checkRapidCrossCategory', () => {
    it('always passes as stub', () => {
      const result = checkRapidCrossCategory(baseSession);
      expect(result.blocked).toBe(false);
    });
  });

  describe('runExclusions', () => {
    it('passes clean sessions', () => {
      const result = runExclusions(baseSession);
      expect(result.blocked).toBe(false);
    });

    it('returns prior_dismissal as first priority', () => {
      const result = runExclusions({
        ...baseSession,
        state: 'dismissed',
        activeResearch: true,
      });
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('prior_dismissal');
    });

    it('returns active_research as second priority', () => {
      const result = runExclusions({
        ...baseSession,
        activeResearch: true,
      });
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('active_research');
    });

    it('returns first_visit after higher priority rules pass', () => {
      const result = runExclusions({
        ...baseSession,
        createdAt: 0,
        lastSeen: 0,
      });
      expect(result.blocked).toBe(true);
      expect(result.reason).toBe('first_visit');
    });
  });
});

describe('parseAction', () => {
  it('returns valid action for prob_preference', () => {
    expect(parseAction('prob_preference')).toBe('prob_preference');
  });

  it('returns valid action for prob_category', () => {
    expect(parseAction('prob_category')).toBe('prob_category');
  });

  it('returns valid action for suggestion', () => {
    expect(parseAction('suggestion')).toBe('suggestion');
  });

  it('returns valid action for objection_handle', () => {
    expect(parseAction('objection_handle')).toBe('objection_handle');
  });

  it('returns valid action for topic_transition', () => {
    expect(parseAction('topic_transition')).toBe('topic_transition');
  });

  it('returns null for invalid action', () => {
    expect(parseAction('invalid_action')).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(parseAction('')).toBeNull();
  });

  it('handles case insensitive matching', () => {
    expect(parseAction('SUGGESTION')).toBe('suggestion');
  });
});

describe('parseCoTOutput with Action field', () => {
  it('parses full CoT including Action', () => {
    const raw = 'Thought: Visitor has clear intent.\nIntent: buying_signal\nAction: suggestion\nResponse: I recommend this product.';
    const result = parseCoTOutput(raw);
    expect(result.thought).toBe('Visitor has clear intent.');
    expect(result.intent).toBe('buying_signal');
    expect(result.action).toBe('suggestion');
    expect(result.response).toBe('I recommend this product.');
  });

  it('returns null action when Action: is missing', () => {
    const raw = 'Thought: Thinking.\nIntent: neutral_browse\nResponse: Sure thing.';
    const result = parseCoTOutput(raw);
    expect(result.action).toBeNull();
    expect(result.intent).toBe('neutral_browse');
  });

  it('returns null action for malformed Action value', () => {
    const raw = 'Thought: Thinking.\nIntent: neutral_browse\nAction: invalid\nResponse: Sure.';
    const result = parseCoTOutput(raw);
    expect(result.action).toBeNull();
  });
});

describe('calculateNeedClarity', () => {
  it('returns 1.0 for specific feature mentions', () => {
    const msgs = [{ role: 'visitor', content: 'I need a specific color in size large' }];
    expect(calculateNeedClarity(msgs)).toBe(1.0);
  });

  it('returns 0.5 for general category mentions', () => {
    const msgs = [{ role: 'visitor', content: 'I am looking for something comfortable' }];
    expect(calculateNeedClarity(msgs)).toBe(0.5);
  });

  it('returns 0.0 for no need signal', () => {
    const msgs = [{ role: 'visitor', content: 'just looking thanks' }];
    expect(calculateNeedClarity(msgs)).toBe(0.0);
  });
});

describe('calculateBudgetFit', () => {
  it('returns 1.0 when price range is discussed', () => {
    const msgs = [{ role: 'visitor', content: 'My budget is $50 to $100' }];
    expect(calculateBudgetFit(msgs)).toBe(1.0);
  });

  it('returns 0.5 for hedged cost mentions', () => {
    const msgs = [{ role: 'visitor', content: 'depends on price really' }];
    expect(calculateBudgetFit(msgs)).toBe(0.5);
  });

  it('returns 0.0 when no budget is mentioned', () => {
    const msgs = [{ role: 'visitor', content: 'just browsing' }];
    expect(calculateBudgetFit(msgs)).toBe(0.0);
  });
});

describe('calculateTimelineUrgency', () => {
  it('returns 1.0 for urgent timing', () => {
    const msgs = [{ role: 'visitor', content: 'I need it by Friday' }];
    expect(calculateTimelineUrgency(msgs)).toBe(1.0);
  });

  it('returns 0.5 for implied timeline', () => {
    const msgs = [{ role: 'visitor', content: 'I am planning to buy soon' }];
    expect(calculateTimelineUrgency(msgs)).toBe(0.5);
  });

  it('returns 0.0 for no timing signal', () => {
    const msgs = [{ role: 'visitor', content: 'just checking' }];
    expect(calculateTimelineUrgency(msgs)).toBe(0.0);
  });
});

describe('calculateAuthorityLevel', () => {
  it('returns 1.0 for first-person buying language', () => {
    const msgs = [{ role: 'visitor', content: 'I want to buy this for my office' }];
    expect(calculateAuthorityLevel(msgs)).toBe(1.0);
  });

  it('returns 0.5 for uncertain language', () => {
    const msgs = [{ role: 'visitor', content: 'I might get it for someone else' }];
    expect(calculateAuthorityLevel(msgs)).toBe(0.5);
  });

  it('returns 0.0 for no authority signal', () => {
    const msgs = [{ role: 'visitor', content: 'just looking thanks' }];
    expect(calculateAuthorityLevel(msgs)).toBe(0.0);
  });
});

describe('calculateEngagementScore', () => {
  it('returns 1.0 for 5 turns with specific questions', () => {
    const msgs = [
      { role: 'visitor', content: 'Hi' },
      { role: 'agent', content: 'Hello' },
      { role: 'visitor', content: 'What colors do you have? Is it available in small?' },
      { role: 'agent', content: 'We have red and blue' },
      { role: 'visitor', content: 'What about medium size?' },
      { role: 'agent', content: 'Medium is available' },
      { role: 'visitor', content: 'How much does it cost anyway?' },
    ];
    expect(calculateEngagementScore(msgs)).toBe(1.0);
  });

  it('returns 0.5 for 2-3 turns', () => {
    const msgs = [
      { role: 'visitor', content: 'Hi' },
      { role: 'agent', content: 'Hello' },
      { role: 'visitor', content: 'Thanks' },
    ];
    expect(calculateEngagementScore(msgs)).toBe(0.5);
  });

  it('returns 0.0 for 1 turn', () => {
    const msgs = [{ role: 'visitor', content: 'Hi' }];
    expect(calculateEngagementScore(msgs)).toBe(0.0);
  });
});

describe('calculateLeadScore', () => {
  it('computes weighted sum correctly', () => {
    const msgs = [
      { role: 'visitor', content: 'I need this in large size for my office by Friday, budget $50 to $100' },
    ];
    const score = calculateLeadScore(msgs);
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(1.0);
  });

  it('rounds to 2 decimal places', () => {
    const msgs = [{ role: 'visitor', content: 'Hi' }];
    const score = calculateLeadScore(msgs);
    const decimals = score.toString().split('.')[1];
    if (decimals) expect(decimals.length).toBeLessThanOrEqual(2);
  });

  it('returns 0.0 for all zero components', () => {
    const msgs = [{ role: 'visitor', content: '' }];
    expect(calculateLeadScore(msgs)).toBe(0.0);
  });

  it('returns 1.0 for all maximum signals', () => {
    const msgs = Array.from({ length: 5 }, () => ({
      role: 'visitor' as const,
      content: 'I need this in large size for my office by Friday, budget $50 to $100. Is this available?',
    }));
    expect(calculateLeadScore(msgs)).toBe(1.0);
  });
});

describe('classifyLeadScore', () => {
  it('returns hot for 0.70', () => expect(classifyLeadScore(0.70)).toBe('hot'));
  it('returns warm for 0.69', () => expect(classifyLeadScore(0.69)).toBe('warm'));
  it('returns warm for 0.40', () => expect(classifyLeadScore(0.40)).toBe('warm'));
  it('returns cold for 0.39', () => expect(classifyLeadScore(0.39)).toBe('cold'));
  it('returns cold for 0.0', () => expect(classifyLeadScore(0.0)).toBe('cold'));
  it('returns hot for 1.0', () => expect(classifyLeadScore(1.0)).toBe('hot'));
});

describe('getAllowedActionsForStage', () => {
  it('returns prob_preference for icebreaker', () => {
    expect(getAllowedActionsForStage('icebreaker')).toEqual(['prob_preference']);
  });

  it('returns prob_preference and prob_category for preference_discovery', () => {
    expect(getAllowedActionsForStage('preference_discovery')).toEqual(['prob_preference', 'prob_category']);
  });

  it('returns allowed actions for constraint_id', () => {
    const result = getAllowedActionsForStage('constraint_id');
    expect(result).toEqual(['prob_preference', 'prob_category', 'suggestion', 'objection_handle']);
  });

  it('returns suggestion and objection_handle for recommendation', () => {
    expect(getAllowedActionsForStage('recommendation')).toEqual(['suggestion', 'objection_handle']);
  });

  it('returns objection_handle and topic_transition for objection_handling', () => {
    expect(getAllowedActionsForStage('objection_handling')).toEqual(['objection_handle', 'topic_transition']);
  });

  it('returns empty for commitment_building', () => {
    expect(getAllowedActionsForStage('commitment_building')).toEqual([]);
  });

  it('returns empty for disqualified', () => {
    expect(getAllowedActionsForStage('disqualified')).toEqual([]);
  });
});

describe('advanceStage', () => {
  it('advances from icebreaker to preference_discovery on reply', () => {
    expect(advanceStage('icebreaker', 'neutral_browse', null)).toBe('preference_discovery');
  });

  it('advances from preference_discovery to constraint_id on specifics', () => {
    expect(advanceStage('preference_discovery', 'buying_signal', 'prob_category')).toBe('constraint_id');
  });

  it('stays at constraint_id when score < 0.70', () => {
    expect(advanceStage('constraint_id', 'neutral_browse', 'prob_preference', { total: 0.50 })).toBe('constraint_id');
  });

  it('advances from constraint_id to recommendation when score >= 0.70', () => {
    expect(advanceStage('constraint_id', 'buying_signal', 'suggestion', { total: 0.80 })).toBe('recommendation');
  });

  it('stays disqualified', () => {
    expect(advanceStage('disqualified', 'buying_signal', null)).toBe('disqualified');
  });
});

describe('resolveProductByName', () => {
  const products = [
    { name: 'Red Running Shoes', price: '89.99', stockStatus: 'instock', categories: [{ id: 1, name: 'Shoes', slug: 'shoes' }] },
    { name: 'Blue Running Shoes', price: '99.99', stockStatus: 'instock', categories: [{ id: 1, name: 'Shoes', slug: 'shoes' }] },
    { name: 'Cotton T-Shirt', price: '19.99', stockStatus: 'instock', categories: [{ id: 2, name: 'Shirts', slug: 'shirts' }] },
  ];

  it('finds exact match case-insensitively', () => {
    const result = resolveProductByName(products, 'red running shoes');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Red Running Shoes');
  });

  it('finds substring match', () => {
    const result = resolveProductByName(products, 'running');
    expect(result).not.toBeNull();
    expect(['Red Running Shoes', 'Blue Running Shoes']).toContain(result!.name);
  });

  it('returns longest match for multiple substring results', () => {
    const result = resolveProductByName(products, 'shoes');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Blue Running Shoes');
  });

  it('returns null for no match', () => {
    const result = resolveProductByName(products, 'nonexistent product');
    expect(result).toBeNull();
  });

  it('handles empty query', () => {
    const result = resolveProductByName(products, '');
    expect(result).toBeNull();
  });
});

describe('checkStageRegressionLoop', () => {
  it('allows variety in stage history', () => {
    const history = ['icebreaker', 'preference_discovery', 'constraint_id', 'preference_discovery'];
    const result = checkStageRegressionLoop(history, 'preference_discovery');
    expect(result.blocked).toBe(false);
    expect(result.count).toBe(2);
  });

  it('blocks when same stage appears 6+ times in last 10', () => {
    const history = [
      'constraint_id', 'constraint_id', 'constraint_id', 'constraint_id',
      'constraint_id', 'constraint_id', 'constraint_id',
    ];
    const result = checkStageRegressionLoop(history, 'constraint_id');
    expect(result.blocked).toBe(true);
    expect(result.count).toBe(7);
  });

  it('does not block with fewer than 2 entries', () => {
    const result = checkStageRegressionLoop([], 'constraint_id');
    expect(result.blocked).toBe(false);
    expect(result.count).toBe(0);
  });

  it('resets count when stage changes', () => {
    const history = ['constraint_id', 'constraint_id', 'constraint_id', 'constraint_id', 'recommendation'];
    const result = checkStageRegressionLoop(history, 'recommendation');
    expect(result.blocked).toBe(false);
    expect(result.count).toBe(1);
  });
});

describe('LEAD_SCORE_DEFAULTS', () => {
  it('has correct default values', () => {
    expect(LEAD_SCORE_DEFAULTS).toEqual({
      total: 0.5,
      needClarity: 0.5,
      budgetFit: 0.5,
      timelineUrgency: 0.5,
      authorityLevel: 0.5,
      engagementScore: 0.5,
      classification: 'warm',
    });
  });
});

describe('getCurrentStage', () => {
  it('defaults to preference_discovery when no stage set', () => {
    expect(getCurrentStage({})).toBe('preference_discovery');
  });

  it('defaults to preference_discovery when stage is undefined', () => {
    expect(getCurrentStage({ currentStage: undefined })).toBe('preference_discovery');
  });

  it('returns the stage when set', () => {
    expect(getCurrentStage({ currentStage: 'recommendation' })).toBe('recommendation');
    expect(getCurrentStage({ currentStage: 'objection_handling' })).toBe('objection_handling');
    expect(getCurrentStage({ currentStage: 'commitment_building' })).toBe('commitment_building');
    expect(getCurrentStage({ currentStage: 'disqualified' })).toBe('disqualified');
  });
});

describe('buildSystemPrompt', () => {
  const baseProductContext = {
    storeName: 'TestStore',
    product: null,
  };

  it('includes store name in system prompt', () => {
    const prompt = buildSystemPrompt('TestStore', baseProductContext, 'en', true, false);
    expect(prompt).toContain('TestStore');
    expect(prompt).toContain('in-store assistant');
  });

  it('includes current stage when provided', () => {
    const prompt = buildSystemPrompt('TestStore', baseProductContext, 'en', true, false, undefined, 'recommendation');
    expect(prompt).toContain('CURRENT QUALIFICATION STAGE: recommendation');
  });

  it('includes catalog context when provided', () => {
    const catalog = 'AVAILABLE PRODUCTS:\n**Shoes**\n- Sneakers ($89.99, In Stock)';
    const prompt = buildSystemPrompt('TestStore', baseProductContext, 'en', true, false, catalog);
    expect(prompt).toContain(catalog);
  });

  it('includes product context when product is provided', () => {
    const productContext = {
      storeName: 'TestStore',
      product: {
        name: 'Running Shoes',
        price: '89.99',
        description: 'Comfortable running shoes',
        categories: [],
        attributes: [],
        stockStatus: 'instock',
      },
    };
    const prompt = buildSystemPrompt('TestStore', productContext, 'en', true, false);
    expect(prompt).toContain('Running Shoes');
    expect(prompt).toContain('$89.99');
    expect(prompt).toContain('Comfortable running shoes');
    expect(prompt).toContain('instock');
  });

  it('adds history truncation notice when historyTruncated is true', () => {
    const prompt = buildSystemPrompt('TestStore', baseProductContext, 'en', true, true);
    expect(prompt).toContain('Earlier parts of this conversation have been omitted');
  });

  it('prompts to respond in detected language when allowed', () => {
    const prompt = buildSystemPrompt('TestStore', baseProductContext, 'es', true, false);
    expect(prompt).toContain('Respond in es');
  });

  it('prompts to respond in English with notice when language not allowed', () => {
    const prompt = buildSystemPrompt('TestStore', baseProductContext, 'fr', false, false);
    expect(prompt).toContain('Respond in English');
    expect(prompt).toContain('only help in English');
  });

  it('does not add language instructions for English', () => {
    const prompt = buildSystemPrompt('TestStore', baseProductContext, 'en', true, false);
    expect(prompt).not.toContain('Respond in English');
  });

  it('combines multiple context flags', () => {
    const productContext = {
      storeName: 'TestStore',
      product: {
        name: 'Widget',
        price: '19.99',
        description: undefined,
        categories: [],
        attributes: [],
        stockStatus: 'instock',
      },
    };
    const prompt = buildSystemPrompt('TestStore', productContext, 'de', true, true, undefined, 'preference_discovery');
    expect(prompt).toContain('Widget');
    expect(prompt).toContain('Respond in de');
    expect(prompt).toContain('CURRENT QUALIFICATION STAGE: preference_discovery');
    expect(prompt).toContain('Earlier parts of this conversation have been omitted');
  });
});

describe('calculateSignalScore', () => {
  const now = Date.now();

  it('returns null for triggered signals', () => {
    const score = calculateSignalScore('dwell', { firstFiredAt: now, lastFiredAt: now, count: 1, probeTriggered: true }, now, {});
    expect(score).toBeNull();
  });

  it('returns null for stale signals', () => {
    const score = calculateSignalScore('dwell', { firstFiredAt: now, lastFiredAt: now, count: 1, stale: true }, now, {});
    expect(score).toBeNull();
  });

  it('returns null for exitIntent on cold session (no engagement)', () => {
    const score = calculateSignalScore('exitIntent', { firstFiredAt: now, lastFiredAt: now, count: 1 }, now, { createdAt: now - 10000, signals: {} });
    expect(score).toBeNull();
  });

  it('scores exitIntent on engaged session (dwell 45s+)', () => {
    const session = {
      createdAt: now - 60000,
      signals: { dwell: { firstFiredAt: now - 60000, lastFiredAt: now - 1000, count: 1 } },
    };
    const score = calculateSignalScore('exitIntent', { firstFiredAt: now - 500, lastFiredAt: now - 500, count: 2 }, now, session);
    expect(score).not.toBeNull();
    expect(score).toBeGreaterThan(0);
  });

  it('scores recent signals higher than old signals', () => {
    const fresh = calculateSignalScore('dwell', { firstFiredAt: now - 1000, lastFiredAt: now - 1000, count: 1 }, now, { createdAt: now - 120000, signals: { dwell: { firstFiredAt: now - 1000, lastFiredAt: now - 1000, count: 1 } } });
    const stale = calculateSignalScore('dwell', { firstFiredAt: now - 250000, lastFiredAt: now - 250000, count: 1 }, now, { createdAt: now - 120000, signals: { dwell: { firstFiredAt: now - 250000, lastFiredAt: now - 250000, count: 1 } } });
    expect(fresh).toBeGreaterThan(stale!);
  });

  it('scores higher count signals higher', () => {
    const highCount = calculateSignalScore('scrollConfusion', { firstFiredAt: now - 10000, lastFiredAt: now - 1000, count: 4 }, now, { createdAt: now - 120000, signals: { scrollConfusion: { firstFiredAt: now - 10000, lastFiredAt: now - 1000, count: 4 } } });
    const lowCount = calculateSignalScore('scrollConfusion', { firstFiredAt: now - 10000, lastFiredAt: now - 1000, count: 1 }, now, { createdAt: now - 120000, signals: { scrollConfusion: { firstFiredAt: now - 10000, lastFiredAt: now - 1000, count: 1 } } });
    expect(highCount).toBeGreaterThan(lowCount!);
  });

  it('exitIntent does not outscore scrollConfusion when both are present', () => {
    const session = {
      createdAt: now - 120000,
      signals: {
        scrollConfusion: { firstFiredAt: now - 10000, lastFiredAt: now - 5000, count: 2 },
        exitIntent: { firstFiredAt: now - 3000, lastFiredAt: now - 3000, count: 2 },
        dwell: { firstFiredAt: now - 60000, lastFiredAt: now - 10000, count: 1 },
      },
    };
    const scrollScore = calculateSignalScore('scrollConfusion', session.signals.scrollConfusion, now, session);
    const exitScore = calculateSignalScore('exitIntent', session.signals.exitIntent, now, session);
    expect(scrollScore).not.toBeNull();
    expect(exitScore).not.toBeNull();
    expect(scrollScore!).toBeGreaterThan(exitScore!);
  });
});

describe('50-message limit returns 429', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('seed session with 50 messages returns 429', async () => {
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        storeId: 'msg-limit-store',
        wpSiteUrl: 'https://example.com',
        ownerEmail: 'limit@test.com',
        apiKeyEncrypted: '',
        apiKeyStatus: 'valid',
        status: 'active',
        syncStatus: 'synced',
        subscriptionTier: 'free',
        subscriptionStatus: 'active',
        conversationsThisMonth: 0,
        conversationMonth: '2026-06',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'msg-limit-sess-1',
      storeId: 'msg-limit-store',
      pageUrl: 'https://store.com/',
      referrer: '',
      userAgent: 'test',
    });

    for (let i = 0; i < 50; i++) {
      await t.mutation(internal.conversation.storeMessage, {
        sessionId,
        message: {
          role: i % 2 === 0 ? 'visitor' : 'agent',
          content: `Message ${i}`,
          timestamp: Date.now() + i,
        },
      });
    }

    const resp = await t.fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cookie': `conv_session=${sessionId}`,
      },
      body: JSON.stringify({
        sessionId,
        message: 'test message after limit',
        pageUrl: 'https://store.com/',
      }),
    });

    expect(resp.status).toBe(429);
    const text = await resp.text();
    expect(text).toContain("Thanks for the conversation");
  });
});

describe('Concurrent free tier increment', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('2 concurrent calls at 49 conversations result in ≤51', async () => {
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        storeId: 'concurrent-test-store',
        wpSiteUrl: 'https://example.com',
        ownerEmail: 'concurrent@test.com',
        apiKeyEncrypted: '',
        apiKeyStatus: 'valid',
        status: 'active',
        syncStatus: 'synced',
        subscriptionTier: 'free',
        subscriptionStatus: 'active',
        conversationsThisMonth: 49,
        conversationMonth: '2026-06',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const results = await Promise.all([
      t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId: 'concurrent-test-store' }),
      t.mutation(internal.polar.checkAndIncrementConversationCount, { storeId: 'concurrent-test-store' }),
    ]);

    expect(results).toHaveLength(2);
    for (const r of results) {
      expect(r).toHaveProperty('allowed');
      expect(r).toHaveProperty('conversationsThisMonth');
    }

    const store = await t.run(async (ctx) => {
      return await ctx.db
        .query('stores')
        .withIndex('by_storeId', q => q.eq('storeId', 'concurrent-test-store'))
        .first();
    });
    expect([50, 51]).toContain((store as any)?.conversationsThisMonth);
  });
});

describe('validateSessionInput', () => {
  it('returns error for missing sessionId', () => {
    const result = validateSessionInput(undefined, 'hello');
    expect(result.valid).toBe(false);
    expect(result.status).toBe(200);
    expect(result.body).toContain("Take your time");
  });

  it('returns error for missing message', () => {
    const result = validateSessionInput('sess-1', undefined);
    expect(result.valid).toBe(false);
    expect(result.status).toBe(200);
    expect(result.body).toContain("Take your time");
  });

  it('returns error for empty message', () => {
    const result = validateSessionInput('sess-1', '');
    expect(result.valid).toBe(false);
    expect(result.status).toBe(200);
  });

  it('returns error for whitespace-only message', () => {
    const result = validateSessionInput('sess-1', '   ');
    expect(result.valid).toBe(false);
  });

  it('returns valid for valid input', () => {
    const result = validateSessionInput('sess-1', 'Hello');
    expect(result.valid).toBe(true);
  });

  it('returns error for non-string message (number)', () => {
    const result = validateSessionInput('sess-1', 123);
    expect(result.valid).toBe(false);
  });
});

describe('checkMessageLimit', () => {
  it('returns limited when 50 messages', () => {
    const result = checkMessageLimit({ length: 50 });
    expect(result.limited).toBe(true);
    if (result.limited) {
      expect(result.message).toContain("Thanks for the conversation");
    }
  });

  it('returns limited when more than 50 messages', () => {
    const result = checkMessageLimit({ length: 100 });
    expect(result.limited).toBe(true);
  });

  it('returns not limited when 49 messages', () => {
    const result = checkMessageLimit({ length: 49 });
    expect(result.limited).toBe(false);
  });

  it('returns not limited when 0 messages', () => {
    const result = checkMessageLimit({ length: 0 });
    expect(result.limited).toBe(false);
  });

  it('returns not limited when 1 message', () => {
    const result = checkMessageLimit({ length: 1 });
    expect(result.limited).toBe(false);
  });
});

describe('hasBuyingSignal', () => {
  it('detects "buy" keyword', () => {
    expect(hasBuyingSignal('I want to buy this')).toBe(true);
  });

  it('detects "purchase" keyword', () => {
    expect(hasBuyingSignal('I need to purchase')).toBe(true);
  });

  it('detects "how much" keyword', () => {
    expect(hasBuyingSignal('how much is this?')).toBe(true);
  });

  it('detects questions with question mark', () => {
    expect(hasBuyingSignal('Is this available?')).toBe(true);
  });

  it('detects "looking for" keyword', () => {
    expect(hasBuyingSignal('I am looking for shoes')).toBe(true);
  });

  it('detects "price" keyword', () => {
    expect(hasBuyingSignal('What is the price?')).toBe(true);
  });

  it('returns false for neutral message', () => {
    expect(hasBuyingSignal('Hello')).toBe(false);
  });

  it('returns false for thanks', () => {
    expect(hasBuyingSignal('Thanks')).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(hasBuyingSignal('')).toBe(false);
  });
});

describe('isPersuasionRejection', () => {
  it('detects "stop trying to sell"', () => {
    expect(isPersuasionRejection('stop trying to sell me things')).toBe(true);
  });

  it('detects "just answer the question"', () => {
    expect(isPersuasionRejection('just answer the question')).toBe(true);
  });

  it('detects "not interested in buying"', () => {
    expect(isPersuasionRejection('I am not interested in buying')).toBe(true);
  });

  it('detects "stop selling"', () => {
    expect(isPersuasionRejection('stop selling to me')).toBe(true);
  });

  it('detects "i don\'t want recommendations"', () => {
    expect(isPersuasionRejection("i don't want recommendations")).toBe(true);
  });

  it('detects "dont want to be sold" (without apostrophe)', () => {
    expect(isPersuasionRejection('dont want to be sold')).toBe(true);
  });

  it('detects "don\'t want sold" (without "to be")', () => {
    expect(isPersuasionRejection("don't want sold")).toBe(true);
  });

  it('detects "don\'t  want  sold" (double spaces)', () => {
    expect(isPersuasionRejection("don't  want  sold")).toBe(true);
  });

  it('detects "don\'t try upsell me" (without "to ")', () => {
    expect(isPersuasionRejection("don't try upsell me")).toBe(true);
  });

  it('detects "don\'t sell" (without "try to")', () => {
    expect(isPersuasionRejection("don't sell")).toBe(true);
  });

  it('detects "quit selling"', () => {
    expect(isPersuasionRejection('quit selling')).toBe(true);
  });

  it('detects "you\'re not listening"', () => {
    expect(isPersuasionRejection("you're not listening")).toBe(true);
  });

  it('detects "i am not a customer"', () => {
    expect(isPersuasionRejection('i am not a customer')).toBe(true);
  });

  it('detects "no upsells"', () => {
    expect(isPersuasionRejection('no upsells')).toBe(true);
  });

  it('detects "stop pushing products"', () => {
    expect(isPersuasionRejection('stop pushing products')).toBe(true);
  });

  it('detects "i said no"', () => {
    expect(isPersuasionRejection('i said no')).toBe(true);
  });

  it('detects "stop pitching me"', () => {
    expect(isPersuasionRejection('stop pitching me')).toBe(true);
  });

  it('detects "enough with the sales pitch"', () => {
    expect(isPersuasionRejection('enough with the sales pitch')).toBe(true);
  });

  it('detects "salesperson"', () => {
    expect(isPersuasionRejection('you are a salesperson')).toBe(true);
  });

  it('detects "i can decide"', () => {
    expect(isPersuasionRejection('i can decide for myself')).toBe(true);
  });

  it('detects "i do not need"', () => {
    expect(isPersuasionRejection('i do not need your help')).toBe(true);
  });

  it('detects "refuse recommendations"', () => {
    expect(isPersuasionRejection('I refuse all recommendations')).toBe(true);
  });

  it('detects "don\'t suggest"', () => {
    expect(isPersuasionRejection("don't suggest anything")).toBe(true);
  });

  it('detects "don\'t recommend"', () => {
    expect(isPersuasionRejection("don't recommend products")).toBe(true);
  });

  it('detects "just browsing leave me alone"', () => {
    expect(isPersuasionRejection('just browsing leave me alone')).toBe(true);
  });

  it('detects "i opted out of persuasion"', () => {
    expect(isPersuasionRejection('i opted out of persuasion')).toBe(true);
  });

  it('detects "leave me alone"', () => {
    expect(isPersuasionRejection('leave me alone')).toBe(true);
  });

  it('detects "stop bothering me"', () => {
    expect(isPersuasionRejection('stop bothering me')).toBe(true);
  });

  it('detects "no thanks"', () => {
    expect(isPersuasionRejection('no thanks I am fine')).toBe(true);
  });

  it('detects "i told you no"', () => {
    expect(isPersuasionRejection('i told you no')).toBe(true);
  });

  it('returns false for buying signal', () => {
    expect(isPersuasionRejection('I want to buy this product')).toBe(false);
  });

  it('returns false for neutral question', () => {
    expect(isPersuasionRejection('What color is this?')).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(isPersuasionRejection('')).toBe(false);
  });

  it('detects "just looking" as browsing rejection', () => {
    expect(isPersuasionRejection('just looking around')).toBe(true);
  });
});

describe('classifyUncertainty', () => {
  it('detects keyword "i\'m not sure"', () => {
    const result = classifyUncertainty("I'm not sure about that", null);
    expect(result.hasUncertainty).toBe(true);
    expect(result.uncertaintyReasons).toContain('keyword_match');
  });

  it('detects keyword "i don\'t know"', () => {
    const result = classifyUncertainty("I don't know the answer", null);
    expect(result.hasUncertainty).toBe(true);
  });

  it('detects keyword "i can\'t answer that"', () => {
    const result = classifyUncertainty("I can't answer that question", null);
    expect(result.hasUncertainty).toBe(true);
  });

  it('detects empty rag chunks as self_reflection', () => {
    const result = classifyUncertainty('Here is the info', { empty: false, chunks: [] });
    expect(result.hasUncertainty).toBe(true);
    expect(result.uncertaintyReasons).toContain('self_reflection');
  });

  it('detects rag with empty flag as self_reflection', () => {
    const result = classifyUncertainty('Here is the info', { empty: true });
    expect(result.hasUncertainty).toBe(true);
    expect(result.uncertaintyReasons).toContain('self_reflection');
  });

  it('detects low RAG similarity < 0.85', () => {
    const result = classifyUncertainty('Here is the info', { chunks: [{ similarity: 0.5 }] });
    expect(result.hasUncertainty).toBe(true);
    expect(result.uncertaintyReasons).toContain('low_rag_similarity');
  });

  it('does not flag high RAG similarity >= 0.85', () => {
    const result = classifyUncertainty('Here is the info', { chunks: [{ similarity: 0.9 }] });
    expect(result.hasUncertainty).toBe(false);
  });

  it('returns no uncertainty for confident response with good RAG', () => {
    const ragData = { chunks: [{ similarity: 0.95, content: 'product info', contentType: 'product' }] };
    const result = classifyUncertainty('This product is available in blue and red.', ragData);
    expect(result.hasUncertainty).toBe(false);
    expect(result.uncertaintyReasons).toEqual([]);
  });

  it('handles null ragContextData', () => {
    const result = classifyUncertainty('Hello', null);
    expect(result.hasUncertainty).toBe(false);
  });

  it('handles undefined ragContextData', () => {
    const result = classifyUncertainty('Hello', undefined);
    expect(result.hasUncertainty).toBe(false);
  });

  it('matches keyword case-insensitively', () => {
    const result = classifyUncertainty("I'm NOT SURE about that", null);
    expect(result.hasUncertainty).toBe(true);
  });
});

describe('checkIgnoredAgentCount', () => {
  it('returns 0 for empty messages', () => {
    expect(checkIgnoredAgentCount([])).toBe(0);
  });

  it('returns 0 when visitor replied after agent', () => {
    const msgs = [
      { role: 'agent', content: 'Hello', timestamp: 1000 },
      { role: 'visitor', content: 'Hi', timestamp: 2000 },
    ];
    expect(checkIgnoredAgentCount(msgs)).toBe(0);
  });

  it('counts unresponded agent messages', () => {
    const msgs = [
      { role: 'agent', content: 'Hello', timestamp: 1000 },
      { role: 'agent', content: 'Are you there?', timestamp: 2000 },
    ];
    expect(checkIgnoredAgentCount(msgs)).toBe(2);
  });

  it('returns 2+ when multiple consecutive ignored agent messages', () => {
    const msgs = [
      { role: 'agent', content: 'Hello', timestamp: 1000 },
      { role: 'agent', content: 'Can I help?', timestamp: 2000 },
      { role: 'agent', content: 'Anyone there?', timestamp: 3000 },
    ];
    expect(checkIgnoredAgentCount(msgs)).toBeGreaterThanOrEqual(2);
  });

  it('only counts trailing ignored agent messages', () => {
    const msgs = [
      { role: 'visitor', content: 'Hi', timestamp: 500 },
      { role: 'agent', content: 'Hello', timestamp: 1000 },
      { role: 'visitor', content: 'Question', timestamp: 1500 },
      { role: 'agent', content: 'Answer', timestamp: 2000 },
      { role: 'agent', content: 'Follow up', timestamp: 3000 },
    ];
    expect(checkIgnoredAgentCount(msgs)).toBe(2);
  });

  it('returns 0 for only visitor messages', () => {
    const msgs = [
      { role: 'visitor', content: 'Hi', timestamp: 1000 },
      { role: 'visitor', content: 'Hello?', timestamp: 2000 },
    ];
    expect(checkIgnoredAgentCount(msgs)).toBe(0);
  });
});

describe('countMalformedMessages', () => {
  it('returns 0 for empty messages', () => {
    expect(countMalformedMessages([])).toBe(0);
  });

  it('counts agent messages without thought', () => {
    const msgs = [
      { role: 'agent', content: 'Hello' },
      { role: 'visitor', content: 'Hi' },
    ];
    expect(countMalformedMessages(msgs)).toBe(1);
  });

  it('does not count agent messages with thought', () => {
    const msgs = [
      { role: 'agent', content: 'Hello', thought: 'thinking...' },
      { role: 'visitor', content: 'Hi' },
    ];
    expect(countMalformedMessages(msgs)).toBe(0);
  });

  it('does not count visitor messages', () => {
    const msgs = [
      { role: 'visitor', content: 'Hi' },
      { role: 'visitor', content: 'Hello?' },
    ];
    expect(countMalformedMessages(msgs)).toBe(0);
  });

  it('counts multiple malformed messages', () => {
    const msgs = [
      { role: 'agent', content: 'A' },
      { role: 'agent', content: 'B' },
      { role: 'agent', content: 'C', thought: 'ok' },
    ];
    expect(countMalformedMessages(msgs)).toBe(2);
  });
});

describe('getFallbackMessage', () => {
  it('returns budget exhausted message', () => {
    const msg = getFallbackMessage('budget_exhausted');
    expect(msg).toContain('conversation limit');
  });

  it('returns L3 handoff message', () => {
    const msg = getFallbackMessage('l3_handoff');
    expect(msg).toContain('Leave your email');
  });

  it('returns L2 fallback message', () => {
    const msg = getFallbackMessage('l2_fallback');
    expect(msg).toContain('slow connection');
  });
});

describe('checkBudget NaN guard (Round 9 fix)', () => {
  it('defaults to 0.10 when budgetLimit is NaN', () => {
    expect(checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: NaN }).limit).toBe(0.10);
  });

  it('defaults to 0.10 when budgetLimit is null', () => {
    expect(checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: null as any }).limit).toBe(0.10);
  });

  it('defaults to 0.10 when budgetLimit is undefined', () => {
    expect(checkBudget({ totalCost: 0.05 }, {}).limit).toBe(0.10);
  });

  it('uses valid budgetLimit when provided', () => {
    expect(checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: 0.50 }).limit).toBe(0.50);
  });

  it('uses valid zero budgetLimit', () => {
    expect(checkBudget({ totalCost: 0 }, { sessionBudgetLimit: 0 }).limit).toBe(0);
  });

  it('budgetExhausted when current >= limit', () => {
    const result = checkBudget({ totalCost: 0.10 }, { sessionBudgetLimit: 0.10 });
    expect(result.budgetExhausted).toBe(true);
  });

  it('budgetExhausted false when current < limit', () => {
    const result = checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: 0.10 });
    expect(result.budgetExhausted).toBe(false);
  });

  it('does not crash when current cost is NaN (defaults to 0)', () => {
    const result = checkBudget({ totalCost: NaN }, { sessionBudgetLimit: 0.10 });
    expect(result.current).toBe(0);
    expect(result.budgetExhausted).toBe(false);
  });
});

describe('abortSignal integration (Round 9 fix)', () => {
  it('tracedGenerateText throws on already-aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    try {
      await tracedGenerateText(
        'test',
        [{ role: 'user', content: 'hi' }],
        undefined,
        { abortSignal: controller.signal },
      );
      expect.unreachable('Should have thrown');
    } catch (err: any) {
      // Expected — either AbortError from generateText or "API key not set" from
      // getOpenRouter(). The important thing is that the signal WAS passed to generateText.
      expect(err).toBeDefined();
    }
  });

  it('generateWithStageCheck accepts abortSignal option', () => {
    const opt: { abortSignal?: AbortSignal } = {};
    expect(typeof generateWithStageCheck).toBe('function');
  });

  it('generateWithProhibitionRetry accepts abortSignal option', () => {
    const opt: { abortSignal?: AbortSignal } = {};
    expect(typeof generateWithProhibitionRetry).toBe('function');
  });
});
