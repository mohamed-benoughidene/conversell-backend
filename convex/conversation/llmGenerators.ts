import { generateText } from 'ai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { startActiveObservation, updateActiveObservation } from '@langfuse/tracing';
import { reportErrorToSentry } from '../sentry';
import { parseCoTOutput } from './cotParser';
import { z } from 'zod';
import { getMatchingRules } from './prohibition';
import { classifyOutput } from '../outputClassifier';
import { parseAction } from '../stageMachine';

const TURN_SCHEMA = z.object({
  thought: z.string().optional().nullable().default(''),
  intent: z.enum(['buying_signal', 'neutral_browse', 'disqualifier']).optional().nullable().default(null),
  occupation: z.string().optional().nullable().default(null),
  action: z.enum(['prob_preference', 'prob_category', 'suggestion', 'objection_handle', 'topic_transition']).optional().nullable().default(null),
  products: z.array(z.object({
    id: z.union([z.string(), z.number()]).transform(v => String(v)),
    name: z.string(),
  })).optional().nullable().default(null),
  response: z.string(),
});

let _openrouter: ReturnType<typeof createOpenRouter> | null = null;

function getOpenRouter() {
  if (!_openrouter) {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) throw new Error('OPENROUTER_API_KEY environment variable is not set');
    _openrouter = createOpenRouter({
      apiKey,
      appName: 'Conversell',
    });
  }
  return _openrouter;
}

function calculateCost(result: { usage?: { inputTokens?: number; outputTokens?: number }; providerMetadata?: { openrouter?: { usage?: { cost?: number } } } }): number {
  const exactCost = result.providerMetadata?.openrouter?.usage?.cost;
  if (exactCost !== undefined) return exactCost;
  const inputTokens = result.usage?.inputTokens ?? 0;
  const outputTokens = result.usage?.outputTokens ?? 0;
  return (inputTokens * 0.14 + outputTokens * 0.28) / 1_000_000;
}

export function checkBudget(session: { totalCost?: number }, store: { sessionBudgetLimit?: number }): {
  budgetExhausted: boolean;
  budgetWarning: boolean;
  limit: number;
  current: number;
  remaining: number;
} {
  const rawLimit = store.sessionBudgetLimit;
  const limit = (typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit >= 0) ? rawLimit : 0.10;
  const current = (typeof session.totalCost === 'number' && Number.isFinite(session.totalCost)) ? session.totalCost : 0;
  const remaining = Math.max(0, limit - current);
  return {
    budgetExhausted: current >= limit,
    budgetWarning: current >= limit * 0.8,
    limit,
    current,
    remaining,
  };
}

export async function tracedGenerateText(
  systemPrompt: string,
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>,
  tracingContext?: { storeId: string; sessionId: string },
  options?: { abortSignal?: AbortSignal },
): Promise<Awaited<ReturnType<typeof generateText>>> {
  const doGenerate = async (): Promise<Awaited<ReturnType<typeof generateText>>> => {
    const maxRetries = 2;
    for (let i = 0; i <= maxRetries; i++) {
      try {
        return await generateText({
          model: getOpenRouter().chat('deepseek/deepseek-v4-flash', { usage: { include: true } }),
          system: systemPrompt,
          messages: historyMessages,
          maxOutputTokens: 2048,
          temperature: 0.7,
          abortSignal: options?.abortSignal,
          timeout: { totalMs: 45000, stepMs: 25000 },
          providerOptions: {
            openrouter: { response_format: { type: 'json_object' } } as any,
          },
        });
      } catch (err: any) {
        if (err?.name === 'AbortError' || i === maxRetries) throw err;
        const msg = (err?.message || '').toLowerCase();
        const isTransient = err?.status === 429 || err?.status === 503 || err?.code === 'ECONNRESET' || err?.code === 'ETIMEDOUT' || msg.includes('not in a state that permits close') || msg.includes('stream') || err?.name === 'TypeError';
        if (!isTransient) throw err;
        await new Promise(r => setTimeout(r, 1000 * Math.pow(2, i)));
      }
    }
    throw new Error('unreachable');
  };

  if (!tracingContext) return doGenerate();

  try {
    return await startActiveObservation('conversation', async () => {
      try {
        const result = await doGenerate();
        updateActiveObservation({
          output: result.text,
          usageDetails: {
            inputTokens: result.usage?.inputTokens ?? 0,
            outputTokens: result.usage?.outputTokens ?? 0,
          },
          metadata: {
            storeId: tracingContext.storeId,
            sessionId: tracingContext.sessionId,
            product: 'conversation',
          },
        }, { asType: 'generation' });
        return result;
      } catch (llmErr: any) {
        updateActiveObservation({
          level: 'ERROR',
          statusMessage: llmErr.message || 'LLM call failed',
          metadata: { errorType: llmErr.name || 'Unknown',
            storeId: tracingContext.storeId,
            sessionId: tracingContext.sessionId,
          },
        }, { asType: 'generation' });
        throw llmErr;
      }
    }, { asType: 'generation' });
  } catch (err: any) {
    const errorMeta = { functionName: 'conversation.generateText', storeId: tracingContext.storeId, sessionId: tracingContext.sessionId };
    reportErrorToSentry(err, { ...errorMeta, handled: true });
    return doGenerate();
  }
}

