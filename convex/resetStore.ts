import { mutation } from "./_generated/server";
import { v } from "convex/values";

export const reset = mutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db.query("stores").filter(q => q.eq(q.field("storeId"), args.storeId)).first();
    if (!store) return "not found";
    await ctx.db.patch(store._id, { conversationsThisMonth: 0, conversationMonth: "2026-05" });
    return "reset to 0";
  },
});
