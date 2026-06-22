import { v } from 'convex/values';
import { httpAction, action, internalAction } from './_generated/server';
import { api, internal } from './_generated/api';
import { injectRAGContext } from './rag/injector';
import { getReflectionInstructions } from './rag/reflection';
import { getCurrentStage, getAllowedActionsForStage, advanceStage, checkStageRegressionLoop } from './stageMachine';
import type { LeadScore } from './leadScoring';
import { calculateLeadScore, calculateNeedClarity, calculateBudgetFit, calculateTimelineUrgency, calculateAuthorityLevel, calculateEngagementScore, classifyLeadScore, LEAD_SCORE_DEFAULTS, shouldPersuade, type PersuasionGateInput } from './leadScoring';
import { resolveProductContext as resolveProductCtx } from './catalog';
import { rateLimiter } from './rateLimiter';
import { extractFactualClaims } from './policyCheck';
import { reportErrorToSentry } from './sentry';

import type { VisitorState, SessionMessage } from './conversation/types';
import { parseCoTOutput } from './conversation/cotParser';
import { enforceProhibitions } from './conversation/prohibition';

import { tracedGenerateText } from './conversation/llmGenerators';
import { generateWithProhibitionRetry } from './conversation/llmGenerators';
import { generateWithStageCheck } from './conversation/llmGenerators';
import { detectLanguage } from './conversation/llmGenerators';
import { checkBudget } from './conversation/llmGenerators';
import { preClassifyPersona } from './conversation/visitorClassification';
import { preClassifyDecisionStyle } from './conversation/visitorClassification';
import { selectPersuasionTechniques } from './conversation/persuasion';
import { validateTechniques } from './conversation/persuasion';
import type { TechniqueName } from './conversation/persuasion';
import { TECHNIQUE_INSTRUCTIONS } from './conversation/persuasion';
import { currencyCodeToSymbol } from './lib/currency';
import { resolveFeatures } from './lib/featureGates';
import { buildSystemPrompt } from './conversation/promptBuilder';
import { buildMessages } from './conversation/promptBuilder';
import { truncateMessage } from './conversation/promptBuilder';
import { buildProbePrompt } from './conversation/promptBuilder';
import { withCors } from './conversation/httpUtils';
import { createTextStreamResponse } from './conversation/httpUtils';
import { resolveProductRefs } from './productCards';
import { runExclusions } from './conversation/probeExclusions';
import { getConsentNotice } from './consent';
import { calculateSignalScore } from './conversation/signalScoring';

import { storeLeadScore, storeMessage, storeProbeMessage, clearPersuasionDisabled, setPersuasionDisabled, saveAgentTurn } from './conversation/conversationDb';
export { storeLeadScore, storeMessage, storeProbeMessage, clearPersuasionDisabled, setPersuasionDisabled, saveAgentTurn };

export { CoTOutputSchema } from './conversation/cotParser';
export type { CoTOutput } from './conversation/cotParser';
export { parseCoTOutput, coToParsedTurn } from './conversation/cotParser';
export { enforceProhibitions } from './conversation/prohibition';
export { preClassifyPersona, preClassifyDecisionStyle } from './conversation/visitorClassification';
export { selectPersuasionTechniques, validateTechniques } from './conversation/persuasion';
export type { TechniqueName, VisitorState } from './conversation/persuasion';
export { TECHNIQUE_INSTRUCTIONS } from './conversation/persuasion';
export { buildSystemPrompt, buildMessages, truncateMessage, buildProbePrompt } from './conversation/promptBuilder';
export { checkFirstVisit, checkReturningCustomer, checkShortVisit, checkPowerBrowsing, checkPriorDismissal, checkActiveResearch, checkPriorProbeRejection, checkRapidCrossCategory, runExclusions } from './conversation/probeExclusions';
export { calculateSignalScore, hasPriorEngagement, getEngagementDuration } from './conversation/signalScoring';

async function generateFollowUp(
  allMessages: Array<{ role: string; content: string }>,
  storeId: string,
  sessionId: string,
): Promise<Record<string, string> | undefined> {
  const FU_TIMEOUT = 5000;
  try {
    const followUpPrompt = `Generate exactly 3 follow-up questions the visitor might ask next based on this conversation. Return ONLY a JSON array of strings — no markdown, no code fences, no explanation. Do NOT include prices, guarantees, or personal data requests.`;
    const followUpMessages = [{ role: 'user' as const, content: `Conversation history:\n${allMessages.map(m => `${m.role}: ${m.content}`).join('\n')}\n\nGenerate the follow-up questions.` }];
    const followUpResult = await Promise.race([
      tracedGenerateText(followUpPrompt, followUpMessages, { storeId, sessionId }),
      new Promise<Awaited<ReturnType<typeof tracedGenerateText>>>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), FU_TIMEOUT)
      ),
    ]);
    const extracted = extractJsonArray(followUpResult.text);
    console.log(`[FollowUp] LLM returned (${followUpResult.text.length} chars):`, followUpResult.text.slice(0, 200));
    if (extracted) {
      console.log(`[FollowUp] Extracted ${extracted.length} items:`, extracted);
      const filtered = extracted.filter(q => {
        if (typeof q !== 'string') return false;
        return enforceProhibitions(q).passed;
      }).slice(0, 3);
      console.log(`[FollowUp] After filter: ${filtered.length} items:`, filtered);
      if (filtered.length > 0) {
        return { 'X-FollowUp-Questions': JSON.stringify(filtered) };
      }
    } else {
      console.log(`[FollowUp] extractJsonArray returned null for:`, followUpResult.text.slice(0, 300));
    }
  } catch (e) {
    if (e instanceof Error) {
      console.error(`[FollowUp] ${e.message === 'timeout' ? 'timed out after 5s' : e.message}`);
    }
  }
}

