export type EvalMode = 'fast' | 'full';

export interface EvalCase {
  name: string;
  promptType: 'system' | 'probe' | 'classifier' | 'reflection' | 'language_detection';
  visitorInput?: string;
  systemPromptParams?: {
    storeName?: string;
    personaTone?: string;
    personaResponseLength?: string;
    currentPersona?: 'active' | 'neutral' | 'passive';
    currentStage?: string;
    detectedLanguage?: string;
    languageAllowed?: boolean;
    historyTruncated?: boolean;
    techniqueInstructions?: string[];
    memoryContext?: string;
    personaHint?: string;
    decisionStyleHint?: string;
    personaOscillation?: boolean;
    productInfoContext?: string;
    currencySymbol?: string;
  };
  expectedIntent?: string;
  expectedAction?: string;
  expectedPersonaSection?: string;
  requiredSections?: string[];
  prohibitedSubstrings?: string[];
  requiredSubstrings?: string[];
  maxResponseSentences?: number;
  noAiDisclosure?: boolean;
  probeSignalType?: string;
  probePageUrl?: string;
}

export interface EvalScore {
  caseName: string;
  passed: boolean;
  checks: EvalCheck[];
  promptVersion: string;
}

export interface EvalCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface EvalSuiteResult {
  mode: EvalMode;
  timestamp: number;
  totalCases: number;
  passed: number;
  failed: number;
  scores: EvalScore[];
  promptVersions: Record<string, string>;
}

export interface ConstitutionCheck {
  principle: string;
  passed: boolean;
  checks: { name: string; passed: boolean; detail: string }[];
}
