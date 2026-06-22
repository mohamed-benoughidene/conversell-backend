import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { buildSyncText } from "./rag/sync";

export const upsertPolicy = internalMutation({
  args: {
    storeId: v.string(),
    policyType: v.union(
      v.literal("shipping"),
      v.literal("returns"),
      v.literal("warranty"),
      v.literal("terms"),
      v.literal("faq"),
    ),
    title: v.string(),
    body: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("policies")
      .withIndex("by_storeId_policyType", q =>
        q.eq("storeId", args.storeId).eq("policyType", args.policyType)
      )
      .first();

    const data = {
      storeId: args.storeId,
      policyType: args.policyType,
      title: args.title,
      body: args.body,
      updatedAt: Date.now(),
      ragSyncStatus: "pending" as const,
    };

    let policyId: string;
    if (existing) {
      await ctx.db.patch(existing._id, data);
      policyId = existing._id;
    } else {
      policyId = await ctx.db.insert("policies", data);
    }

    const text = buildSyncText("policy", { body: args.body });
    if (text) {
      await ctx.scheduler.runAfter(0, internal.rag.sync.syncContent, {
        storeId: args.storeId,
        documentId: policyId,
        docType: "policy",
        text,
      });
    }

    return { policyId };
  },
});

export const deletePolicy = internalMutation({
  args: { policyId: v.id("policies") },
  handler: async (ctx, args) => {
    const policy = await ctx.db.get(args.policyId);
    if (!policy) return;

    await ctx.scheduler.runAfter(0, internal.rag.sync.deleteSyncedContent, {
      storeId: policy.storeId,
      documentId: args.policyId,
      docType: "policy",
    });

    await ctx.db.delete(args.policyId);
  },
});

export const getPoliciesByStore = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query("policies")
      .withIndex("by_storeId_policyType", q => q.eq("storeId", args.storeId))
      .collect();
  },
});

export const getPolicyByType = internalQuery({
  args: { storeId: v.string(), policyType: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query("policies")
      .withIndex("by_storeId_policyType", q =>
        q.eq("storeId", args.storeId).eq("policyType", args.policyType as any)
      )
      .first();
  },
});
