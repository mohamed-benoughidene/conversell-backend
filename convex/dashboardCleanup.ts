import { mutation } from "./_generated/server";
import { v } from "convex/values";

export const cleanupDashboardTestData = mutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const { storeId } = args;
    let deleted = 0;

    for (const table of ["qa_pairs", "objections", "abTests", "regressionTests", "feedback", "metricSnapshots", "revenueAttributions"] as const) {
      const existing = await ctx.db
        .query(table)
        .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
        .collect();
      for (const doc of existing) {
        await ctx.db.delete(doc._id);
        deleted++;
      }
    }

    // Clean seeded sessions
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
      .collect();
    for (const s of sessions) {
      if (s.sessionId.startsWith("dashboard-") || s.sessionId.startsWith("dash-")) {
        await ctx.db.delete(s._id);
        deleted++;
      }
    }

    // Clean seeded messages
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
      .collect();
    for (const m of messages) {
      if (m.sessionId === "dashboard-reg-test-session" || m.sessionId.startsWith("dash-")) {
        await ctx.db.delete(m._id);
        deleted++;
      }
    }

    // Reset store settings to defaults
    const existingSettings = await ctx.db
      .query("storeSettings")
      .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
      .first();
    if (existingSettings) {
      await ctx.db.patch(existingSettings._id, {
        personaTone: "friendly",
        personaResponseLength: "standard",
        allowedLanguages: ["en"],
        updatedAt: Date.now(),
      });
    }

    return { success: true, deleted };
  },
});
