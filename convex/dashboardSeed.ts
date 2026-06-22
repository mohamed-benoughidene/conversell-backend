import { mutation } from "./_generated/server";
import { v } from "convex/values";

export const seedDashboardTestData = mutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const { storeId } = args;
    const now = Date.now();
    const day = 86400000;

    const store = await ctx.db
      .query("stores")
      .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
      .first();
    if (!store) {
      return { success: false, error: "Store not found. Create it first." };
    }

    // ── Clean previous test data ──
    for (const table of ["qa_pairs", "objections", "abTests", "regressionTests", "feedback"] as const) {
      const existing = await ctx.db
        .query(table)
        .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
        .collect();
      for (const doc of existing) {
        await ctx.db.delete(doc._id);
      }
    }
    for (const table of ["metricSnapshots", "revenueAttributions"] as const) {
      const existing = await ctx.db
        .query(table)
        .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
        .collect();
      for (const doc of existing) {
        await ctx.db.delete(doc._id);
      }
    }

    // ── Seed Q&A pairs ──
    const qaPairs = [
      { question: "What are your shipping options?", answer: "We offer free standard shipping on orders over $50. Express shipping is available for $12.99." },
      { question: "How long does delivery take?", answer: "Standard delivery takes 3-5 business days. Express delivery arrives in 1-2 business days." },
      { question: "What is your return policy?", answer: "We accept returns within 30 days of delivery. Items must be unworn with tags attached." },
      { question: "Do you ship internationally?", answer: "Yes, we ship to over 50 countries worldwide. International delivery takes 7-14 business days." },
      { question: "Can I track my order?", answer: "Yes, you'll receive a tracking link via email once your order ships." },
    ];
    for (const qa of qaPairs) {
      await ctx.db.insert("qa_pairs", {
        storeId, ...qa,
        source: "dashboard",
        approvedBy: "test-system",
        approvedAt: now,
        ragSyncStatus: "synced",
      });
    }

    // ── Seed Objections ──
    const objections = [
      { objection: "This is too expensive", triggerPhrases: ["too pricey", "costs too much", "overpriced"], responseTemplate: "I understand budget is important. Let me show you our value proposition and how this investment pays for itself.", tags: ["pricing", "value"], variables: {} },
      { objection: "I need to think about it", triggerPhrases: ["need to think", "let me decide", "not sure yet"], responseTemplate: "Of course, take your time. Would it help if I summarized the key benefits?", tags: ["decision", "timing"], variables: {} },
      { objection: "I'm not interested", triggerPhrases: ["not interested", "no thanks", "don't need it"], responseTemplate: "I understand. Would you like me to share how other customers with similar needs have benefited?", tags: ["general", "rejection"], variables: {} },
      { objection: "Shipping takes too long", triggerPhrases: ["shipping time", "too long to ship", "slow delivery"], responseTemplate: "I can upgrade you to express shipping at no additional cost for orders over $75.", tags: ["shipping", "logistics"], variables: {} },
      { objection: "I found a cheaper alternative", triggerPhrases: ["cheaper elsewhere", "better price", "competitor price"], responseTemplate: "We price-match competitors. Could you share the link so I can apply the matching price?", tags: ["pricing", "competition"], variables: {} },
    ];
    for (const obj of objections) {
      await ctx.db.insert("objections", {
        storeId, ...obj,
        ragSyncStatus: "synced",
      });
    }

    // ── Seed A/B Tests ──
    await ctx.db.insert("abTests", {
      storeId,
      name: "Proactive vs Reactive Greeting",
      status: "active",
      variantA: { label: "Proactive Greeting", systemPromptOverride: "Greet the visitor proactively within 5 seconds", objectionStrategy: "empathetic", probeDelaySec: 15 },
      variantB: { label: "Reactive Greeting", systemPromptOverride: "Wait for visitor to type first", objectionStrategy: "logical", probeDelaySec: 30 },
      startedAt: now - 7 * day,
      observationDays: 14,
      statsA: { totalSessions: 342, conversions: 28, engagedSessions: 145, probedSessions: 210 },
      statsB: { totalSessions: 338, conversions: 22, engagedSessions: 132, probedSessions: 205 },
    });

    await ctx.db.insert("abTests", {
      storeId,
      name: "Warm vs Direct Opening",
      status: "concluded",
      winner: "A",
      variantA: { label: "Warm Opening", systemPromptOverride: "Start with a friendly greeting" },
      variantB: { label: "Direct Opening", systemPromptOverride: "Start by asking what product they're looking for" },
      startedAt: now - 30 * day,
      endedAt: now - 2 * day,
      observationDays: 28,
      statsA: { totalSessions: 892, conversions: 104, engagedSessions: 412, probedSessions: 601 },
      statsB: { totalSessions: 876, conversions: 78, engagedSessions: 389, probedSessions: 588 },
    });

    await ctx.db.insert("abTests", {
      storeId,
      name: "Discount vs Free Shipping Offer",
      status: "cancelled",
      variantA: { label: "10% Discount", systemPromptOverride: "Offer 10% discount when visitor hesitates" },
      variantB: { label: "Free Shipping", systemPromptOverride: "Offer free shipping when visitor hesitates" },
      startedAt: now - 14 * day,
      endedAt: now - 5 * day,
      observationDays: 7,
      statsA: { totalSessions: 45, conversions: 3, engagedSessions: 18, probedSessions: 30 },
      statsB: { totalSessions: 42, conversions: 5, engagedSessions: 22, probedSessions: 28 },
    });

    // ── Seed Regression Tests + Messages + Sessions ──
    const regSessionId = "dashboard-reg-test-session";
    const existingRegSession = await ctx.db
      .query("sessions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", regSessionId))
      .first();
    if (!existingRegSession) {
      await ctx.db.insert("sessions", {
        sessionId: regSessionId,
        storeId,
        visitorCookie: "dash-test-cookie",
        createdAt: now - 10 * day,
        lastSeen: now - 10 * day,
        pageUrl: "/product/test-product",
        productViews: [],
        state: "resolved",
        messageCount: 3,
      });
    }

    const regressionTests = [
      { msg: "What sizes are available?", type: "qa" as const, status: "active" as const, result: "pass" as const, sim: 0.92 },
      { msg: "How much is shipping to Canada?", type: "qa" as const, status: "active" as const, result: "pass" as const, sim: 0.88 },
      { msg: "Do you have this in blue?", type: "qa" as const, status: "active" as const, result: "pass" as const, sim: 0.95 },
      { msg: "This is way too expensive for what it is", type: "objection" as const, status: "active" as const, result: "pass" as const, sim: 0.85 },
      { msg: "I'll check other stores first", type: "objection" as const, status: "stale" as const, result: "fail" as const, sim: 0.45 },
    ];
    for (const rt of regressionTests) {
      const msgId = await ctx.db.insert("messages", {
        sessionId: regSessionId, storeId,
        role: "visitor", content: rt.msg,
        timestamp: now - 10 * day,
      });
      await ctx.db.insert("regressionTests", {
        storeId,
        messageId: msgId,
        correctionEntryId: `corr-dash-${rt.type}-${rt.msg.slice(0, 10)}`,
        correctionType: rt.type,
        originalVisitorMessage: rt.msg,
        sessionContext: { sessionId: regSessionId, pageUrl: "/product/test-product" },
        status: rt.status,
        lastEvaluatedAt: now - 1 * day,
        lastResult: rt.result,
        lastSimilarityScore: rt.sim,
        createdAt: now - 10 * day,
        embeddingStatus: "embedded",
      });
    }

    // ── Seed Metric Snapshots (31 days) ──
    for (let i = 30; i >= 0; i--) {
      const ts = now - i * day;
      await ctx.db.insert("metricSnapshots", {
        storeId,
        windowStart: ts - day,
        windowEnd: ts,
        engagementRate: 0.32 + Math.random() * 0.15,
        avgTurnLength: 4.2 + Math.random() * 2.5,
        objectionSuccessRate: 0.65 + Math.random() * 0.2,
        dropOffDistribution: JSON.stringify({ cart: 0.4, checkout: 0.25, browse: 0.2, product: 0.15 }),
        recoveryRate: 0.08 + Math.random() * 0.12,
        unansweredRate: 0.05 + Math.random() * 0.08,
        unfaithfulClaimRate: 0.01 + Math.random() * 0.03,
        totalSessions: Math.floor(50 + Math.random() * 200),
        totalAttributedRevenue: Math.floor(500 + Math.random() * 5000),
        ragHealthStatus: "green",
        computedAt: ts,
        aovUplift: 0.05 + Math.random() * 0.1,
        productCardImpressions: Math.floor(200 + Math.random() * 800),
        productCardClicks: Math.floor(20 + Math.random() * 100),
        productCardClickRate: 0.08 + Math.random() * 0.06,
      });
    }

    // ── Seed Revenue Attributions (35 entries) ──
    const statuses = ["attributed", "attributed", "attributed", "disputed", "attributed"] as const;
    for (let i = 0; i < 35; i++) {
      const ts = now - i * (day / 2);
      const statusVal = statuses[i % statuses.length];
      await ctx.db.insert("revenueAttributions", {
        storeId,
        orderId: `ORD-DASH-${1000 + i}`,
        orderTotal: Math.floor(25 + Math.random() * 200),
        sessionId: `dash-attribution-session-${i}`,
        conversationId: `dash-conv-${i}`,
        attributionTimestamp: ts,
        turnCount: Math.floor(3 + Math.random() * 15),
        lastAgentMessageTimestamp: ts + 300000,
        status: statusVal,
        disputedAt: statusVal === "disputed" ? ts + 3600000 : undefined,
        disputeReason: statusVal === "disputed" ? "Customer reported they would have purchased anyway" : undefined,
      });
    }

    // ── Seed Store Settings ──
    const existingSettings = await ctx.db
      .query("storeSettings")
      .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
      .first();
    if (existingSettings) {
      await ctx.db.patch(existingSettings._id, {
        personaTone: "friendly",
        personaResponseLength: "standard",
        allowedLanguages: ["en", "fr", "es"],
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("storeSettings", {
        storeId, personaTone: "friendly", personaResponseLength: "standard",
        allowedLanguages: ["en", "fr", "es"], sessionBudgetLimit: 100, updatedAt: now,
      });
    }

    // ── Seed Embedding Health ──
    const existingHealth = await ctx.db
      .query("embeddingHealth")
      .withIndex("by_storeId", (q) => q.eq("storeId", storeId))
      .first();
    if (existingHealth) {
      await ctx.db.patch(existingHealth._id, { lastSweepAt: now, successCount: 150, failureCount: 3, apiReachable: true });
    } else {
      await ctx.db.insert("embeddingHealth", { storeId, lastSweepAt: now, successCount: 150, failureCount: 3, apiReachable: true });
    }

    // ── Seed Feedback ──
    await ctx.db.insert("feedback", { storeId, type: "bug", title: "Widget not loading on mobile", description: "The chat widget fails to appear on Safari iOS when the page has been open for more than 30 seconds.", createdAt: now - 3 * day });
    await ctx.db.insert("feedback", { storeId, type: "feature", title: "Add dark mode support", description: "Support automatic dark mode switching based on system preferences.", createdAt: now - 1 * day });

    // ── Seed Lead Score Sessions (38 sessions) ──
    const leadClasses = [
      { classification: "hot" as const, score: 82, count: 12 },
      { classification: "warm" as const, score: 55, count: 18 },
      { classification: "cold" as const, score: 25, count: 8 },
    ];
    let sessionCounter = 0;
    for (const ls of leadClasses) {
      for (let i = 0; i < ls.count; i++) {
        sessionCounter++;
        const sid = `dash-lead-session-${sessionCounter}`;
        const existingSession = await ctx.db
          .query("sessions")
          .withIndex("by_sessionId", (q) => q.eq("sessionId", sid))
          .first();
        if (!existingSession) {
          await ctx.db.insert("sessions", {
            sessionId: sid, storeId,
            visitorCookie: `dash-lead-cookie-${sessionCounter}`,
            createdAt: now - (sessionCounter * day),
            lastSeen: now - (sessionCounter * day) + 600000,
            pageUrl: sessionCounter % 2 === 0 ? "/shop" : "/product/hoodie",
            productViews: [],
            state: sessionCounter % 3 === 0 ? "active" : sessionCounter % 3 === 1 ? "resolved" : "dismissed",
            messageCount: Math.floor(2 + Math.random() * 10),
            leadScore: {
              total: ls.score + Math.floor(Math.random() * 10 - 5),
              needClarity: Math.floor(Math.random() * 30),
              budgetFit: Math.floor(Math.random() * 30),
              timelineUrgency: Math.floor(Math.random() * 30),
              authorityLevel: Math.floor(Math.random() * 20),
              engagementScore: Math.floor(Math.random() * 40),
              classification: ls.classification,
            },
            currentStage: (["icebreaker", "preference_discovery", "recommendation", "commitment_building"] as const)[Math.floor(Math.random() * 4)],
            conversationNumber: sessionCounter,
          });
        }
      }
    }

    return {
      success: true,
      stats: {
        qaPairs: qaPairs.length,
        objections: objections.length,
        abTests: 3,
        regressionTests: regressionTests.length,
        metricSnapshots: 31,
        revenueAttributions: 35,
        feedback: 2,
        leadScoreSessions: sessionCounter,
      },
    };
  },
});
