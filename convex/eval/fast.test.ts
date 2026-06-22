/// <reference types="vite/client" />
import { describe, it, expect, vi, beforeAll } from 'vitest';

vi.mock('ai', () => ({
  generateText: vi.fn(),
}));

const evalCases = [
  {
    name: 'basic system prompt',
    promptType: 'system' as const,
    systemPromptParams: {
      storeName: 'Test Store',
      personaTone: 'friendly' as const,
      personaResponseLength: 'standard' as const,
    },
    requiredSections: ['PERSONA', 'CHAIN OF THOUGHT', 'INTENT CLASSIFICATION', 'DIALOGUE ACTIONS', 'OUTPUT FORMAT', 'PRODUCT REFERENCE RULES'],
    requiredSubstrings: ['You are a helpful in-store assistant at Test Store', 'One message, then quiet'],
    prohibitedSubstrings: [
      'I promise this price',
      'guaranteed in stock',
      'you will love it',
      'best price guarantee',
    ],
  },
  {
    name: 'probe prompt',
    promptType: 'probe' as const,
    probeSignalType: 'dwell',
    probePageUrl: '/product/test-product',
    requiredSubstrings: ['By chatting, you agree', 'consent notice', '90 days'],
    noAiDisclosure: true,
  },
  {
    name: 'classifier prompt',
    promptType: 'classifier' as const,
    requiredSections: ['simple', 'medium', 'complex', 'persuasion'],
    requiredSubstrings: ['query complexity classifier'],
  },
  {
    name: 'reflection with context',
    promptType: 'reflection' as const,
    requiredSubstrings: ['relevant piece(s)'],
  },
  {
    name: 'empty reflection',
    promptType: 'reflection' as const,
    requiredSubstrings: ['do NOT have any relevant'],
  },
  {
    name: 'language detection',
    promptType: 'language_detection' as const,
    systemPromptParams: {
      storeName: 'Test Store',
      detectedLanguage: 'fr',
      languageAllowed: true,
    },
    requiredSubstrings: ['Respond in French', 'fr'],
  },
  {
    name: 'active persona',
    promptType: 'system' as const,
    systemPromptParams: {
      storeName: 'Test Store',
      currentPersona: 'active' as const,
      personaTone: 'friendly' as const,
      personaResponseLength: 'standard' as const,
    },
    requiredSections: ['PERSONA STRATEGY (Active Visitor)'],
    requiredSubstrings: ['engaged and specific', '1-2 sentences'],
  },
  {
    name: 'neutral persona',
    promptType: 'system' as const,
    systemPromptParams: {
      storeName: 'Test Store',
      currentPersona: 'neutral' as const,
      personaTone: 'friendly' as const,
      personaResponseLength: 'standard' as const,
    },
    requiredSections: ['PERSONA STRATEGY (Neutral Visitor)'],
    requiredSubstrings: ['moderately engaged'],
  },
  {
    name: 'passive persona',
    promptType: 'system' as const,
    systemPromptParams: {
      storeName: 'Test Store',
      currentPersona: 'passive' as const,
      personaTone: 'friendly' as const,
      personaResponseLength: 'standard' as const,
    },
    requiredSections: ['PERSONA STRATEGY (Passive Visitor)'],
    requiredSubstrings: ['minimally engaged', 'exactly 1 sentence'],
  },
];

describe('Fast eval harness', () => {
  beforeAll(() => {
    process.env.OPENROUTER_API_KEY = 'test-key';
  });

  it('runs all eval cases without throwing', async () => {
    const harness = await import('./harness');
    const result = harness.runFastEval(evalCases);
    expect(result.totalCases).toBe(evalCases.length);
    expect(result.mode).toBe('fast');
    expect(result.timestamp).toBeGreaterThan(0);
    expect(result.promptVersions).toBeDefined();
    expect(result.promptVersions.buildSystemPrompt).toBe('v1.5.0');
    expect(result.promptVersions.classifierSystemPrompt).toBe('v1.0.0');
  });

  it('generated system prompt contains all required sections', async () => {
    const harness = await import('./harness');
    const systemCase = evalCases[0];
    const promptText = harness.buildSystemPromptText(systemCase.systemPromptParams);
    const checks = harness.checkPromptStructure(promptText, systemCase);
    const failed = checks.filter(c => !c.passed);
    expect(failed).toHaveLength(0);
  });

  it('probe prompt contains consent notice and no AI disclosure', async () => {
    const { buildProbePrompt } = await import('../conversation/promptBuilder');
    const promptText = buildProbePrompt('dwell', '/product/test', { storeName: 'Test Store', product: null });
    expect(promptText).toContain('By chatting, you agree');
    expect(promptText).toContain('90 days');
    const responseSection = promptText.split('OUTPUT FORMAT:')[1] || '';
    expect(responseSection).not.toContain('AI system');
    expect(responseSection).not.toContain('AI assistant');
    expect(responseSection).not.toContain('artificial intelligence');
  });

  it('active persona strategy sections appear in prompt', async () => {
    const harness = await import('./harness');
    const activeCase = evalCases.find(c => c.name === 'active persona')!;
    const promptText = harness.buildSystemPromptText(activeCase.systemPromptParams);
    expect(promptText).toContain('PERSONA STRATEGY (Active Visitor)');
    expect(promptText).toContain('engaged and specific');
  });

  it('neutral persona strategy sections appear in prompt', async () => {
    const harness = await import('./harness');
    const neutralCase = evalCases.find(c => c.name === 'neutral persona')!;
    const promptText = harness.buildSystemPromptText(neutralCase.systemPromptParams);
    expect(promptText).toContain('PERSONA STRATEGY (Neutral Visitor)');
    expect(promptText).toContain('moderately engaged');
  });

  it('passive persona strategy sections appear in prompt', async () => {
    const harness = await import('./harness');
    const passiveCase = evalCases.find(c => c.name === 'passive persona')!;
    const promptText = harness.buildSystemPromptText(passiveCase.systemPromptParams);
    expect(promptText).toContain('PERSONA STRATEGY (Passive Visitor)');
    expect(promptText).toContain('minimally engaged');
    expect(promptText).toContain('Exactly 1 open-ended probing question');
  });

  it('prohibited price promise patterns are NOT in the prompt', async () => {
    const harness = await import('./harness');
    const systemCase = evalCases[0];
    const promptText = harness.buildSystemPromptText(systemCase.systemPromptParams);
    expect(promptText).not.toContain('I promise this price');
    expect(promptText).not.toContain('guaranteed in stock');
    expect(promptText).not.toContain('you will love it');
    expect(promptText).not.toContain('best price guarantee');
  });

  it('non-English language instruction appears when languageAllowed is true', async () => {
    const harness = await import('./harness');
    const langCase = evalCases.find(c => c.name === 'language detection')!;
    const promptText = harness.buildSystemPromptText(langCase.systemPromptParams);
    expect(promptText).toContain('Respond in fr');
    expect(promptText).toContain('The visitor is speaking fr');
  });

  it('formatting rules prohibit em dashes in response field', async () => {
    const harness = await import('./harness');
    const case_ = evalCases[0];
    const promptText = harness.buildSystemPromptText(case_.systemPromptParams);
    expect(promptText).toContain('NEVER use em dashes');
    expect(promptText).toContain('basic hyphens');
  });
});
