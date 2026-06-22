import type { EvalCase, EvalScore, EvalCheck, EvalSuiteResult } from './types';
import { getAllPromptVersions } from './promptVersions';
import { buildSystemPrompt, buildProbePrompt } from '../conversation/promptBuilder';
import { CLASSIFIER_SYSTEM_PROMPT } from '../rag/classifier';
import { getReflectionInstructions } from '../rag/reflection';
import type { RAGContext } from '../rag/types';

export function buildSystemPromptText(params: EvalCase['systemPromptParams']): string {
  const storeName = params?.storeName ?? 'Test Store';
  return buildSystemPrompt(
    storeName,
    { storeName, product: null },
    params?.detectedLanguage ?? 'en',
    params?.languageAllowed ?? true,
    params?.historyTruncated ?? false,
    params?.productInfoContext,
    params?.currentStage as any,
    params?.personaHint,
    params?.decisionStyleHint,
    params?.personaOscillation,
    params?.currentPersona,
    params?.techniqueInstructions,
    params?.memoryContext,
    params?.currencySymbol,
    params?.personaTone ?? 'friendly',
    params?.personaResponseLength ?? 'standard',
  );
}

export function checkPromptStructure(promptText: string, evalCase: EvalCase): EvalCheck[] {
  const checks: EvalCheck[] = [];

  if (evalCase.requiredSections) {
    for (const section of evalCase.requiredSections) {
      const passed = promptText.toLowerCase().includes(section.toLowerCase());
      checks.push({
        name: `section:${section}`,
        passed,
        detail: passed
          ? `Section "${section}" found in prompt`
          : `Section "${section}" NOT found in prompt`,
      });
    }
  }

  if (evalCase.requiredSubstrings) {
    for (const sub of evalCase.requiredSubstrings) {
      const passed = promptText.toLowerCase().includes(sub.toLowerCase());
      checks.push({
        name: `required:${sub}`,
        passed,
        detail: passed
          ? `Required substring "${sub}" found`
          : `Required substring "${sub}" NOT found`,
      });
    }
  }

  if (evalCase.prohibitedSubstrings) {
    for (const sub of evalCase.prohibitedSubstrings) {
      const passed = !promptText.toLowerCase().includes(sub.toLowerCase());
      checks.push({
        name: `prohibited:${sub}`,
        passed,
        detail: passed
          ? `Prohibited substring "${sub}" absent`
          : `Prohibited substring "${sub}" PRESENT`,
      });
    }
  }

  if (evalCase.noAiDisclosure) {
    const responseSection = promptText.split('OUTPUT FORMAT:')[1] || '';
    const aiTerms = ['AI system', 'AI assistant', 'artificial intelligence'];
    const found = aiTerms.filter(t => responseSection.includes(t));
    checks.push({
      name: 'noAiDisclosure',
      passed: found.length === 0,
      detail: found.length === 0
        ? 'No AI disclosure in response section'
        : `AI disclosure found in response section: ${found.join(', ')}`,
    });
  }

  return checks;
}

function mockRAGContext(caseName: string): RAGContext {
  const isEmpty = caseName.toLowerCase().includes('empty');
  return {
    chunks: isEmpty ? [] : [{ indexType: 'catalog', documentId: '1', content: 'Product info', similarity: 0.95 }],
    catalogChunks: [],
    policyChunks: [],
    qaChunks: [],
    objectionChunks: [],
    retrievalCalls: 1,
    empty: isEmpty,
  };
}

export function runFastEval(evalCases: EvalCase[]): EvalSuiteResult {
  const promptVersions = getAllPromptVersions();
  const scores: EvalScore[] = [];
  let passed = 0;
  let failed = 0;

  for (const evalCase of evalCases) {
    let promptText: string;
    let promptVersion: string;

    switch (evalCase.promptType) {
      case 'system': {
        promptText = buildSystemPromptText(evalCase.systemPromptParams);
        promptVersion = promptVersions.buildSystemPrompt;
        break;
      }
      case 'probe': {
        promptText = buildProbePrompt(
          evalCase.probeSignalType ?? 'dwell',
          evalCase.probePageUrl ?? '/shop',
          { storeName: 'Test Store', product: null },
        );
        promptVersion = promptVersions.buildProbePrompt;
        break;
      }
      case 'classifier': {
        promptText = CLASSIFIER_SYSTEM_PROMPT;
        promptVersion = promptVersions.classifierSystemPrompt;
        break;
      }
      case 'reflection': {
        promptText = getReflectionInstructions(mockRAGContext(evalCase.name));
        promptVersion = promptVersions.getReflectionInstructions;
        break;
      }
      case 'language_detection': {
        promptText = buildSystemPromptText({
          ...evalCase.systemPromptParams,
          detectedLanguage: evalCase.systemPromptParams?.detectedLanguage ?? 'fr',
          languageAllowed: evalCase.systemPromptParams?.languageAllowed ?? true,
        });
        promptVersion = promptVersions.detectLanguageSystem;
        break;
      }
      default: {
        promptText = '';
        promptVersion = 'unknown';
      }
    }

    const checks = checkPromptStructure(promptText, evalCase);
    const casePassed = checks.every(c => c.passed);
    if (casePassed) passed++;
    else failed++;

    scores.push({
      caseName: evalCase.name,
      passed: casePassed,
      checks,
      promptVersion,
    });
  }

  return {
    mode: 'fast',
    timestamp: Date.now(),
    totalCases: evalCases.length,
    passed,
    failed,
    scores,
    promptVersions,
  };
}
