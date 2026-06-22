import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "../_generated/server";
import { internal } from "../_generated/api";
import { rag } from "./index";
import { MIN_TEXT_LENGTH, RETRY_DELAYS } from "./config";
import type { ContentType, DocumentType } from "./types";
import { startActiveObservation, updateActiveObservation } from '@langfuse/tracing';

export function buildSyncText(docType: DocumentType, content: {
  name?: string;
  description?: string;
  attributes?: Array<{ name: string; options: string[] }>;
  body?: string;
  question?: string;
  answer?: string;
  objection?: string;
  triggerPhrases?: string[];
}): string | null {
  let text = "";
  switch (docType) {
    case "product":
      text = [content.name, content.description, (content.attributes || [])
        .map(a => `${a.name}: ${a.options.join(", ")}`)
        .filter(Boolean)
        .join(". ")]
        .filter(Boolean)
        .join(". ");
      break;
    case "policy":
      text = content.body || "";
      break;
    case "qa_pair":
      text = [content.question, content.answer].filter(Boolean).join(" ");
      break;
    case "objection":
      text = [content.objection, (content.triggerPhrases || []).join(" ")].filter(Boolean).join(" ");
      break;
  }
  text = text.trim();
  return text.length >= MIN_TEXT_LENGTH ? text : null;
}

function getContentType(docType: DocumentType): ContentType {
  switch (docType) {
    case "product": return "product";
    case "policy": return "policy";
    case "qa_pair": return "qa";
    case "objection": return "objection";
  }
}

async function ragAddWithRetry(
  ctx: any,
  params: { namespace: string; key: string; text: string; filterValues: Array<{ name: string; value: string }> },
): Promise<boolean> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    try {
      const result = await rag.add(ctx, params);
      if (result.status !== "ready") {
        const msg = `rag.add returned status="${result.status}" for ${params.key} (expected "ready")`;
        console.warn(`[RAG Sync] ${msg}`);
        lastError = new Error(msg);
        if (attempt < RETRY_DELAYS.length) {
          await new Promise(r => setTimeout(r, RETRY_DELAYS[attempt]));
          continue;
        }
        break;
      }
      return true;
    } catch (error: any) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt < RETRY_DELAYS.length) {
        console.warn(`[RAG Sync] Retry ${attempt + 1}/${RETRY_DELAYS.length} for ${params.key}: ${lastError.message}`);
        await new Promise(r => setTimeout(r, RETRY_DELAYS[attempt]));
      }
    }
  }
  console.error(`[RAG Sync] All retries exhausted for ${params.key}: ${lastError!.message}`);
  return false;
}

export const ragSyncStatusUpdate = internalMutation({
  args: {
    docType: v.union(
      v.literal("product"),
      v.literal("policy"),
      v.literal("qa_pair"),
      v.literal("objection"),
    ),
    documentId: v.union(
      v.id("products"),
      v.id("policies"),
      v.id("qa_pairs"),
      v.id("objections"),
    ),
    status: v.union(v.literal("pending"), v.literal("synced"), v.literal("failed")),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.documentId as any, { ragSyncStatus: args.status });
  },
});

function docTypeFromTableName(table: string): DocumentType {
  switch (table) {
    case "products": return "product";
    case "policies": return "policy";
    case "qa_pairs": return "qa_pair";
    case "objections": return "objection";
    default: throw new Error(`Unknown table: ${table}`);
  }
}

export const syncContent = internalAction({
  args: {
    storeId: v.string(),
    documentId: v.string(),
    docType: v.union(
      v.literal("product"),
      v.literal("policy"),
      v.literal("qa_pair"),
      v.literal("objection"),
    ),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    if (!args.storeId || !args.documentId) {
      console.error("[RAG Sync] Missing storeId or documentId");
      return { status: "failed" as const };
    }

    const contentType = getContentType(args.docType);
    const key = `${args.docType}:${args.documentId}`;

    let success = false;
    try {
      await startActiveObservation('embedding', async () => {
        success = await ragAddWithRetry(ctx, {
          namespace: args.storeId,
          key,
          text: args.text,
          filterValues: [
            { name: "contentType", value: contentType },
            { name: "storeId", value: args.storeId },
          ],
        });
        updateActiveObservation({
          metadata: {
            storeId: args.storeId,
            product: 'embedding',
            index: contentType,
          },
          input: args.text,
        }, { asType: 'generation' });
        return success;
      }, { asType: 'generation' });
    } catch {
      success = false;
    }

    const status = success ? "synced" : "failed";
    try {
      await ctx.runMutation(internal.rag.sync.ragSyncStatusUpdate, {
        docType: args.docType,
        documentId: args.documentId as any,
        status,
      });
    } catch (statusError: any) {
      console.error(`[RAG Sync] Failed to update ragSyncStatus for ${args.docType}:${args.documentId}: ${statusError.message}`);
    }

    return { status: status as "synced" | "failed" };
  },
});

export const deleteSyncedContent = internalAction({
  args: {
    storeId: v.string(),
    documentId: v.string(),
    docType: v.union(
      v.literal("product"),
      v.literal("policy"),
      v.literal("qa_pair"),
      v.literal("objection"),
    ),
  },
  handler: async (ctx, args) => {
    const key = `${args.docType}:${args.documentId}`;
    try {
      const namespace = await rag.getNamespace(ctx, { namespace: args.storeId });
      if (namespace) {
        await rag.deleteByKey(ctx, { namespaceId: namespace.namespaceId, key });
      }
    } catch (error: any) {
      console.error(`[RAG Sync] Failed to remove ${key}: ${error.message}`);
    }
    try {
      await ctx.runMutation(internal.rag.sync.ragSyncStatusUpdate, {
        docType: args.docType,
        documentId: args.documentId as any,
        status: "synced",
      });
    } catch (statusError: any) {
      console.error(`[RAG Sync] Failed to update ragSyncStatus after delete for ${key}: ${statusError.message}`);
    }
  },
});

export const retryFailedSync = internalAction({
  args: {},
  handler: async (ctx) => {
    for (const table of ["products", "policies", "qa_pairs", "objections"] as const) {
      const docs = await ctx.runQuery(internal.rag.sync.getFailedSyncs, { table });
      for (const doc of docs) {
        const docType = docTypeFromTableName(table);
        const text = buildSyncText(docType, doc as any);
        if (text) {
          await ctx.runAction(internal.rag.sync.syncContent, {
            storeId: doc.storeId,
            documentId: doc._id,
            docType,
            text,
          });
        }
      }
    }
  },
});

export const getFailedSyncs = internalQuery({
  args: { table: v.string() },
  handler: async (ctx, args) => {
    const indexName = "by_ragSyncStatus" as const;
    return ctx.db.query(args.table as any).withIndex(indexName, (q: any) =>
      q.eq("ragSyncStatus", "failed")
    ).collect();
  },
});

export const getSyncsByStatus = internalQuery({
  args: { table: v.string(), storeId: v.string() },
  handler: async (ctx, args) => {
    const tableIndexes: Record<string, string> = {
      products: "by_storeId_status",
      policies: "by_storeId_policyType",
      qa_pairs: "by_storeId",
      objections: "by_storeId",
    };
    const indexName = tableIndexes[args.table] ?? "by_storeId";
    return ctx.db.query(args.table as any)
      .withIndex(indexName, (q: any) => q.eq("storeId", args.storeId))
      .collect();
  },
});
