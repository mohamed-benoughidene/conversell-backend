import { z } from 'zod';
import { parseAction } from '../stageMachine';

import type { ParsedTurn, ProductRef } from './types';

const VALID_INTENTS = new Set(['buying_signal', 'neutral_browse', 'disqualifier']);

function parseIntent(raw: string | undefined): ParsedTurn['intent'] {
  if (!raw) return null;
  const trimmed = raw.trim();
  return VALID_INTENTS.has(trimmed) ? trimmed as ParsedTurn['intent'] : null;
}

function parseProductsJson(json: string | undefined): ProductRef[] | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter(p => p.id && p.name).map(p => ({
        id: String(p.id),
        name: p.name as string,
      }));
    }
  } catch {
    return null;
  }
  return null;
}

export const CoTOutputSchema = z.object({
  thought: z.string(),
  intent: z.enum(['buying_signal', 'neutral_browse', 'disqualifier']),
  occupation: z.string().nullable(),
  action: z.enum(['prob_preference', 'prob_category', 'suggestion', 'objection_handle', 'topic_transition']),
  persona: z.enum(['active', 'neutral', 'passive']),
  decisionStyle: z.enum(['rational', 'dependent', 'intuitive']),
  response: z.string(),
});

export type CoTOutput = z.infer<typeof CoTOutputSchema>;

export function parseCoTOutput(raw: string): ParsedTurn {
  const regex = /Thought:\s*(.*?)\nIntent:\s*(.*?)\n(?:Occupation:\s*(.*?)\n)?(?:Action:\s*(.*?)\n)?(?:Products:\s*(\[[\s\S]*?\])\n)?Response:\s*(.*)/s;
  const match = raw.match(regex);
  if (!match) {
    return { thought: null, intent: null, occupation: null, action: null, response: raw.trim(), productRefs: null };
  }
  return {
    thought: match[1].trim(),
    intent: parseIntent(match[2]),
    occupation: match[3]?.trim() || null,
    action: parseAction(match[4]),
    productRefs: parseProductsJson(match[5]),
    response: match[6].trim(),
  };
}

export function coToParsedTurn(output: CoTOutput): ParsedTurn {
  return {
    thought: output.thought,
    intent: output.intent,
    occupation: output.occupation,
    action: parseAction(output.action),
    response: output.response,
  };
}
