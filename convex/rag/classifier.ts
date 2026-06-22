import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateText } from "ai";
import { z } from "zod";
import type { ClassificationResult, Complexity } from "./types";

const MAX_QUERY_LENGTH = 2000;

export const CLASSIFIER_SYSTEM_PROMPT = `
You are a query complexity classifier for an e-commerce chatbot. Classify the visitor's query into one of four levels:

- "simple": The query can be answered from conversation context alone, without needing to search product/policy databases. Examples: greetings, follow-ups to already-answered questions, clarification requests, short acknowledgments.
- "medium": The query needs information about a specific product or product category. Examples: "Does this come in blue?", "What sizes are available?", "How much is this?", "Tell me about the TrailBlazer."
- "complex": The query spans multiple domains (product + policy) or requires comparing multiple items. Examples: "Do you ship to Canada and what's the return policy?", "Compare this with the TrailBlazer", "What's the warranty on running shoes?"
- "persuasion": The query expresses hesitation, objection, or need for convincing. Examples: "That seems expensive", "I'm not sure this is right for me", "Do you have anything cheaper?", "I need a gift for my husband."

Respond with ONLY a JSON object:
{
  "complexity": "simple" | "medium" | "complex" | "persuasion",
  "reason": "brief explanation of why this classification was chosen"
}
`;

export const ClassificationResultSchema = z.object({
  complexity: z.enum(["simple", "medium", "complex", "persuasion"]),
  reason: z.string(),
});

export type ParsedClassification = z.infer<typeof ClassificationResultSchema>;

export const FALLBACK_CLASSIFICATION: ClassificationResult = {
  complexity: "medium",
  reason: "Classifier LLM call failed — safe fallback to medium",
  downgradedFrom: null,
};

export function parseClassificationJSON(raw: string): ClassificationResult {
  try {
    const json = JSON.parse(raw);
    const parsed = ClassificationResultSchema.parse(json);
    return {
      complexity: parsed.complexity as Complexity,
      reason: parsed.reason,
      downgradedFrom: null,
    };
  } catch {
    return FALLBACK_CLASSIFICATION;
  }
}

export const classifyQuery = internalAction({
  args: {
    query: v.string(),
    storeId: v.string(),
  },
  handler: async (_ctx, args): Promise<ClassificationResult> => {
    const trimmed = args.query.trim();
    if (!trimmed) {
      return {
        complexity: "simple",
        reason: "Empty query — no classification needed",
        downgradedFrom: null,
      };
    }

    const truncated = trimmed.length > MAX_QUERY_LENGTH
      ? trimmed.slice(0, MAX_QUERY_LENGTH)
      : trimmed;

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      console.error("[Classifier] OPENROUTER_API_KEY not set");
      return FALLBACK_CLASSIFICATION;
    }

    const openrouter = createOpenRouter({
      apiKey,
      appName: "Conversell",
    });

    try {
      const result = await generateText({
        model: openrouter("deepseek/deepseek-v4-flash"),
        system: CLASSIFIER_SYSTEM_PROMPT,
        prompt: truncated,
        maxOutputTokens: 200,
      });

      return parseClassificationJSON(result.text);
    } catch (error: any) {
      console.error(`[Classifier] LLM call failed: ${error.message}`);
      return FALLBACK_CLASSIFICATION;
    }
  },
});
