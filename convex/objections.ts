import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { buildSyncText } from "./rag/sync";
import { paginationOptsValidator } from "convex/server";

export const upsertObjection = internalMutation({
  args: {
    storeId: v.string(),
    objection: v.string(),
    triggerPhrases: v.array(v.string()),
    responseTemplate: v.string(),
    tags: v.array(v.string()),
    variables: v.record(v.string(), v.string()),
  },
  handler: async (ctx, args) => {
    const data = {
      storeId: args.storeId,
      objection: args.objection,
      triggerPhrases: args.triggerPhrases,
      responseTemplate: args.responseTemplate,
      tags: args.tags,
      variables: args.variables,
      ragSyncStatus: "pending" as const,
    };

    const objectionId = await ctx.db.insert("objections", data);

    const text = buildSyncText("objection", {
      objection: args.objection,
      triggerPhrases: args.triggerPhrases,
    });
    if (text) {
      await ctx.scheduler.runAfter(0, internal.rag.sync.syncContent, {
        storeId: args.storeId,
        documentId: objectionId,
        docType: "objection",
        text,
      });
    }

    return { objectionId };
  },
});

export const deleteObjection = internalMutation({
  args: { objectionId: v.id("objections") },
  handler: async (ctx, args) => {
    const objection = await ctx.db.get(args.objectionId);
    if (!objection) return;

    await ctx.scheduler.runAfter(0, internal.rag.sync.deleteSyncedContent, {
      storeId: objection.storeId,
      documentId: args.objectionId,
      docType: "objection",
    });

    await ctx.db.delete(args.objectionId);
  },
});

export const getObjectionsByStore = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query("objections")
      .withIndex("by_storeId", q => q.eq("storeId", args.storeId))
      .collect();
  },
});

export const list = query({
  args: {
    storeId: v.string(),
    paginationOpts: paginationOptsValidator,
    tagFilter: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const cursor = await ctx.db
      .query("objections")
      .withIndex("by_storeId", q => q.eq("storeId", args.storeId))
      .order("desc")
      .paginate(args.paginationOpts);

    let page = cursor.page;
    if (args.tagFilter) {
      page = page.filter(d => d.tags.includes(args.tagFilter!));
    }

    return {
      page: page.map(d => ({
        _id: d._id,
        storeId: d.storeId,
        objection: d.objection,
        triggerPhrases: d.triggerPhrases,
        responseTemplate: d.responseTemplate,
        tags: d.tags,
        variables: d.variables,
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
    objection: v.string(),
    triggerPhrases: v.array(v.string()),
    responseTemplate: v.string(),
    tags: v.array(v.string()),
    variables: v.record(v.string(), v.string()),
  },
  handler: async (ctx, args): Promise<{ objectionId: string }> => {
    const result: { objectionId: string } = await ctx.runMutation(internal.objections.upsertObjection, args);
    return result;
  },
});

export const update = mutation({
  args: {
    objectionId: v.id("objections"),
    storeId: v.string(),
    objection: v.optional(v.string()),
    triggerPhrases: v.optional(v.array(v.string())),
    responseTemplate: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    variables: v.optional(v.record(v.string(), v.string())),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.objectionId);
    if (!doc || doc.storeId !== args.storeId) throw new Error('Not found or access denied');

    const patch: Record<string, any> = { ragSyncStatus: "pending" as const };
    if (args.objection !== undefined) patch.objection = args.objection;
    if (args.triggerPhrases !== undefined) patch.triggerPhrases = args.triggerPhrases;
    if (args.responseTemplate !== undefined) patch.responseTemplate = args.responseTemplate;
    if (args.tags !== undefined) patch.tags = args.tags;
    if (args.variables !== undefined) patch.variables = args.variables;
    await ctx.db.patch(args.objectionId, patch);

    const text = buildSyncText("objection", {
      objection: patch.objection ?? doc.objection,
      triggerPhrases: patch.triggerPhrases ?? doc.triggerPhrases,
    });
    if (text) {
      await ctx.scheduler.runAfter(0, internal.rag.sync.syncContent, {
        storeId: args.storeId,
        documentId: args.objectionId,
        docType: "objection",
        text,
      });
    }

    return { success: true };
  },
});

export const remove = mutation({
  args: {
    objectionId: v.id("objections"),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.objectionId);
    if (!doc || doc.storeId !== args.storeId) throw new Error('Not found or access denied');

    const regressionTests = await ctx.db
      .query("regressionTests")
      .withIndex("by_storeId", q => q.eq("storeId", args.storeId))
      .collect();

    for (const test of regressionTests) {
      if (test.correctionEntryId === args.objectionId && test.status === "active") {
        await ctx.db.patch(test._id, { status: "stale" as const });
      }
    }

    await ctx.scheduler.runAfter(0, internal.rag.sync.deleteSyncedContent, {
      storeId: args.storeId,
      documentId: args.objectionId,
      docType: "objection",
    });

    await ctx.db.delete(args.objectionId);
    return { success: true };
  },
});

export const retryEmbedding = mutation({
  args: {
    objectionId: v.id("objections"),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.objectionId);
    if (!doc || doc.storeId !== args.storeId) throw new Error('Not found or access denied');
    if (doc.ragSyncStatus !== "failed") throw new Error('Can only retry failed embeddings');

    await ctx.db.patch(args.objectionId, { ragSyncStatus: "pending" as const });

    const text = buildSyncText("objection", {
      objection: doc.objection,
      triggerPhrases: doc.triggerPhrases,
    });
    if (text) {
      await ctx.scheduler.runAfter(0, internal.rag.sync.syncContent, {
        storeId: args.storeId,
        documentId: args.objectionId,
        docType: "objection",
        text,
      });
    }

    return { success: true };
  },
});