function jsonOrCoTParse(text: string): ReturnType<typeof parseCoTOutput> {
  try {
    const json = JSON.parse(text);
    const parsed = TURN_SCHEMA.parse(json);
    return {
      thought: parsed.thought ?? null,
      intent: parsed.intent ?? null,
      occupation: parsed.occupation ?? null,
      action: parsed.action ? parseAction(parsed.action) : null,
      productRefs: parsed.products?.map(p => ({ id: String(p.id), name: p.name })) ?? null,
      response: parsed.response,
    };
  } catch {
    // Try extracting response from partial JSON
    try {
      const json = JSON.parse(text);
      if (typeof json.response === 'string') {
        const action = typeof json.action === 'string' ? parseAction(json.action) : null;
        return {
          thought: json.thought ?? null,
          intent: typeof json.intent === 'string' ? (json.intent as any) : null,
          occupation: json.occupation ?? null,
          action,
          productRefs: null,
          response: json.response,
        };
      }
    } catch {}
    return parseCoTOutput(text);
  }
}

export async function generateWithProhibitionRetry(
  systemPrompt: string,
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>,
  tracingContext?: { storeId: string; sessionId: string },
  options?: { abortSignal?: AbortSignal },
): Promise<{ response: string; parsed: ReturnType<typeof parseCoTOutput>; cost: number; inputTokens: number; outputTokens: number }> {
  const generate = async (prompt: string) => {
    const result = await tracedGenerateText(prompt, historyMessages, tracingContext, options);
    return result;
  };

  let result = await generate(systemPrompt);
  let text = result.text;
  let parsed = jsonOrCoTParse(text);
  let response = parsed.response;
  const priceMap: string[] = [];
  const noPriceText = response.replace(/[\$€£¥]\d+\.\d+/g, m => { priceMap.push(m); return `__P${priceMap.length-1}__`; });
  const sentences = noPriceText.match(/[^.!?\n]+[.!?]+/g);
  if (sentences && sentences.length > 3) {
    response = sentences.slice(0, 3).join(' ').replace(/__P(\d+)__/g, (_, i) => priceMap[+i]);
  }

  let matchingRules = getMatchingRules(response);
  let outputViolations = classifyOutput(response);
  let prohibitionAttempts = 0;
  let lastText = text;

  while ((matchingRules.length > 0 || !outputViolations.passed) && prohibitionAttempts < 3) {
    prohibitionAttempts++;
    const remediationParts: string[] = matchingRules.map(r => r.remediation);
    if (!outputViolations.passed) {
      remediationParts.push(`REMINDER: The previous response contained a semantic violation: ${outputViolations.violations.join(', ')}. NEVER include such content.`);
    }
    const remediation = remediationParts.join('\n');

    result = await generate(systemPrompt + '\n\n' + remediation);
    lastText = result.text;
    parsed = jsonOrCoTParse(lastText);
    response = parsed.response;
    const retryPriceMap: string[] = [];
    const retryNoPrice = response.replace(/\$\d+\.\d+/g, m => { retryPriceMap.push(m); return `__P${retryPriceMap.length-1}__`; });
    const retrySentences = retryNoPrice.match(/[^.!?\n]+[.!?]+/g);
    if (retrySentences && retrySentences.length > 3) {
      response = retrySentences.slice(0, 3).join(' ').replace(/__P(\d+)__/g, (_, i) => retryPriceMap[+i]);
    }
    matchingRules = getMatchingRules(response);
    outputViolations = classifyOutput(response);
  }

  const cost = calculateCost(result);
  const inputTokens = result.usage?.inputTokens ?? 0;
  const outputTokens = result.usage?.outputTokens ?? 0;

  if (matchingRules.length > 0 || !outputViolations.passed) {
    response = parsed.response || lastText;
  }

  return { response, parsed, cost, inputTokens, outputTokens };
}

export async function generateWithStageCheck(
  systemPrompt: string,
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>,
  allowedActions: string[],
  tracingContext?: { storeId: string; sessionId: string },
  options?: { abortSignal?: AbortSignal },
): Promise<{ response: string; parsed: ReturnType<typeof parseCoTOutput>; cost: number; inputTokens: number; outputTokens: number }> {
  let prompt = systemPrompt;
  const maxRetries = 3;
  let lastResult: { response: string; parsed: ReturnType<typeof parseCoTOutput>; cost: number; inputTokens: number; outputTokens: number } | null = null;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const result = await generateWithProhibitionRetry(prompt, historyMessages, tracingContext, options);
    lastResult = result;
    if (result.parsed.action && allowedActions.includes(result.parsed.action)) {
      return result;
    }
    if (attempt < maxRetries - 1) {
      prompt += `\n\nIMPORTANT: Your action must be one of: [${allowedActions.join(', ')}]. Current stage only allows these actions.`;
    }
  }

  if (lastResult) {
    return {
      response: lastResult.response,
      parsed: { ...lastResult.parsed, action: (allowedActions[0] || null) as any },
      cost: lastResult.cost,
      inputTokens: lastResult.inputTokens,
      outputTokens: lastResult.outputTokens,
    };
  }
  return {
    response: "Let me check what options we have for you.",
    parsed: { thought: null, intent: null, occupation: null, action: allowedActions[0] || null } as any,
    cost: 0,
    inputTokens: 0,
    outputTokens: 0,
  };
}

export async function detectLanguage(message: string): Promise<string> {
  try {
    const result = await generateText({
      model: getOpenRouter().chat('deepseek/deepseek-v4-flash', { usage: { include: true } }),
      system: 'Detect the language of the following text. Respond with ONLY the ISO 639-1 code (e.g., "en", "es", "fr", "de", "ja"). If you cannot determine the language or it\'s mixed, respond with "en".',
      prompt: `Text: "${message}"`,
      maxOutputTokens: 10,
      temperature: 0,
    });
    return result.text.trim().toLowerCase().slice(0, 2);
  } catch {
    return 'en';
  }
}
