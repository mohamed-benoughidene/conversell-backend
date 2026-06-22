import { v } from "convex/values";
import { internalMutation } from "../_generated/server";

export function computeHealthStatus(
  successCount: number,
  failureCount: number,
  apiReachable: boolean,
): "green" | "yellow" | "red" {
  if (!apiReachable) return "red";
  const total = successCount + failureCount;
  if (total === 0) return "green";
  const failRate = failureCount / total;
  if (failRate > 0.5) return "red";
  if (failRate >= 0.1) return "yellow";
  return "green";
}

export const updateEmbeddingHealth = internalMutation({
  args: {
    storeId: v.string(),
    successCount: v.number(),
    failureCount: v.number(),
    apiReachable: v.boolean(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("embeddingHealth")
      .withIndex("by_storeId", q => q.eq("storeId", args.storeId))
      .first();

    const data = {
      storeId: args.storeId,
      lastSweepAt: Date.now(),
      successCount: args.successCount,
      failureCount: args.failureCount,
      apiReachable: args.apiReachable,
    };

    if (existing) {
      await ctx.db.patch(existing._id, data);
    } else {
      await ctx.db.insert("embeddingHealth", data);
    }
  },
});
