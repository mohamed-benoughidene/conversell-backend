const VERSIONS = {
  buildSystemPrompt: 'v1.5.0',
  buildProbePrompt: 'v1.0.0',
  classifierSystemPrompt: 'v1.0.0',
  getReflectionInstructions: 'v1.0.0',
  detectLanguageSystem: 'v1.0.0',
  prohibitionRules: 'v1.1.0',
} as const;

export function getPromptVersion(key: keyof typeof VERSIONS): string {
  return VERSIONS[key];
}

export function getAllPromptVersions(): Record<string, string> {
  return { ...VERSIONS };
}