function extractJsonArray(text: string): string[] | null {
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  const fenceMatch = text.match(/```(?:json)?\s*\n?(\[[\s\S]*?\])\n?\s*```/);
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1]);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  const bracketMatch = text.match(/\[([\s\S]*?)\]/);
  if (bracketMatch) {
    try {
      const parsed = JSON.parse(bracketMatch[0]);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return null;
}

const BUDGET_EXHAUSTED_MESSAGE = "I've reached my conversation limit for this visit. Feel free to browse the store or reach out to the store owner directly.";

const L3_HANDOFF_MESSAGE = "I couldn't fully answer that. Leave your email and the store owner will follow up directly.";

const L2_FALLBACK_MESSAGE = "Sorry, having a slow connection. Please leave your email and we'll get back to you.";

// --- Pure logic helpers (extracted for testability) ---

export function validateSessionInput(sessionId: unknown, message: unknown): { valid: true } | { valid: false; status: number; body: string } {
  if (!sessionId || !message || typeof message !== 'string' || !message.trim()) {
    return { valid: false, status: 200, body: "Take your time - let me know what you're looking for." };
  }
  return { valid: true };
}

export function checkMessageLimit(messages: { length: number }): { limited: true; message: string } | { limited: false } {
  if (messages.length >= 50) {
    return { limited: true, message: "Thanks for the conversation! I've enjoyed helping you. If you need anything else, feel free to start a new chat." };
  }
  return { limited: false };
}

export function hasBuyingSignal(message: string): boolean {
  return /\b(buy|purchase|get|order|want|need|looking for|interested in|price|cost|how much|shipping|delivery|size|color|model|product|this one|that one)\b/i.test(message) || /\?/.test(message);
}

export function isPersuasionRejection(message: string): boolean {
  return /\b(stop trying to sell|stop selling|just answer (my question|the question)|don't (try to|)sell|quit selling|not interested in buying|leave me alone|just answer questions|stop showing me|don't help me|stop trying to help|don't assist me|you're not listening|you're not helpful|stop persuading me|no persuasion|i don't want persuasion|i opted out of persuasion|upsell|no selling|persuasion is not welcome|stop pitching me|stop recommending|enough with the sales pitch|i('m| am) not a customer|just browsing leave me alone|no upsells|don't (try to )?upsell me|i don't want recommendations|stop pushing products|not looking for anything|i said no|stop bothering me|don't recommend anything)\b/i.test(message) || /\b(?:don'?t\s+(?:want|need|like)\s+(?:to\s+be\s+)?sold|not\s+(?:here|looking|interested)\s+to\s+buy|just\s+(?:answer|help|tell|give|looking|browsing)|sales\s+pitch|refuse\s+(?:\w+\s+)?(?:recommendations?|suggestions?|offers?)|salesperson|stop.*sales.*talk|don'?t?\s+recommend|don'?t?\s+suggest|i\s+told\s+you\s+no|no\s+thanks|i\s+can\s+decide|i\s+do\s+not\s+need)\b/i.test(message);
}

export function classifyUncertainty(response: string, ragContextData: { empty?: boolean; chunks?: Array<{ similarity?: number }> } | null | undefined): { uncertaintyReasons: string[]; hasUncertainty: boolean } {
  const reasons: string[] = [];
  const UNCERTAINTY_KEYWORDS = [
    "i'm not sure", "i don't know", "i'm not certain",
    "let me connect you", "i can't answer that",
  ];
  const responseLower = response.toLowerCase();
  for (const kw of UNCERTAINTY_KEYWORDS) {
    if (responseLower.includes(kw)) {
      reasons.push('keyword_match');
      break;
    }
  }
  if (ragContextData?.empty === true || ragContextData?.chunks?.length === 0) {
    reasons.push('self_reflection');
  }
  if (ragContextData?.chunks && ragContextData.chunks.length > 0) {
    const maxSim = Math.max(...ragContextData.chunks.map(c => c.similarity ?? 0));
    if (maxSim < 0.85) {
      reasons.push('low_rag_similarity');
    }
  }
  return { uncertaintyReasons: reasons, hasUncertainty: reasons.length > 0 };
}

export function checkIgnoredAgentCount(messages: Array<{ role: string; timestamp: number }>): number {
  return messages.filter(
    (m) => m.role === 'agent' && !messages.some(
      (n) => n.role === 'visitor' && n.timestamp > m.timestamp
    )
  ).length;
}

export function countMalformedMessages(messages: Array<{ role: string; thought?: unknown }>): number {
  return messages.filter(
    (m) => m.role === 'agent' && !m.thought,
  ).length;
}

export function getFallbackMessage(level: 'budget_exhausted' | 'l3_handoff' | 'l2_fallback'): string {
  if (level === 'budget_exhausted') return BUDGET_EXHAUSTED_MESSAGE;
  if (level === 'l3_handoff') return L3_HANDOFF_MESSAGE;
  return L2_FALLBACK_MESSAGE;
}

export const sendMessage = httpAction(async (ctx, request) => {
  if (request.method === 'OPTIONS') {
    return withCors(new Response(null, { status: 204 }), request);
  }

  try {
    const { sessionId, message, pageUrl } = (await request.json()) as {
      sessionId: string;
      message: string;
      pageUrl: string;
    };

  const inputValidation = validateSessionInput(sessionId, message);
  if (!inputValidation.valid) {
    return withCors(new Response(inputValidation.body, {
      status: inputValidation.status,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    }), request);
  }

  const session = await ctx.runQuery(internal.sessions.getSessionInternal, { sessionId });
  if (!session) {
    return withCors(new Response(JSON.stringify({ error: 'Invalid request' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    }), request);
  }

  const { state, messages: sessionMessages, storeId, visitorCookie } = session;

  const limitCheck = checkMessageLimit(sessionMessages);
  if (limitCheck.limited) {
    return withCors(new Response(limitCheck.message, {
      status: 429,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    }), request);
  }

  const truncatedMessage = truncateMessage(message.trim());

  const piiResult = await ctx.runAction(api.piiMask.maskPII, { text: truncatedMessage });
  const llmInput = piiResult.maskedText;
  const piiMap = piiResult.piiMap;

  const store = await ctx.runQuery(internal.stores.getForSync, { storeId });
  let storeName = 'the store';
  let currencySymbol = '$';
  try {
    if (store?.wpSiteUrl) storeName = new URL(store.wpSiteUrl).hostname;
    if (store?.currency) currencySymbol = currencyCodeToSymbol(store.currency);
  } catch {
    storeName = 'the store';
  }
  if (!store) {
    return withCors(new Response(JSON.stringify({ error: 'Store not found' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    }), request);
  }

  const storeTier = (store as any).subscriptionTier;
  const storeSubStatus = (store as any).subscriptionStatus;
  const features = storeTier
    ? resolveFeatures(storeTier, storeSubStatus ?? 'active', (store as any).subscriptionPeriodEnd, (store as any).trialEnd)
    : null;

  const productContext = await resolveProductCtx(ctx, storeId, pageUrl, storeName);

  let personaTone: string | undefined;
  let personaResponseLength: string | undefined;
  let variantOverride: string | undefined;
  try {
    const settings = await ctx.runQuery(api.storeSettings.get, { storeId });
    if (settings) {
      personaTone = settings.personaTone;
      personaResponseLength = settings.personaResponseLength;
    }
  } catch (e: any) {
    console.warn('[Settings] Failed to fetch store settings:', e?.message);
  }

  try {
    const assignment = await ctx.runQuery(internal.abTesting.getVariantAssignment, { sessionId });
    if (assignment) {
      const test = await ctx.runQuery(internal.abTesting.getTestById, { testId: assignment.testId });
      if (test && test.status === 'active') {
        const config = assignment.variant === 'A' ? test.variantA : test.variantB;
        variantOverride = config.systemPromptOverride;
      }
    }
  } catch (e: any) {
    console.warn('[AB Test] Failed to fetch variant assignment:', e?.message);
  }

  const detectedLanguage = await detectLanguage(truncatedMessage);

  const allowedLanguages = await ctx.runQuery(internal.stores.getAllowedLanguages, { storeId });
  const languageAllowed = allowedLanguages.includes(detectedLanguage);

  let memoryContext: string | undefined;
  try {
    const memories = await ctx.runQuery(internal.memories.getMemories, {
      storeId,
      visitorCookie: visitorCookie || sessionId,
    });
    if (memories && memories.length > 0) {
      memoryContext = 'PREVIOUS VISITOR MEMORIES:\n' + memories
        .map((m: { content: string; source: string; timestamp: number }) =>
          `- [${m.source}] (${new Date(m.timestamp).toISOString()}): ${m.content}`
        )
        .join('\n');
    }
  } catch (e: any) {
    console.warn('[Memories] Failed to fetch memories:', e?.message);
  }

  const rateLimitCheck = await rateLimiter.check(ctx, 'sendMessage', { key: `sendMessage:${storeId}`, throws: false });
  if (!rateLimitCheck.ok) {
    const retryAfter = Math.ceil((rateLimitCheck.retryAfter ?? 1000) / 1000);
    return withCors(new Response("Please wait a moment", {
      status: 429,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': String(retryAfter) },
    }), request);
  }
  await rateLimiter.limit(ctx, 'sendMessage', { key: `sendMessage:${storeId}`, throws: false });

  if (session.circuitOpen === true) {
    reportErrorToSentry(new Error('Circuit open - L3 fallback'), {
      functionName: 'conversation.sendMessage',
      storeId,
      sessionId,
      handled: true,
      fallbackLevel: 'L3',
    });
    return withCors(createTextStreamResponse(L3_HANDOFF_MESSAGE), request);
  }

  const budgetState = checkBudget(session as any, store as any);
  const complexityReduced = budgetState.budgetWarning && !budgetState.budgetExhausted;
  if (complexityReduced) {
    console.warn(`[Budget] Session ${sessionId} at ${(budgetState.current / budgetState.limit * 100).toFixed(0)}% of budget ($${budgetState.limit}) — reducing complexity`);
  }
  if (budgetState.budgetExhausted) {
    await ctx.runMutation(internal.conversation.storeMessage, {
      sessionId,
      message: {
        role: 'visitor',
        content: truncatedMessage,
        timestamp: Date.now(),
      },
    });
    await ctx.runMutation(internal.conversation.storeMessage, {
      sessionId,
      message: {
        role: 'agent',
        content: BUDGET_EXHAUSTED_MESSAGE,
        timestamp: Date.now(),
      },
    });
    return withCors(createTextStreamResponse(BUDGET_EXHAUSTED_MESSAGE), request);
  }

  const isFirstVisitorMessage = !sessionMessages.some((m: SessionMessage) => m.role === 'visitor');

  let persuasionDisabled = (session as any).persuasionDisabled === true;
  const detectedBuyingSignal = hasBuyingSignal(truncatedMessage);
  if (persuasionDisabled && detectedBuyingSignal) {
    await ctx.runMutation(internal.conversation.clearPersuasionDisabled, { sessionId });
    persuasionDisabled = false;
  }

  const detectedPersuasionRejection = isPersuasionRejection(truncatedMessage);
  if (detectedPersuasionRejection) {
    await ctx.runMutation(internal.conversation.setPersuasionDisabled, { sessionId });
    persuasionDisabled = true;
  }

  const preClassifiedPersona = preClassifyPersona(truncatedMessage);
  const preClassifiedDecisionStyle = preClassifyDecisionStyle(truncatedMessage);

  const personaPromptHint = `Pre-classified persona: ${preClassifiedPersona} (${truncatedMessage.split(/\s+/).length} words, ${(truncatedMessage.match(/\?/g) || []).length} questions)`;
  const decisionStyleHint = `Decision style hint: ${preClassifiedDecisionStyle}`;

  const recentPersonas = sessionMessages
    .filter((m: SessionMessage) => m.role === 'visitor')
    .slice(-3)
    .map((m: SessionMessage) => (m as any).persona)
    .filter(Boolean);
  const uniquePersonas = new Set(recentPersonas);
  const personaOscillation = recentPersonas.length >= 3 && uniquePersonas.size >= 2;

  const leadScoreBefore = calculateLeadScore([
    ...sessionMessages,
    { role: 'visitor' as const, content: truncatedMessage },
  ]);

  const malformedCount = countMalformedMessages(sessionMessages);

  // Check monthly limit BEFORE LLM generation
  const limitResult = await ctx.runMutation(internal.polar.checkAndIncrementConversationCount, { storeId });
  if (limitResult.overLimit || !limitResult.allowed) {
    await ctx.runMutation(internal.conversation.storeMessage, {
      sessionId,
      message: {
        role: 'visitor',
        content: truncatedMessage,
        timestamp: Date.now(),
      },
    });
    return withCors(createTextStreamResponse(BUDGET_EXHAUSTED_MESSAGE), request);
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (malformedCount >= 3) {
        return withCors(new Response("I'm having trouble processing your request. Let me look into that for you.", {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }), request);
      }

      const historyTruncated = sessionMessages.length > 10;

      const currentStage = getCurrentStage(session);
      const allowedActions = getAllowedActionsForStage(currentStage);

      const lastVisitorMsg = [...sessionMessages].reverse().find((m: SessionMessage) => m.role === 'visitor');
      const currentPersona = (lastVisitorMsg as any)?.persona || preClassifiedPersona;

      let selectedTechniqueNames: TechniqueName[] = [];
      const persuasionGate: PersuasionGateInput = {
        leadScore: leadScoreBefore,
        stage: currentStage,
        persuasionDisabled,
      };
      if (shouldPersuade(persuasionGate)) {
        const lastAgentMsg = [...sessionMessages].reverse().find((m: SessionMessage) => m.role === 'agent');
        const currentOccupation = (lastAgentMsg as any)?.occupation || null;
        const visitorState: VisitorState = {
          persona: preClassifiedPersona,
          decisionStyle: preClassifiedDecisionStyle,
          isPriceSensitive: /\b(expensive|cheap|price|cost|budget|affordable|overpriced|worth\s+the\s+money)\b/i.test(truncatedMessage),
          isComparing: /\b(compare|difference|vs|versus|better|another|alternative)\b/i.test(truncatedMessage),
          isUncertainQuality: /\b(durable|quality|warranty|reliable|review|rating|how\s+is|is\s+this\s+good|worth\s+it)\b/i.test(truncatedMessage),
          needsToThink: /\b(think|consider|maybe|perhaps|later|decide|think\s+about\s+it|not\s+sure)\b/i.test(truncatedMessage),
          isDisqualified: currentStage === 'disqualified' || classifyLeadScore(leadScoreBefore) === 'cold',
          occupation: currentOccupation,
        };
        const rawTechniques = selectPersuasionTechniques(visitorState);
        const productStock = productContext.product ? (productContext.product as any).stockQuantity : undefined;
        const hasReviews = productContext.product ? ((productContext.product as any).ratingCount ?? 0) > 0 : undefined;
        selectedTechniqueNames = validateTechniques(rawTechniques, productStock, hasReviews);
        if (features) {
          selectedTechniqueNames = selectedTechniqueNames.filter(t => features.persuasionTechniques.includes(t));
        }
      }

      const techniqueInstructions = selectedTechniqueNames.length > 0
        ? selectedTechniqueNames.map(t => TECHNIQUE_INSTRUCTIONS[t])
        : undefined;

      const mentionedProducts: Array<{ name: string; price: string; description?: string; attributes?: Array<{ name: string; options: string[] }>; stockStatus: string }> = [];
      try {
        const publishedProducts = await ctx.runQuery(internal.products.getPublishedByStore, { storeId });
        const msgLower = truncatedMessage.toLowerCase();
        for (const p of publishedProducts) {
          if (p.price === '0' || p.price === '0.00') continue;
          if (msgLower.includes(p.name.toLowerCase())) {
            mentionedProducts.push(p);
          }
        }
  } catch (err) {
    console.warn('[Products] Failed to fetch published products:', err);
  }

      let productInfoContext: string | undefined;
      if (mentionedProducts.length > 0) {
        productInfoContext = 'RESOLVED PRODUCT INFO:\n';
        for (const p of mentionedProducts) {
          const attrs = (p.attributes || []).map((a: any) => `${a.name}: ${(a.options || []).join(', ')}`).join('; ');
          productInfoContext += `- ${p.name} (${currencySymbol}${p.price}, ${p.stockStatus}${attrs ? `) — ${attrs}` : ')'}\n`;
          if (p.description) {
            const desc = p.description.replace(/<[^>]+>/g, '').slice(0, 200);
            productInfoContext += `  Description: ${desc}\n`;
          }
        }
      }

      const memoryContextStr = memoryContext || '';
      const effectiveResponseLength = complexityReduced ? 'short' : personaResponseLength;
      const systemPrompt = buildSystemPrompt(
        storeName, productContext, detectedLanguage, languageAllowed,
        historyTruncated, productInfoContext, currentStage,
        personaPromptHint, decisionStyleHint, personaOscillation,
        currentPersona, techniqueInstructions, memoryContextStr,
        currencySymbol, personaTone, effectiveResponseLength,
      );
      const historyMessages = buildMessages(sessionMessages, llmInput);

      let ragContextXml = "";
      let reflectionInstr = "";
      let ragContextData: any = null;
      if (!complexityReduced) {
        try {
          ragContextData = await ctx.runAction(internal.rag.coordinator.retrieveContext, {
            query: llmInput,
            storeId,
            sessionId,
          });
          ragContextXml = injectRAGContext(ragContextData);
          reflectionInstr = getReflectionInstructions(ragContextData);
        } catch (e: any) {
          console.warn(`[RAG] Retrieval failed: ${e.message}`);
        }
      }

      if (!ragContextXml) {
        try {
          const allProducts = await ctx.runQuery(internal.products.getPublishedByStore, { storeId });
          if (allProducts && allProducts.length > 0) {
            let catalogText = '\n\nAVAILABLE PRODUCTS:\n';
            const grouped: Record<string, typeof allProducts> = {};
            for (const p of allProducts) {
              const catName = p.categories?.[0]?.name || 'General';
              if (!grouped[catName]) grouped[catName] = [];
              if (grouped[catName].length < 50) grouped[catName].push(p);
            }
            for (const [category, items] of Object.entries(grouped)) {
                catalogText += `\n${category}:\n`;
              for (const p of items) {
                if (p.price === '0' || p.price === '0.00') continue;
                catalogText += `- ${p.name} (${currencySymbol}${p.price}, ${p.stockStatus === 'instock' ? 'In Stock' : p.stockStatus}) [ID: ${p.woocommerceId}]\n`;
              }
            }
            ragContextXml = catalogText;
            reflectionInstr = 'Use the available products listed above to answer the visitor. Only mention products that are actually in the list.\n\nREMINDER: Your response MUST be valid JSON matching the OUTPUT FORMAT described above.';
          }
        } catch (e: any) {
          console.warn(`[Catalog] Fallback failed: ${e.message}`);
        }
      }

      const variantPrompt = variantOverride
        ? `\n\nA/B TEST VARIANT INSTRUCTIONS:\n${variantOverride}`
        : '';
      const finalSystemPrompt = (ragContextXml
        ? systemPrompt + "\n\n" + ragContextXml + "\n\n" + reflectionInstr
        : systemPrompt + "\n\nREMINDER: Your response MUST be valid JSON matching the OUTPUT FORMAT described above.") + variantPrompt;

      const tracingContext = { storeId, sessionId };
      const result = allowedActions.length > 0
        ? await generateWithStageCheck(finalSystemPrompt, historyMessages, allowedActions, tracingContext)
        : await generateWithProhibitionRetry(finalSystemPrompt, historyMessages, tracingContext);
      if (!result) {
        throw new Error('LLM generation aborted after 10s timeout');
      }

        const { response, parsed, cost } = result;

        let productCards: import('./productCards').ProductCard[] = [];
        let productCardsHeader: Record<string, string> | undefined;
        if (parsed.productRefs && parsed.productRefs.length > 0) {
          try {
            const resolved = await resolveProductRefs(parsed.productRefs, storeId, ctx, currencySymbol);
            productCards = resolved.cards;
            if (resolved.fallbackToIdFetch && resolved.fallbackProductIds) {
              productCardsHeader = {
                'X-Product-Cards': JSON.stringify({
                  mode: 'fetch',
                  productIds: resolved.fallbackProductIds,
                  currencySymbol,
                }),
              };
            } else if (productCards.length > 0) {
              productCardsHeader = { 'X-Product-Cards': JSON.stringify(productCards) };
            }
          } catch (e: any) {
            console.warn('[ProductCards] Failed to resolve product refs:', e?.message);
          }
        }

        if ((!parsed.productRefs || parsed.productRefs.length === 0) && mentionedProducts.length > 0) {
          try {
            const fallbackRefs = mentionedProducts.map(p => ({ id: '', name: p.name }));
            const resolved = await resolveProductRefs(fallbackRefs, storeId, ctx, currencySymbol);
            productCards = resolved.cards;
            if (resolved.fallbackToIdFetch && resolved.fallbackProductIds) {
              productCardsHeader = {
                'X-Product-Cards': JSON.stringify({
                  mode: 'fetch',
                  productIds: resolved.fallbackProductIds,
                  currencySymbol,
                }),
              };
            } else if (productCards.length > 0) {
              productCardsHeader = { 'X-Product-Cards': JSON.stringify(productCards) };
            }
          } catch (e: any) {
            console.warn('[ProductCards] Fallback via mentionedProducts failed:', e?.message);
          }
        }

        if (!productCardsHeader && (!parsed.productRefs || parsed.productRefs.length === 0)) {
          try {
            const allProds = await ctx.runQuery(internal.products.getPublishedByStore, { storeId });
            const responseLower = response.toLowerCase();
            const responseMatched = allProds.filter((p: any) => {
              if (p.price === '0' || p.price === '0.00') return false;
              return responseLower.includes(p.name.toLowerCase());
            });
            if (responseMatched.length > 0) {
              const fallbackRefs = responseMatched.map((p: any) => ({ id: String(p.woocommerceId), name: p.name }));
              const resolved = await resolveProductRefs(fallbackRefs, storeId, ctx, currencySymbol);
              if (resolved.cards.length > 0) {
                productCards = resolved.cards;
                productCardsHeader = { 'X-Product-Cards': JSON.stringify(productCards) };
              }
            }
          } catch (e: any) {
            console.warn('[ProductCards] Response-text fallback failed:', e?.message);
          }
        }

        const { uncertaintyReasons, hasUncertainty } = classifyUncertainty(response, ragContextData);

        const ragChunks = ragContextData?.chunks?.map((c: any) => ({
          content: c.content || '',
          similarity: c.similarity ?? 0,
          contentType: c.contentType || 'unknown',
        })) || undefined;

        await ctx.runMutation(internal.conversation.storeMessage, {
          sessionId,
          message: {
            role: 'visitor',
            content: llmInput,
            persona: preClassifiedPersona,
            decisionStyle: preClassifiedDecisionStyle,
            language: detectedLanguage,
            originalContent: message.trim(),
            timestamp: Date.now(),
          },
        });

        if (cost > 0) {
          const currentCost = (session as any).totalCost ?? 0;
          await ctx.runMutation(internal.sessions.updateSessionCost, {
            sessionId,
            totalCost: currentCost + cost,
          });
        }

        const policyResult = enforceProhibitions(response);

        try {
          const factualClaims = extractFactualClaims(response);
          if (factualClaims.length > 0) {
            const similarityResult = await ctx.runAction(internal.policyCheck.verifyClaimAgainstCatalog, {
              claims: factualClaims,
              storeId,
            });
            if (!similarityResult.passed) {
              console.warn(`[PolicyCheck] Fabricated claims detected: ${similarityResult.flaggedClaims.join(' | ')}`);
            }
          }
        } catch (e: any) {
          console.warn(`[PolicyCheck] Similarity check error: ${e.message}`);
        }

        const nextStage = advanceStage(currentStage, parsed.intent, parsed.action, { total: leadScoreBefore });
        const stageHistory = (session as any)?.stageHistory || [];
        const regressionCheck = parsed.intent === 'buying_signal'
          ? { blocked: false, count: 0 }
          : checkStageRegressionLoop(stageHistory, nextStage);

        if (parsed.intent === 'disqualifier') {
          await ctx.runMutation(internal.conversation.storeMessage, {
            sessionId,
            message: {
              role: 'agent',
              content: "I understand. Thanks for your time! Feel free to reach out if you change your mind.",
              intent: 'disqualifier',
              language: detectedLanguage,
              timestamp: Date.now(),
            },
          });
          await ctx.runMutation(api.sessions.setState, { sessionId, newState: 'dismissed' });
          await ctx.runMutation(internal.sessions.updateStage, { sessionId, currentStage: 'disqualified' });
          return withCors(new Response("I understand. Thanks for your time! Feel free to reach out if you change your mind.", {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          }), request);
        }

        if (regressionCheck.blocked) {
          await ctx.runMutation(internal.conversation.storeMessage, {
            sessionId,
            message: { role: 'agent', content: "Sorry, I got a bit confused there. Let me reset - what product are you looking at?", timestamp: Date.now() },
          });
          await ctx.runMutation(internal.sessions.updateStage, { sessionId, stageHistory: [] });
          return withCors(new Response("Sorry, I got a bit confused there. Let me reset - what product are you looking at?", {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          }), request);
        }

        const ignoredAgentCount = checkIgnoredAgentCount(sessionMessages);
        if (ignoredAgentCount >= 2) {
          await ctx.runMutation(api.sessions.setState, { sessionId, newState: 'dismissed' });
          return withCors(new Response("I'll leave you to it. Feel free to start a new chat if you need anything.", {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          }), request);
        }

        const allMessages = [
          ...sessionMessages,
          { role: 'visitor' as const, content: truncatedMessage },
          { role: 'agent' as const, content: response },
        ];
        let finalLeadScore: LeadScore;
        try {
          const score = calculateLeadScore(allMessages);
          const classification = classifyLeadScore(score);
          finalLeadScore = {
            total: score,
            needClarity: calculateNeedClarity(allMessages),
            budgetFit: calculateBudgetFit(allMessages),
            timelineUrgency: calculateTimelineUrgency(allMessages),
            authorityLevel: calculateAuthorityLevel(allMessages),
            engagementScore: calculateEngagementScore(allMessages),
            classification,
          };
        } catch {
          finalLeadScore = LEAD_SCORE_DEFAULTS;
        }

        await ctx.runMutation(internal.conversation.saveAgentTurn, {
          sessionId,
          message: {
            role: 'agent',
            content: response,
            ...(parsed.thought ? { thought: parsed.thought } : {}),
            ...(parsed.intent ? { intent: parsed.intent } : {}),
            ...(parsed.action ? { action: parsed.action } : {}),
            ...(currentStage ? { qualificationStage: currentStage } : {}),
            ...(selectedTechniqueNames.length > 0 ? { persuasionTechnique: selectedTechniqueNames } : {}),
            language: detectedLanguage,
            policyCheck: { passed: policyResult.passed, violations: policyResult.violations },
            timestamp: Date.now(),
            ...(hasUncertainty ? { uncertaintyReasons, hasUncertainty } : {}),
            ...(ragChunks ? { ragChunks } : {}),
            ...(productCards.length > 0 ? { productCards } : {}),
          },
          ...(nextStage !== currentStage && nextStage !== 'disqualified' ? { currentStage: nextStage } : {}),
          stageHistory: [...stageHistory, nextStage].slice(-10),
          leadScore: finalLeadScore,
        });

        if (isFirstVisitorMessage) {
          await ctx.runMutation(internal.webhooks.recordSendRequest, { sessionId });
        }

        if (state === 'idle' || state === 'probing' || state === 'paused' || state === 'dismissed' || state === 'resolved') {
          await ctx.runMutation(api.sessions.setState, { sessionId, newState: 'active' });
          if (state === 'dismissed' || state === 'resolved') {
            await ctx.runMutation(internal.sessions.updateStage, {
              sessionId,
              currentStage: 'preference_discovery',
              stageHistory: [],
            });
          }
        }

        if (session.consecutiveFailures && session.consecutiveFailures > 0) {
          await ctx.runMutation(internal.sessions.resetFailures, { sessionId });
        }

        const piiHeader = piiMap && Object.keys(piiMap).length > 0
          ? { 'X-PII-Map': JSON.stringify(piiMap) }
          : undefined;

        const followUpHeader = await generateFollowUp(allMessages, storeId, sessionId);

        const extraHeaders = [piiHeader, followUpHeader, productCardsHeader]
          .filter(Boolean)
          .reduce((acc, h) => ({ ...acc, ...h }), {} as Record<string, string>);

        try {
          await ctx.runAction(api.lib.polar.ingestConversationEvent, {
            storeId,
            costDollars: cost,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
          });
        } catch {
          // Non-blocking — usage tracking failure should not break the conversation
        }

        return withCors(createTextStreamResponse(response, extraHeaders), request);
    } catch (err) {
      if (attempt === 0) {
        await new Promise(r => setTimeout(r, 2000));
      }
      reportErrorToSentry(err instanceof Error ? err : new Error(String(err)), {
        functionName: 'conversation.sendMessage',
        storeId,
        sessionId,
        handled: true,
      });
    }
  }

  await ctx.runMutation(internal.sessions.incrementFailures, { sessionId });
  reportErrorToSentry(new Error('LLM generation failed after retries - L2 fallback'), {
    functionName: 'conversation.sendMessage',
    storeId,
    sessionId,
    handled: true,
    fallbackLevel: 'L2',
  });

  return withCors(createTextStreamResponse(L2_FALLBACK_MESSAGE), request);
  } catch (err: any) {
    reportErrorToSentry(err, { functionName: 'conversation.sendMessage', handled: true });
    return withCors(new Response("I'm having trouble processing your request. Let me look into that for you.", {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    }), request);
  }
});

export const generateProbe = action({
  args: {
    sessionId: v.string(),
    pageUrl: v.string(),
    signalType: v.string(),
    signalContext: v.optional(v.object({
      productName: v.optional(v.string()),
      categoryName: v.optional(v.string()),
      cartContents: v.optional(v.array(v.string())),
    })),
  },
  handler: async (ctx, args) => {
    const session = await ctx.runQuery(internal.sessions.getSessionInternal, { sessionId: args.sessionId });
    if (!session || session.state !== 'idle') {
      return { probeMessage: null, thought: null, intent: null, language: 'en' };
    }

    const store = await ctx.runQuery(internal.stores.getForSync, { storeId: session.storeId });
    let storeName = 'the store';
    try {
      if (store?.wpSiteUrl) storeName = new URL(store.wpSiteUrl).hostname;
    } catch {
      storeName = 'the store';
    }

    const productContext = await resolveProductCtx(ctx, session.storeId, args.pageUrl, storeName);

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const probePrompt = buildProbePrompt(args.signalType, args.pageUrl, productContext, args.signalContext);

        const probeTimeout = 10000;
        const result = await Promise.race([
          tracedGenerateText(
            probePrompt,
            [{ role: 'user' as const, content: `Generate a first message for a visitor on ${args.pageUrl}.` }],
            { storeId: session.storeId, sessionId: args.sessionId },
          ),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Probe generation timed out')), probeTimeout)
          ),
        ]);

        const parsed = parseCoTOutput(result.text);
        if (parsed.thought === null && attempt === 0) continue;
        let response = parsed.response;

        const genericGreetings = /^(Hello|Hi|Hey|How can I help|How may I assist|Welcome)/i;
        if (genericGreetings.test(response)) {
          if (attempt === 0) continue;
        }

        const probeProhibitionResult = enforceProhibitions(response);
        if (!probeProhibitionResult.passed) {
          if (attempt === 0) continue;
          response = "Take your time browsing - let me know if you have any questions.";
        }

        return {
          probeMessage: response,
          thought: parsed.thought,
          intent: 'neutral_browse',
          language: 'en',
        };
      } catch {
        if (attempt === 0) {
          await new Promise(r => setTimeout(r, 1000));
        }
      }
    }

    return {
      probeMessage: "Take your time browsing - let me know if you have any questions.",
      thought: null,
      intent: 'neutral_browse',
      language: 'en',
    };
  },
});

