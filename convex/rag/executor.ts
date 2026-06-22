import { v } from "convex/values";
import { action, internalAction, internalQuery } from "../_generated/server";
import { rag } from "./index";
import { SIMILARITY_THRESHOLD } from "./config";
import type { IndexType, ContentType } from "./types";

export function validateSearchResult(r: any): r is { entryId: string; score: number } {
  if (!r || typeof r !== "object") return false;
  if (typeof r.entryId !== "string" || !r.entryId) return false;
  if (typeof r.score !== "number" || !Number.isFinite(r.score) || r.score < 0) return false;
  return true;
}

export async function safeRagSearch(
  ctx: any,
  storeId: string,
  query: string,
  contentType: ContentType,
  limit: number,
): Promise<{ _id: string; _score: number; key?: string }[]> {
  try {
    const result = await rag.search(ctx, {
      namespace: storeId,
      query,
      vectorScoreThreshold: SIMILARITY_THRESHOLD,
      limit,
      filters: [
        { name: "contentType", value: contentType },
      ],
    });
    const raw = (result.results || []);
    const entries = result.entries || [];
    const entryKeyMap = new Map(entries.map((e: any) => [e.entryId, e.key]));
    const valid = raw.filter(validateSearchResult);
    const discarded = raw.length - valid.length;
    if (discarded > 0) {
      console.warn(`[RAG Search] Discarded ${discarded} malformed results for ${contentType}`);
    }
    return valid.map(r => ({
      _id: r.entryId,
      _score: r.score,
      key: entryKeyMap.get(r.entryId) || undefined,
    }));
  } catch (error: any) {
    console.error(`[RAG Search] Failed for ${contentType}: ${error.message}`);
    return [];
  }
}

export async function executeParallelSearch(
  ctx: any,
  storeId: string,
  indexes: IndexType[],
  query: string,
  limit: number,
): Promise<{ indexType: IndexType; results: { _id: string; _score: number; key?: string }[] }[]> {
  const searchPromises = indexes.map(async (indexType) => {
    const contentType: ContentType = indexType === "catalog" ? "product"
      : indexType === "policies" ? "policy"
      : indexType === "qa" ? "qa"
      : "objection";

    const results = await safeRagSearch(ctx, storeId, query, contentType, limit);
    return { indexType, results };
  });

  const settled = await Promise.allSettled(searchPromises);
  return settled
    .filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled")
    .map(r => r.value);
}

export const searchContent = internalAction({
  args: {
    storeId: v.string(),
    query: v.string(),
    contentType: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 3;
    const results = await safeRagSearch(
      ctx,
      args.storeId,
      args.query,
      args.contentType as ContentType,
      limit,
    );
    return results;
  },
});

export const searchRAG = action({
  args: {
    storeId: v.string(),
    query: v.string(),
    contentType: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const searchArgs: any = {
      namespace: args.storeId,
      query: args.query,
      vectorScoreThreshold: SIMILARITY_THRESHOLD,
      limit: args.limit ?? 3,
    };
    if (args.contentType) {
      searchArgs.filters = [{ name: "contentType", value: args.contentType }];
    }
    try {
      const result = await rag.search(ctx, searchArgs);
      const raw = result.results || [];
      const entries = result.entries || [];
      const entryKeyMap = new Map(entries.map((e: any) => [e.entryId, e.key]));
      return raw.filter(validateSearchResult).map((r: any) => ({
        _id: r.entryId,
        _score: r.score,
        key: entryKeyMap.get(r.entryId) || null,
      }));
    } catch (error: any) {
      console.error(`[RAG Search] Failed: ${error.message}`);
      return [];
    }
  },
});

export const fetchProductsByIds = internalQuery({
  args: { ids: v.array(v.id("products")) },
  handler: async (ctx, args) => {
    const products = [];
    for (const id of args.ids) {
      const product = await ctx.db.get(id);
      if (product) products.push(product);
    }
    return products;
  },
});

export const fetchPoliciesByIds = internalQuery({
  args: { ids: v.array(v.id("policies")) },
  handler: async (ctx, args) => {
    const policies = [];
    for (const id of args.ids) {
      const policy = await ctx.db.get(id);
      if (policy) policies.push(policy);
    }
    return policies;
  },
});

export const fetchQAByIds = internalQuery({
  args: { ids: v.array(v.id("qa_pairs")) },
  handler: async (ctx, args) => {
    const qas = [];
    for (const id of args.ids) {
      const qa = await ctx.db.get(id);
      if (qa) qas.push(qa);
    }
    return qas;
  },
});

export const fetchObjectionsByIds = internalQuery({
  args: { ids: v.array(v.id("objections")) },
  handler: async (ctx, args) => {
    const objections = [];
    for (const id of args.ids) {
      const objection = await ctx.db.get(id);
      if (objection) objections.push(objection);
    }
    return objections;
  },
});

export function resolveTemplateVariables(
  template: string,
  _variables: Record<string, string>,
  storeSettings: Record<string, string>,
): string {
  return template.replace(/\$\{(\w+)\}/g, (_match, varName) => {
    return storeSettings[varName] ?? `\${${varName}}`;
  });
}
