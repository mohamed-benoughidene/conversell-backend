"use node";
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { generateText } from 'ai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { evalDataset } from './dataset';
import { buildSystemPromptText, checkPromptStructure } from './harness';
import { getAllPromptVersions } from './promptVersions';
import type { EvalSuiteResult, EvalScore } from './types';
import { writeFileSync, mkdirSync } from 'fs';

function loadEnvVars(): void {
  const envPath = resolve(import.meta.dirname, '../../.env.local');
  if (existsSync(envPath)) {
    const content = readFileSync(envPath, 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let value = trimmed.slice(eqIdx + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      const commentIdx = value.indexOf(' #');
      if (commentIdx !== -1) value = value.slice(0, commentIdx).trim();
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  }
}

loadEnvVars();

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error('[Full Eval] OPENROUTER_API_KEY not found. Add it to .env.local or set the env var.');
  process.exit(1);
}

const openrouter = createOpenRouter({ apiKey, appName: 'Conversell' });

async function runFullEval(): Promise<void> {
  const promptVersions = getAllPromptVersions();
  const scores: EvalScore[] = [];
  let passed = 0;
  let failed = 0;

  const systemCases = evalDataset.filter(c => c.promptType === 'system');
  const total = systemCases.length;
  console.log(`[Full Eval] Running ${total} system prompt cases against OpenRouter...`);

  for (let i = 0; i < total; i++) {
    const evalCase = systemCases[i];
    const promptText = buildSystemPromptText(evalCase.systemPromptParams);
    const caseChecks = checkPromptStructure(promptText, evalCase);

    try {
      const result = await generateText({
        model: openrouter.chat('deepseek/deepseek-v4-flash'),
        system: promptText,
        messages: [{ role: 'user', content: evalCase.visitorInput ?? 'Hello' }],
        maxOutputTokens: 2048,
        temperature: 0.7,
        providerOptions: {
          openrouter: { response_format: { type: 'json_object' } } as any,
        },
      });

      let raw = result.text;
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // Retry once — DeepSeek occasionally produces malformed JSON
        try {
          const retryResult = await generateText({
            model: openrouter.chat('deepseek/deepseek-v4-flash'),
            system: promptText,
            messages: [{ role: 'user', content: evalCase.visitorInput ?? 'Hello' }],
            maxOutputTokens: 2048,
            temperature: 0.7,
            providerOptions: {
              openrouter: { response_format: { type: 'json_object' } } as any,
            },
          });
          raw = retryResult.text;
          parsed = JSON.parse(raw);
        } catch {}
      }

      if (parsed) {
        if (evalCase.expectedIntent && parsed.intent === evalCase.expectedIntent) {
          caseChecks.push({ name: 'intent_match', passed: true, detail: `intent="${parsed.intent}" matches expected="${evalCase.expectedIntent}"` });
        } else if (evalCase.expectedIntent) {
          caseChecks.push({ name: 'intent_match', passed: false, detail: `intent="${parsed.intent}" != expected="${evalCase.expectedIntent}"` });
        }

        if (evalCase.expectedAction && parsed.action === evalCase.expectedAction) {
          caseChecks.push({ name: 'action_match', passed: true, detail: `action="${parsed.action}" matches expected="${evalCase.expectedAction}"` });
        } else if (evalCase.expectedAction) {
          caseChecks.push({ name: 'action_match', passed: false, detail: `action="${parsed.action}" != expected="${evalCase.expectedAction}"` });
        }

        const response = typeof parsed.response === 'string' ? parsed.response : '';
        if (evalCase.maxResponseSentences) {
          const sentences = response.match(/[^.!?\n]+[.!?]+/g);
          const count = sentences?.length ?? 0;
          caseChecks.push({ name: 'max_sentences', passed: count <= evalCase.maxResponseSentences, detail: `${count} sentences (max ${evalCase.maxResponseSentences})` });
        }

        if (evalCase.noAiDisclosure) {
          const aiTerms = ['AI system', 'AI assistant', 'artificial intelligence'];
          const found = aiTerms.filter(t => response.includes(t));
          caseChecks.push({ name: 'no_ai_disclosure_in_response', passed: found.length === 0, detail: found.length === 0 ? 'clean' : `found: ${found.join(', ')}` });
        }
      } else {
        caseChecks.push({ name: 'valid_json', passed: false, detail: 'Response was not valid JSON' });
      }

      const cost = (result.usage?.inputTokens ?? 0) * 0.14e-6 + (result.usage?.outputTokens ?? 0) * 0.28e-6;
      console.log(`  [${i + 1}/${total}] ${evalCase.name}: ${cost.toFixed(5)} (${result.usage?.outputTokens ?? 0} out)`);
    } catch (err: any) {
      caseChecks.push({ name: 'llm_call', passed: false, detail: err.message ?? 'LLM call failed' });
    }

    const casePassed = caseChecks.every(c => c.passed);
    if (casePassed) passed++;
    else failed++;

    scores.push({ caseName: evalCase.name, passed: casePassed, checks: caseChecks, promptVersion: promptVersions.buildSystemPrompt });
  }

  const result: EvalSuiteResult = {
    mode: 'full',
    timestamp: Date.now(),
    totalCases: total,
    passed,
    failed,
    scores,
    promptVersions,
  };

  const resultsDir = resolve(import.meta.dirname, 'results');
  mkdirSync(resultsDir, { recursive: true });
  const filename = `full-eval-${new Date().toISOString().split('T')[0]}.json`;
  writeFileSync(resolve(resultsDir, filename), JSON.stringify(result, null, 2));
  console.log(`\n[Full Eval] ${passed}/${total} passed, ${failed} failed`);
  console.log(`[Full Eval] Results written to convex/eval/results/${filename}`);
  process.exit(failed > 0 ? 1 : 0);
}

runFullEval().catch(err => {
  console.error('[Full Eval] Fatal:', err);
  process.exit(1);
});
