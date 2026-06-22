import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { buildSyncText } from "./rag/sync";
import { paginationOptsValidator } from "convex/server";

export const upsertQAPair = internalMutation({
  args: {
    storeId: v.string(),
    question: v.string(),
    answer: v.string(),
    source: v.union(
      v.literal("dashboard"),
      v.literal("transcript_review"),
    ),
    approvedBy: v.string(),
  },
  handler: async (ctx, args) => {
    const data = {
      storeId: args.storeId,
      question: args.question,
      answer: args.answer,
      source: args.source,
      approvedBy: args.approvedBy,
      approvedAt: Date.now(),
      ragSyncStatus: "pending" as const,
    };

    const qaId = await ctx.db.insert("qa_pairs", data);

    const text = buildSyncText("qa_pair", { question: args.question, answer: args.answer });
    if (text) {
      await ctx.scheduler.runAfter(0, internal.rag.sync.syncContent, {
        storeId: args.storeId,
        documentId: qaId,
        docType: "qa_pair",
        text,
      });
    }

    return { qaId };
  },
});

export const deleteQAPair = internalMutation({
  args: { qaId: v.id("qa_pairs") },
  handler: async (ctx, args) => {
    const qa = await ctx.db.get(args.qaId);
    if (!qa) return;

    await ctx.scheduler.runAfter(0, internal.rag.sync.deleteSyncedContent, {
      storeId: qa.storeId,
      documentId: args.qaId,
      docType: "qa_pair",
    });

    await ctx.db.delete(args.qaId);
  },
});

export const getQAPairsByStore = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query("qa_pairs")
      .withIndex("by_storeId", q => q.eq("storeId", args.storeId))
      .collect();
  },
});

export const list = query({
  args: {
    storeId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const cursor = await ctx.db
      .query("qa_pairs")
      .withIndex("by_storeId", q => q.eq("storeId", args.storeId))
      .order("desc")
      .paginate(args.paginationOpts);

    return {
      page: cursor.page.map(d => ({
        _id: d._id,
        storeId: d.storeId,
        question: d.question,
        answer: d.answer,
        source: d.source,
        approvedBy: d.approvedBy,
        approvedAt: d.approvedAt,
        ragSyncStatus: d.ragSyncStatus,
      })),
      isDone: cursor.isDone,
      continueCursor: cursor.continueCursor,
    };
  },
});

export const create = mutation({
  args: {
    storeId: v.string(),
    question: v.string(),
    answer: v.string(),
    source: v.union(v.literal("dashboard"), v.literal("transcript_review")),
    approvedBy: v.string(),
  },
  handler: async (ctx, args): Promise<{ qaId: string; duplicateWarning: string | null }> => {
    const existing = await ctx.db
      .query("qa_pairs")
      .withIndex("by_storeId", q => q.eq("storeId", args.storeId))
      .collect();
    const duplicate = existing.find(
      e => e.question.toLowerCase() === args.question.toLowerCase()
    );

    const result: { qaId: string } = await ctx.runMutation(internal.qa.upsertQAPair, args);

    return {
      qaId: result.qaId,
      duplicateWarning: duplicate
        ? `Similar question already exists: "${duplicate.question}"`
        : null,
    };
  },
});

export const update = mutation({
  args: {
    qaId: v.id("qa_pairs"),
    storeId: v.string(),
    question: v.optional(v.string()),
    answer: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.qaId);
    if (!doc || doc.storeId !== args.storeId) throw new Error('Not found or access denied');

    const patch: Record<string, any> = { ragSyncStatus: "pending" as const };
    if (args.question !== undefined) patch.question = args.question;
    if (args.answer !== undefined) patch.answer = args.answer;
    await ctx.db.patch(args.qaId, patch);

    const text = buildSyncText("qa_pair", {
      question: patch.question ?? doc.question,
      answer: patch.answer ?? doc.answer,
    });
    if (text) {
      await ctx.scheduler.runAfter(0, internal.rag.sync.syncContent, {
        storeId: args.storeId,
        documentId: args.qaId,
        docType: "qa_pair",
        text,
      });
    }

    return { success: true };
  },
});

export const remove = mutation({
  args: {
    qaId: v.id("qa_pairs"),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.qaId);
    if (!doc || doc.storeId !== args.storeId) throw new Error('Not found or access denied');

    const regressionTests = await ctx.db
      .query("regressionTests")
      .withIndex("by_storeId", q => q.eq("storeId", args.storeId))
      .collect();

    for (const test of regressionTests) {
      if (test.correctionEntryId === args.qaId && test.status === "active") {
        await ctx.db.patch(test._id, { status: "stale" as const });
      }
    }

    await ctx.scheduler.runAfter(0, internal.rag.sync.deleteSyncedContent, {
      storeId: args.storeId,
      documentId: args.qaId,
      docType: "qa_pair",
    });

    await ctx.db.delete(args.qaId);
    return { success: true };
  },
});

export const retryEmbedding = mutation({
  args: {
    qaId: v.id("qa_pairs"),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.qaId);
    if (!doc || doc.storeId !== args.storeId) throw new Error('Not found or access denied');
    if (doc.ragSyncStatus !== "failed") throw new Error('Can only retry failed embeddings');

    await ctx.db.patch(args.qaId, { ragSyncStatus: "pending" as const });

    const text = buildSyncText("qa_pair", {
      question: doc.question,
      answer: doc.answer,
    });
    if (text) {
      await ctx.scheduler.runAfter(0, internal.rag.sync.syncContent, {
        storeId: args.storeId,
        documentId: args.qaId,
        docType: "qa_pair",
        text,
      });
    }

    return { success: true };
  },
});
