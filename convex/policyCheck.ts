import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { rag } from "./rag/index";
import { SIMILARITY_THRESHOLD } from "./rag/config";

export function extractFactualClaims(responseText: string): string[] {
  const sentences = responseText.match(/[^.!?\n]+[.!?]+/g) || [];
  const nonFactualPatterns = [
    /let me check/i,
    /i('m| am) not sure/i,
    /let me look/i,
    /feel free/i,
    /thanks/i,
    /you('re| are) welcome/i,
    /is there anything/i,
    /let me know/i,
  ];

  return sentences.filter(sentence => {
    const trimmed = sentence.trim();
    if (trimmed.length < 10) return false;
    return !nonFactualPatterns.some(p => p.test(trimmed));
  });
}

export const verifyClaimAgainstCatalog = internalAction({
  args: {
    claims: v.array(v.string()),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.claims.length === 0) return { passed: true, flaggedClaims: [] as string[] };

    const flaggedClaims: string[] = [];

    for (const claim of args.claims) {
      try {
        const result = await rag.search(ctx, {
          namespace: args.storeId,
          query: claim,
          limit: 3,
          vectorScoreThreshold: SIMILARITY_THRESHOLD,
          filters: [{ name: "contentType", value: "product" }],
        });

        const hasMatch = (result.results || []).some((r: any) => r._score >= SIMILARITY_THRESHOLD);
        if (!hasMatch) {
          flaggedClaims.push(claim);
        }
      } catch (error: any) {
        console.error(`[PolicyCheck] Similarity check failed for claim: ${error.message}`);
      }
    }

    return { passed: flaggedClaims.length === 0, flaggedClaims };
  },
});