export const generateProbeWithConsent = action({
  args: {
    sessionId: v.string(),
    pageUrl: v.string(),
    signalType: v.string(),
    signalContext: v.optional(v.object({
      productName: v.optional(v.string()),
      categoryName: v.optional(v.string()),
      cartContents: v.optional(v.array(v.string())),
    })),
  },
  handler: async (ctx, args): Promise<{ probeMessage: string | null; thought: string | null; intent: string | null; language: string }> => {
    const result = await ctx.runAction(api.conversation.generateProbe, {
      sessionId: args.sessionId,
      pageUrl: args.pageUrl,
      signalType: args.signalType,
      signalContext: args.signalContext,
    }) as { probeMessage: string | null; thought: string | null; intent: string | null; language: string };

    if (result.probeMessage) {
      const store = await ctx.runQuery(internal.sessions.getSessionInternal, { sessionId: args.sessionId });
      const config = store ? await ctx.runQuery(api.retention.getConfig, {
        storeId: store.storeId,
      }) : null;
      const retentionDays = config?.retentionDays ?? 90;
      const language = result.language || 'en';
      const notice = getConsentNotice(language, retentionDays);
      result.probeMessage = result.probeMessage + '\n\n' + notice;
    }

    return result;
  },
});

export const evaluateSignals = internalAction({
  args: { sessionId: v.string() },
  handler: async (ctx, args): Promise<{ shouldProbe: boolean; reason?: string; probeMessage?: string }> => {
    const session = await ctx.runQuery(internal.sessions.getSessionInternal, { sessionId: args.sessionId });
    if (!session || session.probeAlreadyFired) {
      return { shouldProbe: false, reason: 'probe_already_fired' };
    }

    if (session.state !== 'idle') {
      return { shouldProbe: false, reason: 'session_not_idle' };
    }

    const signals = await ctx.runQuery(internal.sessions.getSessionSignals, { sessionId: args.sessionId }) || {};
    const now = Date.now();

    const scoredSignals: Array<{ type: string; score: number }> = [];
    for (const [type, entry] of Object.entries(signals)) {
      const sigEntry = entry as any;
      if (!sigEntry) continue;
      if (sigEntry.probeTriggered) continue;
      if (sigEntry.stale === true) continue;
      if (type === 'pageNoActivity') continue;
      const score = calculateSignalScore(type, sigEntry, now, session);
      if (score !== null) {
        scoredSignals.push({ type, score });
      }
    }

    if (scoredSignals.length === 0) {
      return { shouldProbe: false, reason: 'no_active_signals' };
    }

    scoredSignals.sort((a, b) => b.score - a.score);
    const bestSignal = scoredSignals[0];

    if (bestSignal.score < 0.5) {
      return { shouldProbe: false, reason: 'signal_score_too_low' };
    }

    const exclusionResult = runExclusions(session, bestSignal);
    if (exclusionResult.blocked) {
      return { shouldProbe: false, reason: exclusionResult.reason };
    }
    const probeTriggerReason = {
      chosenSignal: bestSignal.type,
      evidenceScore: bestSignal.score,
      contenders: scoredSignals.map(s => ({ signalType: s.type, score: s.score })),
    };

    try {
      const result: { probeMessage?: string | null; thought?: string | null; intent?: string | null; language?: string } | null = await ctx.runAction(api.conversation.generateProbeWithConsent, {
        sessionId: args.sessionId,
        pageUrl: session.pageUrl || '',
        signalType: bestSignal.type,
        signalContext: undefined,
      });

      if (result?.probeMessage) {
        await ctx.runMutation(internal.conversation.storeProbeMessage, {
          sessionId: args.sessionId,
          probeMessage: result.probeMessage,
          signalType: bestSignal.type,
          probeTriggerReason,
        });
        return { shouldProbe: true, probeMessage: result.probeMessage };
      }
    } catch {
      const fallback = "Need help with this product? Let me know if you have any questions.\n\nBy chatting, you agree I can remember this conversation for 90 days to help you.";

      await ctx.runMutation(internal.conversation.storeProbeMessage, {
        sessionId: args.sessionId,
        probeMessage: fallback,
        signalType: bestSignal.type,
        probeTriggerReason,
      });

      return { shouldProbe: true, probeMessage: fallback };
    }

    return { shouldProbe: false, reason: 'no_active_signals' };
  },
});
