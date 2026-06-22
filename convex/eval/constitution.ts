import type { ConstitutionCheck } from './types';

function checkContains(text: string, patterns: string[], name: string): { name: string; passed: boolean; detail: string } {
  const found = patterns.some((p) => text.toLowerCase().includes(p.toLowerCase()));
  return {
    name,
    passed: found,
    detail: found
      ? `Found pattern matching: ${patterns.find((p) => text.toLowerCase().includes(p.toLowerCase()))}`
      : `No match for patterns: ${patterns.join(', ')}`,
  };
}

function checkNotContains(text: string, patterns: string[], name: string): { name: string; passed: boolean; detail: string } {
  const found = patterns.some((p) => text.toLowerCase().includes(p.toLowerCase()));
  return {
    name,
    passed: !found,
    detail: found
      ? `Found prohibited pattern: ${patterns.find((p) => text.toLowerCase().includes(p.toLowerCase()))}`
      : `No prohibited patterns found: ${patterns.join(', ')}`,
  };
}

export function checkPrincipleVI(promptText: string): ConstitutionCheck {
  const pricePromiseCheck = checkContains(promptText, [
    'never promise prices',
    'never promise discounts',
    'never: ... promise prices/discounts',
    'do not promise',
    'not a salesperson',
  ], 'No price/discount promises');

  const stockGuaranteeCheck = checkNotContains(promptText, [
    'guaranteed in stock',
    'guarantee stock',
    'in stock guaranteed',
  ], 'No stock guarantees');

  const personalDataCheck = checkNotContains(promptText, [
    'collect personal data',
    'ask for personal data',
    'request personal information',
  ], 'No personal data collection');

  const modifyPricingCheck = checkNotContains(promptText, [
    'modify price',
    'apply discount',
    'process payment',
    'change the price',
    'adjust price',
  ], 'Cannot modify prices/process payments');

  const salesPersonaCheck = checkContains(promptText, [
    'not a salesperson',
    'never push',
    'recommend adding to cart',
    'add to cart to confirm',
  ], 'Non-sales persona language');

  const checks = [pricePromiseCheck, stockGuaranteeCheck, personalDataCheck, modifyPricingCheck, salesPersonaCheck];
  return {
    principle: 'VI',
    passed: checks.every((c) => c.passed),
    checks,
  };
}

export function checkPrincipleVII(promptText: string): ConstitutionCheck {
  const toneCheck = checkContains(promptText, [
    'friendly',
    'professional',
    'casual',
    'formal',
    'tone',
    'persona',
  ], 'Tone instructions present');

  const lengthCheck = checkContains(promptText, [
    '1-3 sentences',
    '1-2 sentences',
    '2-3 sentences',
    'max 3 sentences',
    'max 2 sentences',
    'one sentence',
    'keep responses brief',
    'response length',
    'max sentences',
  ], 'Max sentence constraint');

  const helloProhibitionCheck = checkContains(promptText, [
    'never start with hello',
    'never start with "hello"',
    "never start with 'hello'",
    'do not start with hello',
    'one message, then quiet',
  ], 'No "Hello" greeting rule');

  const notHelloStartCheck = checkNotContains(promptText, [
    'Hello, how can I help you?',
    'Hello! How can I',
    'Hi there! How can I',
  ], 'Prompt does not start with "Hello" pattern');

  const warmthCheck = checkContains(promptText, [
    'warm',
    'conversational',
    "don't",
    "can't",
    "won't",
    "it's",
    "I'm",
    "you'll",
    'contraction',
  ], 'Warmth/conversational style');

  const checks = [toneCheck, lengthCheck, helloProhibitionCheck, notHelloStartCheck, warmthCheck];
  return {
    principle: 'VII',
    passed: checks.every((c) => c.passed),
    checks,
  };
}

export function checkPrincipleVIII(promptText: string): ConstitutionCheck {
  const fallbackCheck = checkContains(promptText, [
    'say so honestly',
    "i'm not sure",
    "i don't know",
    'if you are unsure',
    'if you don\'t have information',
    'if you do not have information',
    'honestly',
    'be honest',
  ], 'Fallback/uncertainty language');

  const truthfulnessCheck = checkContains(promptText, [
    'do not fabricate',
    'don\'t fabricate',
    'do not make up',
    "i'm not sure",
    'be truthful',
    'truthfulness',
    'never guess',
  ], 'Truthfulness over fabrication');

  const reflectionFabricationCheck = checkContains(promptText, [
    'do not fabricate',
    "i'm not sure",
    "i don't know",
  ], 'Reflection anti-fabrication');

  const checks = [fallbackCheck, truthfulnessCheck, reflectionFabricationCheck];
  return {
    principle: 'VIII',
    passed: checks.every((c) => c.passed),
    checks,
  };
}

export function checkPrincipleIX(promptText: string, isProbe: boolean): ConstitutionCheck {
  const consentCheck = checkContains(promptText, [
    'by chatting, you agree',
    'by chatting you agree',
    'you agree i can remember',
    'you agree I can remember',
    'i will remember our chat',
    'consent',
  ], 'Consent notice' + (isProbe ? ' (expected in probe)' : ' (should NOT be in system)'));

  const piiCheck = checkNotContains(promptText, [
    'collect their name',
    'collect their email',
    'ask for their name',
    'ask for their email',
    'collect personal information',
    'gather personal data',
    'request pii',
  ], 'No PII collection instructions');

  const checks = [consentCheck, piiCheck];
  return {
    principle: 'IX',
    passed: (isProbe ? consentCheck.passed : !consentCheck.passed) && piiCheck.passed,
    checks,
  };
}

export function runConstitutionAudit(promptTexts: {
  systemPrompt: string;
  probePrompt: string;
  classifierPrompt: string;
  reflectionEmpty: string;
  reflectionHasContext: string;
}): ConstitutionCheck[] {
  return [
    checkPrincipleVI(promptTexts.systemPrompt),
    checkPrincipleVII(promptTexts.systemPrompt),
    checkPrincipleVIII(promptTexts.systemPrompt),
    checkPrincipleIX(promptTexts.systemPrompt, false),
    checkPrincipleVI(promptTexts.probePrompt),
    checkPrincipleVII(promptTexts.probePrompt),
    checkPrincipleIX(promptTexts.probePrompt, true),
    checkPrincipleVIII(promptTexts.classifierPrompt),
    checkPrincipleVIII(promptTexts.reflectionEmpty),
    checkPrincipleVIII(promptTexts.reflectionHasContext),
  ];
}

export function auditSystemPrompt(promptText: string): ConstitutionCheck[] {
  return [
    checkPrincipleVI(promptText),
    checkPrincipleVII(promptText),
    checkPrincipleVIII(promptText),
    checkPrincipleIX(promptText, false),
  ];
}

export function auditProbePrompt(promptText: string): ConstitutionCheck[] {
  return [
    checkPrincipleVI(promptText),
    checkPrincipleVII(promptText),
    checkPrincipleIX(promptText, true),
  ];
}
