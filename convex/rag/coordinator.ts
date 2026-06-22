import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { getRetrievalPlan } from "./router";
import { applyDowngrade } from "./downgrader";
import { executeParallelSearch } from "./executor";
import { filterBySimilarity } from "./filter";
import { DEFAULT_SESSION_BUDGET, SIMILARITY_THRESHOLD } from "./config";
import { buildSyncText } from "./sync";
import type { RAGContext, RetrievedChunk, IndexType } from "./types";

function extractDbId(key: string | undefined): string | undefined {
  if (!key) return undefined;
  const idx = key.indexOf(":");
  return idx >= 0 ? key.slice(idx + 1) : key;
}

function stripHtml(text: string | undefined): string {
  if (!text) return "";
  return text.replace(/<[^>]+>/g, "");
}

async function hydrateContentForIndex(
  ctx: any,
  results: { _id: string; _score: number; key?: string }[],
  docType: "product" | "policy" | "qa_pair" | "objection",
  fetchFn: any,
  indexType: IndexType,
): Promise<RetrievedChunk[]> {
  if (results.length === 0) return [];

  const dbIds: string[] = [];
  const idByResult = new Map<number, string | undefined>();
  results.forEach((r, i) => {
    const id = extractDbId(r.key);
    idByResult.set(i, id);
    if (id) dbIds.push(id);
  });

  let docMap = new Map<string, any>();
  if (dbIds.length > 0) {
    try {
      const docs = await ctx.runQuery(fetchFn, { ids: dbIds });
      docMap = new Map(docs.map((d: any) => [d._id, d]));
    } catch (e: any) {
      console.error(`[RAG Coordinator] Failed to fetch ${docType}s: ${e.message}`);
    }
  }

  return results.map((r, i) => {
    const dbId = idByResult.get(i);
    const doc = dbId ? docMap.get(dbId) : undefined;
    let content = "";
    if (doc) {
      const raw = buildSyncText(docType, doc);
      if (raw) content = stripHtml(raw);
    }
    return {
      indexType,
      documentId: dbId || r._id,
      content,
      similarity: r._score,
    };
  });
}

export const retrieveContext = internalAction({
  args: {
    query: v.string(),
    storeId: v.string(),
    sessionId: v.string(),
  },
  handler: async (ctx, args): Promise<RAGContext> => {
    const emptyContext: RAGContext = {
      chunks: [],
      catalogChunks: [],
      policyChunks: [],
      qaChunks: [],
      objectionChunks: [],
      retrievalCalls: 0,
      empty: true,
    };

    if (!args.query || !args.storeId || !args.sessionId) {
      return emptyContext;
    }

    let session: any = null;
    let store: any = null;
    try {
      session = await ctx.runQuery(internal.sessions.getSessionInternal, {
        sessionId: args.sessionId,
      });
    } catch (e: any) {
      console.error(`[RAG Coordinator] Failed to fetch session: ${e.message}`);
      return emptyContext;
    }

    try {
      store = await ctx.runQuery(internal.stores.getForSync, {
        storeId: args.storeId,
      });
    } catch (e: any) {
      console.error(`[RAG Coordinator] Failed to fetch store: ${e.message}`);
      return emptyContext;
    }

    const budgetLimit = store?.sessionBudgetLimit ?? DEFAULT_SESSION_BUDGET;
    const totalCost = session?.totalCost ?? 0;

    let classification;
    try {
      classification = await ctx.runAction(internal.rag.classifier.classifyQuery, {
        query: args.query,
        storeId: args.storeId,
      });
    } catch (e: any) {
      console.error(`[RAG Coordinator] Classifier failed: ${e.message}`);
      const { FALLBACK_CLASSIFICATION } = await import("./classifier");
      classification = FALLBACK_CLASSIFICATION;
    }

    const downgraded = applyDowngrade(classification, totalCost, budgetLimit);

    if (downgraded.hardStop) {
      return emptyContext;
    }

    const plan = getRetrievalPlan(downgraded.complexity);

    if (plan.indexes.length === 0) {
      return emptyContext;
    }

    let searchResults: { indexType: IndexType; results: { _id: string; _score: number; key?: string }[] }[] = [];
    try {
      searchResults = await executeParallelSearch(
        ctx,
        args.storeId,
        plan.indexes as IndexType[],
        args.query,
        plan.limit,
      );
    } catch (e: any) {
      console.error(`[RAG Coordinator] Parallel search failed: ${e.message}`);
      return emptyContext;
    }

    const catalogFiltered = filterBySimilarity(
      (searchResults.find(r => r.indexType === "catalog")?.results || []),
      SIMILARITY_THRESHOLD,
    );
    const policyFiltered = filterBySimilarity(
      (searchResults.find(r => r.indexType === "policies")?.results || []),
      SIMILARITY_THRESHOLD,
    );
    const qaFiltered = filterBySimilarity(
      (searchResults.find(r => r.indexType === "qa")?.results || []),
      SIMILARITY_THRESHOLD,
    );
    const objectionFiltered = filterBySimilarity(
      (searchResults.find(r => r.indexType === "objections")?.results || []),
      SIMILARITY_THRESHOLD,
    );

    const [catalogChunks, policyChunks, qaChunks, objectionChunks] = await Promise.all([
      hydrateContentForIndex(ctx, catalogFiltered, "product", internal.rag.executor.fetchProductsByIds, "catalog"),
      hydrateContentForIndex(ctx, policyFiltered, "policy", internal.rag.executor.fetchPoliciesByIds, "policies"),
      hydrateContentForIndex(ctx, qaFiltered, "qa_pair", internal.rag.executor.fetchQAByIds, "qa"),
      hydrateContentForIndex(ctx, objectionFiltered, "objection", internal.rag.executor.fetchObjectionsByIds, "objections"),
    ]);

    const allChunks = [...catalogChunks, ...policyChunks, ...qaChunks, ...objectionChunks];

    return {
      chunks: allChunks,
      catalogChunks,
      policyChunks,
      qaChunks,
      objectionChunks,
      retrievalCalls: plan.indexes.length,
      empty: allChunks.length === 0,
    };
  },
});
