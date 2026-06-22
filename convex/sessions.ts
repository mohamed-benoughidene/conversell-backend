import { v } from 'convex/values';
import { mutation, query, internalMutation, internalQuery, type DatabaseWriter, type DatabaseReader } from './_generated/server';
import { validateTransition } from './stateMachine';
import { rateLimiter } from './rateLimiter';
import { internal } from './_generated/api';

export function mapPersuasionDisabled(persuasionDisabled: boolean | undefined | null): boolean {
  return persuasionDisabled === true;
}

export const SIGNAL_TYPES = [
  'dwell',
  'exitIntent',
  'scrollConfusion',
  'productComparison',
  'addThenRemove',
  'pricingRevisit',
  'reviewTabSwitch',
  'emptyCartBrowse',
  'cartDwell',
  'searchNoClick',
  'imageZoom',
  'collectionStagnation',
  'pageNoActivity',
  'cartToggle',
  'sectionDwell',
  'productRevisit',
  'contentDwell',
  'scrollSmoothness',
  'mouseIdleBurst',
  'rageClick',
  'deviceFingerprint',
] as const;

export type SignalType = typeof SIGNAL_TYPES[number];

const SIGNAL_KEY_MAP: Record<string, string> = {
  dwell: 'dwell',
  exit_intent: 'exitIntent',
  scroll_confusion: 'scrollConfusion',
  product_comparison: 'productComparison',
  add_then_remove: 'addThenRemove',
  pricing_revisit: 'pricingRevisit',
  review_tab_switch: 'reviewTabSwitch',
  empty_cart_browse: 'emptyCartBrowse',
  cart_dwell: 'cartDwell',
  search_no_click: 'searchNoClick',
  image_zoom: 'imageZoom',
  collection_stagnation: 'collectionStagnation',
  page_no_activity: 'pageNoActivity',
  cart_toggle: 'cartToggle',
  section_dwell: 'sectionDwell',
  product_revisit: 'productRevisit',
  content_dwell: 'contentDwell',
  scroll_smoothness: 'scrollSmoothness',
  mouse_idle_burst: 'mouseIdleBurst',
  rage_click: 'rageClick',
  device_fingerprint: 'deviceFingerprint',
};

const CONSENT_NOTICE = "\n\nBy chatting, you agree I can remember this conversation for 90 days to help you.";
const FAST_PROBE_TEMPLATES: Record<string, string> = {
  cartDwell: `I see you've been on your cart page for a bit - need any help checking out?${CONSENT_NOTICE}`,
  addThenRemove: `I noticed you added something to your cart and then removed it - was something unclear? Let me know if I can help.${CONSENT_NOTICE}`,
  scrollConfusion: `I noticed you've been scrolling back and forth - can I help you find what you're looking for?${CONSENT_NOTICE}`,
  productComparison: `I see you've been comparing products - want me to help you decide which one fits best?${CONSENT_NOTICE}`,
  searchNoClick: `Looking for something specific? Let me know and I can help point you in the right direction.${CONSENT_NOTICE}`,
  exitIntent: `Wait - before you go, is there anything I can help you with?${CONSENT_NOTICE}`,
};

function mapSignalKey(signalType: string): string {
  const mapped = SIGNAL_KEY_MAP[signalType];
  if (!mapped) {
    console.warn(`Unknown signal type: "${signalType}" — using as-is`);
    return signalType;
  }
  return mapped;
}

async function getSessionBySessionId(
  db: DatabaseWriter | DatabaseReader,
  sessionId: string
) {
  return db
    .query('sessions')
    .withIndex('by_sessionId', q => q.eq('sessionId', sessionId))
    .first();
}

async function hashCookie(value: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(value);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

export const upsertSession = mutation({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
    pageUrl: v.string(),
    referrer: v.string(),
    userAgent: v.string(),
    transient: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    if (!args.sessionId || !args.storeId) {
      throw new Error('sessionId and storeId are required');
    }

    const existing = await getSessionBySessionId(ctx.db, args.sessionId);

    if (existing) {
      await upsertSessionHeartbeat(ctx.db, existing.sessionId, existing.storeId, Date.now(), args.pageUrl ?? existing.pageUrl);
      return { sessionId: existing.sessionId, state: existing.state };
    }

    const now = Date.now();
    const hashedCookie = await hashCookie(args.sessionId);

    const priorSession = await ctx.db
      .query('sessions')
      .withIndex('by_storeId_visitorCookie', q => q.eq('storeId', args.storeId).eq('visitorCookie', hashedCookie))
      .order('desc')
      .first();
    const inheritedPersuasionDisabled = priorSession?.persuasionDisabled === true;

    const counter = await ctx.db
      .query('sessionCounters')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    const conversationNumber = counter?.nextNumber ?? 1;
    if (counter) {
      await ctx.db.patch(counter._id, { nextNumber: counter.nextNumber + 1 });
    } else {
      await ctx.db.insert('sessionCounters', { storeId: args.storeId, nextNumber: 2 });
    }

    await ctx.db.insert('sessions', {
      sessionId: args.sessionId,
      storeId: args.storeId,
      visitorCookie: hashedCookie,
      createdAt: now,
      lastSeen: now,
      pageUrl: args.pageUrl,
      referrer: args.referrer || undefined,
      userAgent: args.userAgent || undefined,
      productViews: [],
      state: 'idle',
      conversationNumber,
      ...(args.transient ? { transient: true } : {}),
      ...(inheritedPersuasionDisabled ? { persuasionDisabled: true } : {}),
    });

    const activeTest = await ctx.db
      .query('abTests')
      .withIndex('by_storeId_status', q => q.eq('storeId', args.storeId).eq('status', 'active'))
      .first();
    if (activeTest) {
      const variant = Math.random() < 0.5 ? 'A' : 'B';
      await ctx.runMutation(internal.abTesting.assignVariant, {
        sessionId: args.sessionId,
        storeId: args.storeId,
        testId: activeTest._id,
        variant,
      });
    }

    return { sessionId: args.sessionId, state: 'idle' };
  },
});

export const markTransient = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!existing) throw new Error('Session not found');
    await ctx.db.patch(existing._id, { transient: true });
    return { success: true };
  },
});

export const getSession = query({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const doc = await getSessionBySessionId(ctx.db, args.sessionId);

    if (!doc) return null;

    const lastAgentMsg = doc.messages?.length
      ? [...doc.messages].reverse().find((m: any) => m.role === 'agent')
      : null;

    return {
      sessionId: doc.sessionId,
      state: doc.state,
      conversationId: doc.conversationId,
      probeAlreadyFired: doc.probeAlreadyFired ?? false,
      pendingProbe: doc.state === 'probing' && lastAgentMsg ? lastAgentMsg.content : null,
    };
  },
});

export const getSessionMessages = query({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const msgs = await ctx.db
      .query('messages')
      .withIndex('by_session', q => q.eq('sessionId', args.sessionId))
      .order('asc')
      .collect();
    return msgs.map(m => ({
      text: m.content,
      isVisitor: m.role === 'visitor',
      ...(m.productCards ? { productCards: m.productCards } : {}),
    }));
  },
});

export const updateLastSeen = mutation({
  args: {
    sessionId: v.string(),
    pageUrl: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);
    if (existing) {
      await upsertSessionHeartbeat(ctx.db, existing.sessionId, existing.storeId, Date.now(), args.pageUrl);
    }
  },
});

export const addProductView = mutation({
  args: {
    sessionId: v.string(),
    productId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);

    if (existing) {
      const deduped = [...new Set([...existing.productViews, args.productId])];
      await ctx.db.patch(existing._id, {
        productViews: deduped.slice(-50),
      });
      await upsertSessionHeartbeat(ctx.db, existing.sessionId, existing.storeId, Date.now(), existing.pageUrl);
    }
  },
});

export const setState = mutation({
  args: {
    sessionId: v.string(),
    newState: v.union(
      v.literal('idle'),
      v.literal('probing'),
      v.literal('active'),
      v.literal('paused'),
      v.literal('dismissed'),
      v.literal('resolved')
    ),
    triggeredBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);

    if (!existing) {
      throw new Error(`Session not found: ${args.sessionId}`);
    }

    if (existing.state === args.newState) {
      return { previousState: existing.state, newState: args.newState };
    }

    validateTransition(existing.state, args.newState);

    const patch: { state: 'idle' | 'probing' | 'active' | 'paused' | 'dismissed' | 'resolved'; lastProbeSent?: number } = { state: args.newState };

    if (args.newState === 'probing') {
      patch.lastProbeSent = Date.now();
    }

    await ctx.db.patch(existing._id, patch);

    if (args.newState === 'resolved' || args.newState === 'dismissed') {
      const webhookConfig = await ctx.db
        .query('webhookConfigs')
        .withIndex('by_storeId', q => q.eq('storeId', existing.storeId))
        .first();
      if (webhookConfig?.enabled) {
        await ctx.scheduler.runAfter(0, internal.crmWebhook.deliverPayload, {
          storeId: existing.storeId,
          sessionId: args.sessionId,
          attempt: 1,
        });
      }
    }

    return { previousState: existing.state, newState: args.newState };
  },
});

export const dismissSession = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);

    if (!existing) {
      throw new Error(`Session not found: ${args.sessionId}`);
    }

    if (existing.state === 'dismissed') {
      return { previousState: existing.state, newState: 'dismissed' as const };
    }

    validateTransition(existing.state, 'dismissed');

    await ctx.db.patch(existing._id, { state: 'dismissed' });

    return { previousState: existing.state, newState: 'dismissed' as const };
  },
});

export const reportCartEvent = mutation({
  args: {
    sessionId: v.string(),
    productId: v.string(),
    action: v.union(v.literal('added'), v.literal('removed')),
  },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);

    if (!existing) return { success: false, reason: 'session_not_found' };

    if (args.action === 'added') {
      if (existing.state !== 'resolved') {
        validateTransition(existing.state, 'resolved');
      }
      await ctx.db.patch(existing._id, {
        state: 'resolved',
        productViews: [...existing.productViews, args.productId],
      });
      await upsertSessionHeartbeat(ctx.db, existing.sessionId, existing.storeId, Date.now(), existing.pageUrl);

      const webhookConfig = await ctx.db
        .query('webhookConfigs')
        .withIndex('by_storeId', q => q.eq('storeId', existing.storeId))
        .first();
      if (webhookConfig?.enabled) {
        await ctx.scheduler.runAfter(0, internal.crmWebhook.deliverPayload, {
          storeId: existing.storeId,
          sessionId: args.sessionId,
          attempt: 1,
        });
      }
    }
  },
});

const ALL_SIGNAL_TYPES = [
  'dwell', 'exit_intent', 'scroll_confusion', 'product_comparison',
  'add_then_remove', 'pricing_revisit', 'review_tab_switch', 'empty_cart_browse',
  'cart_dwell', 'search_no_click', 'image_zoom', 'collection_stagnation',
  'page_no_activity', 'cart_toggle', 'section_dwell', 'product_revisit',
  'content_dwell', 'scroll_smoothness', 'mouse_idle_burst', 'rage_click',
  'device_fingerprint',
] as const;

const signalTypeValidator = v.union(
  ...ALL_SIGNAL_TYPES.map(t => v.literal(t))
);

async function upsertSessionSignal(
  db: DatabaseWriter,
  sessionId: string,
  storeId: string,
  signalType: string,
  entry: {
    firstFiredAt: number;
    lastFiredAt: number;
    probeTriggered: boolean;
    stale?: boolean;
    pageContext?: { postid?: string; url?: string };
  },
) {
  const existing = await db
    .query('sessionSignals')
    .withIndex('by_sessionId_signalType', q => q.eq('sessionId', sessionId).eq('signalType', signalType))
    .first();
  if (existing) {
    await db.patch(existing._id, { ...entry, count: existing.count + 1 });
  } else {
    await db.insert('sessionSignals', {
      sessionId,
      storeId,
      signalType,
      ...entry,
      count: 1,
    });
  }
}

async function readSessionSignals(
  db: DatabaseReader,
  sessionId: string,
  fallback?: Record<string, any>,
): Promise<Record<string, any> | undefined> {
  const rows = await db
    .query('sessionSignals')
    .withIndex('by_sessionId', q => q.eq('sessionId', sessionId))
    .take(50);
  if (rows.length > 0) {
    const result: Record<string, any> = { ...fallback };
    for (const row of rows) {
      const { sessionId: _, storeId: __, signalType, ...entry } = row;
      result[signalType] = entry;
    }
    return result;
  }
  return fallback;
}

async function upsertSessionHeartbeat(
  db: DatabaseWriter,
  sessionId: string,
  storeId: string,
  lastSeen: number,
  pageUrl: string,
) {
  const existing = await db
    .query('sessionHeartbeats')
    .withIndex('by_sessionId', q => q.eq('sessionId', sessionId))
    .first();
  if (existing) {
    await db.patch(existing._id, { lastSeen, pageUrl });
  } else {
    await db.insert('sessionHeartbeats', { sessionId, storeId, lastSeen, pageUrl });
  }
}

async function getHeartbeat(db: DatabaseReader, sessionId: string): Promise<{ lastSeen: number; pageUrl: string } | null> {
  const hb = await db
    .query('sessionHeartbeats')
    .withIndex('by_sessionId', q => q.eq('sessionId', sessionId))
    .first();
  return hb ? { lastSeen: hb.lastSeen, pageUrl: hb.pageUrl } : null;
}

export const getSessionSignals = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    return readSessionSignals(ctx.db, args.sessionId);
  },
});

const signalEntrySchema = v.object({
  firstFiredAt: v.number(),
  lastFiredAt: v.number(),
  probeTriggered: v.boolean(),
  stale: v.optional(v.boolean()),
  pageContext: v.optional(v.object({ postid: v.optional(v.string()), url: v.optional(v.string()) })),
});

export const recordSessionSignal = internalMutation({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
    signalType: v.string(),
    entry: signalEntrySchema,
  },
  handler: async (ctx, args) => {
    await upsertSessionSignal(ctx.db, args.sessionId, args.storeId, args.signalType, args.entry);
  },
});

export const reportSignal = mutation({
  args: {
    sessionId: v.string(),
    signalType: signalTypeValidator,
    metadata: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const rateCheck = await rateLimiter.check(ctx, 'reportSignalPerType', { key: args.sessionId + ':' + args.signalType });
    if (!rateCheck.ok) return { success: false, probeMessage: null };
    await rateLimiter.limit(ctx, 'reportSignalPerType', { key: args.sessionId + ':' + args.signalType, throws: false });

    const sessionRateCheck = await rateLimiter.check(ctx, 'reportSignalPerSession', { key: args.sessionId });
    if (!sessionRateCheck.ok) return { success: false, probeMessage: null };
    await rateLimiter.limit(ctx, 'reportSignalPerSession', { key: args.sessionId, throws: false });

    const existing = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!existing) return { success: false, probeMessage: null };

    const signalKey = mapSignalKey(args.signalType);
    const metadata = args.metadata ?? {};
    const timestamp = metadata?.timestamp ?? Date.now();

    const existingSignal = await ctx.db
      .query('sessionSignals')
      .withIndex('by_sessionId_signalType', q => q.eq('sessionId', args.sessionId).eq('signalType', signalKey))
      .first();

    const firstFiredAt = existingSignal?.firstFiredAt ?? timestamp;
    const lastFiredAt = timestamp;
    const count = (existingSignal?.count ?? 0) + 1;
    const probeTriggered = existingSignal?.probeTriggered ?? false;
    const stale = typeof metadata.stale === 'boolean' ? metadata.stale : existingSignal?.stale;
    const rawPageContext = metadata.pageContext;
    const pageContext = rawPageContext !== undefined && typeof rawPageContext === 'object' && !Array.isArray(rawPageContext)
      ? rawPageContext
      : existingSignal?.pageContext;

    const isFastProbe = !existing.probeAlreadyFired && FAST_PROBE_TEMPLATES[signalKey] !== undefined;

    const entry = {
      firstFiredAt,
      lastFiredAt,
      probeTriggered: isFastProbe ? true : probeTriggered,
      ...(stale !== undefined ? { stale } : {}),
      ...(pageContext !== undefined ? { pageContext } : {}),
    };
    await ctx.scheduler.runAfter(0, internal.sessions.recordSessionSignal, {
      sessionId: args.sessionId,
      storeId: existing.storeId,
      signalType: signalKey,
      entry,
    });

    if (typeof metadata.pageUrl === 'string') {
      await upsertSessionHeartbeat(ctx.db, args.sessionId, existing.storeId, Date.now(), metadata.pageUrl);
    }

    // Dual-write: inline signals on session doc for immediate read-back
    const existingSignals = (existing as any).signals ?? {};
    const updatedSignals: Record<string, any> = {
      ...existingSignals,
      [signalKey]: {
        firstFiredAt,
        lastFiredAt,
        count,
        probeTriggered: isFastProbe ? true : probeTriggered,
        ...(stale !== undefined ? { stale } : {}),
        ...(pageContext !== undefined ? { pageContext } : {}),
      },
    };

    const patch: Record<string, any> = { signals: updatedSignals };

    if (isFastProbe) {
      validateTransition(existing.state, 'probing');
      patch.messages = [...(existing.messages || []), {
        role: 'agent' as const,
        content: FAST_PROBE_TEMPLATES[signalKey],
        timestamp: Date.now(),
      }].slice(-10);
      patch.messageCount = (existing.messageCount ?? 0) + 1;
      patch.state = 'probing';
      patch.probeAlreadyFired = true;
      patch.lastProbeSent = Date.now();
      await ctx.scheduler.runAfter(60_000, internal.sessions.autoDismissSingleProbe, { sessionId: args.sessionId, scheduledAt: Date.now() });
    }

    await ctx.db.patch(existing._id, patch);

    if (!existing.probeAlreadyFired && !FAST_PROBE_TEMPLATES[signalKey]) {
      await ctx.scheduler.runAfter(0, internal.conversation.evaluateSignals, { sessionId: args.sessionId });
    }

    if (isFastProbe) {
      return { success: true, probeMessage: FAST_PROBE_TEMPLATES[signalKey] };
    }

    return { success: true, probeMessage: null };
  },
});

export const setActiveResearch = mutation({
  args: {
    sessionId: v.string(),
    active: v.boolean(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('activeResearchFlags')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, { active: args.active });
    } else {
      await ctx.db.insert('activeResearchFlags', {
        sessionId: args.sessionId,
        active: args.active,
      });
    }
  },
});

export const setProbeFlags = internalMutation({
  args: {
    sessionId: v.string(),
    signalType: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!existing) return;

    const signalKey = mapSignalKey(args.signalType);

    await upsertSessionSignal(ctx.db, args.sessionId, existing.storeId, signalKey, {
      firstFiredAt: Date.now(),
      lastFiredAt: Date.now(),
      probeTriggered: true,
    });

    await ctx.db.patch(existing._id, {
      probeAlreadyFired: true,
    });
  },
});

export const resolveSession = internalMutation({
  args: {
    sessionId: v.string(),
    orderId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!existing) return;

    if (existing.state !== 'resolved') {
      validateTransition(existing.state, 'resolved');
    }

    const patch: Record<string, unknown> = { orderId: args.orderId, resolvedAt: Date.now() };
    if (existing.state !== 'resolved') {
      patch.state = 'resolved';
    }
    await ctx.db.patch(existing._id, patch);

    const webhookConfig = await ctx.db
      .query('webhookConfigs')
      .withIndex('by_storeId', q => q.eq('storeId', existing.storeId))
      .first();
    if (webhookConfig?.enabled) {
      await ctx.scheduler.runAfter(0, internal.crmWebhook.deliverPayload, {
        storeId: existing.storeId,
        sessionId: args.sessionId,
        attempt: 1,
      });
    }
  },
});

export const resolveSessionFromOrder = mutation({
  args: {
    sessionId: v.string(),
    orderId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!existing) return { success: false, reason: 'session_not_found' };

    if (existing.state !== 'resolved') {
      validateTransition(existing.state, 'resolved');
    }

    const patch: Record<string, unknown> = { orderId: args.orderId, resolvedAt: Date.now() };
    if (existing.state !== 'resolved') {
      patch.state = 'resolved';
    }
    await ctx.db.patch(existing._id, patch);

    const webhookConfig = await ctx.db
      .query('webhookConfigs')
      .withIndex('by_storeId', q => q.eq('storeId', existing.storeId))
      .first();
    if (webhookConfig?.enabled) {
      await ctx.scheduler.runAfter(0, internal.crmWebhook.deliverPayload, {
        storeId: existing.storeId,
        sessionId: args.sessionId,
        attempt: 1,
      });
    }

    return { success: true };
  },
});

export const getSessionInternal = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const doc = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!doc) return null;

    const [hb, fullMessages, activeResearchFlag, signals] = await Promise.all([
      getHeartbeat(ctx.db, args.sessionId),
      ctx.db
        .query('messages')
        .withIndex('by_session', q => q.eq('sessionId', args.sessionId))
        .order('asc')
        .take(100),
      ctx.db
        .query('activeResearchFlags')
        .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
        .first(),
      readSessionSignals(ctx.db, args.sessionId, doc.signals),
    ]);

    return {
      _id: doc._id,
      sessionId: doc.sessionId,
      storeId: doc.storeId,
      visitorCookie: doc.visitorCookie,
      conversationId: doc.conversationId,
      state: doc.state,
      createdAt: doc.createdAt,
      lastSeen: hb?.lastSeen ?? doc.lastSeen,
      pageUrl: hb?.pageUrl ?? doc.pageUrl,
      productViews: doc.productViews,
      orderId: doc.orderId,
      resolvedAt: doc.resolvedAt,
      persuasionDisabled: mapPersuasionDisabled(doc.persuasionDisabled),
      messages: fullMessages.map(m => ({
        role: m.role as 'visitor' | 'agent',
        content: m.content,
        thought: m.thought ?? null,
        intent: m.intent ?? null,
        action: m.action ?? null,
        qualificationStage: m.qualificationStage ?? null,
        language: m.language ?? null,
        timestamp: m.timestamp,
        persona: m.persona ?? null,
        decisionStyle: m.decisionStyle ?? null,
        persuasionTechnique: m.persuasionTechnique ?? null,
      })),
      signals: signals as Record<string, {
        firstFiredAt: number;
        lastFiredAt: number;
        count: number;
        probeTriggered: boolean;
      }> | undefined,
      probeAlreadyFired: doc.probeAlreadyFired,
      probeTriggerReason: doc.probeTriggerReason as {
        chosenSignal: string;
        evidenceScore: number;
        contenders: Array<{ signalType: string; score: number }>;
      } | undefined,
      activeResearch: activeResearchFlag?.active ?? false,
      currentStage: doc.currentStage,
      regressionCount: doc.regressionCount,
      stageHistory: doc.stageHistory as string[] | undefined,
      circuitOpen: doc.circuitOpen,
      consecutiveFailures: doc.consecutiveFailures,
      leadScore: doc.leadScore,
    };
  },
});

export const updateStage = internalMutation({
  args: {
    sessionId: v.string(),
    currentStage: v.optional(v.string()),
    regressionCount: v.optional(v.number()),
    stageHistory: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const doc = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!doc) return;
    const patch: Record<string, any> = {};
    if (args.currentStage !== undefined) patch.currentStage = args.currentStage;
    if (args.regressionCount !== undefined) patch.regressionCount = args.regressionCount;
    if (args.stageHistory !== undefined) patch.stageHistory = args.stageHistory;
    await ctx.db.patch(doc._id, patch);
  },
});

// Test helper — used by tests/phase0.sh to simulate old probe for auto-dismiss
export const testSetLastProbeSent = mutation({
  args: { sessionId: v.string(), timestamp: v.number() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!existing) return;
    await ctx.db.patch(existing._id, { lastProbeSent: args.timestamp });
  },
});

export const getCircuitState = query({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const doc = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!doc) return null;
    return {
      consecutiveFailures: doc.consecutiveFailures ?? 0,
      circuitOpen: doc.circuitOpen ?? false,
      totalCost: doc.totalCost ?? 0,
    };
  },
});

export const incrementFailures = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const doc = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!doc) return { circuitOpen: false, failureCount: 0 };
    const failures = (doc.consecutiveFailures ?? 0) + 1;
    const circuitOpen = failures >= 3;
    await ctx.db.patch(doc._id, {
      consecutiveFailures: failures,
      circuitOpen,
      successStreak: 0,
    });
    return { circuitOpen, failureCount: failures };
  },
});

export const resetFailures = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const doc = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!doc) return;
    const streak = (doc.successStreak ?? 0) + 1;
    if (streak >= 2) {
      await ctx.db.patch(doc._id, {
        consecutiveFailures: 0,
        circuitOpen: false,
        successStreak: 0,
      });
    } else {
      await ctx.db.patch(doc._id, {
        successStreak: streak,
      });
    }
  },
});

export const updateSessionCost = internalMutation({
  args: { sessionId: v.string(), totalCost: v.number(), embeddingCost: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const doc = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!doc) return;
    const existingTotal = doc.totalCost ?? 0;
    const newTotal = args.totalCost + (args.embeddingCost ?? 0);
    const delta = newTotal - existingTotal;
    await ctx.db.patch(doc._id, { totalCost: newTotal });

    if (delta > 0) {
      const store = await ctx.db
        .query('stores')
        .withIndex('by_storeId', q => q.eq('storeId', doc.storeId))
        .first();
      if (store) {
        await ctx.db.patch(store._id, {
          totalAiCost: (store.totalAiCost ?? 0) + delta,
          totalSessions: (store.totalSessions ?? 0) + (existingTotal === 0 ? 1 : 0),
        });
      }
    }
  },
});

export const getLeadScoreOverview = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const storeSessions = await ctx.db
      .query('sessions')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .order('desc')
      .take(1000);
    let hot = 0, warm = 0, cold = 0;
    let total = 0;
    for (const s of storeSessions) {
      if (!s.leadScore) continue;
      total++;
      if (s.leadScore.classification === 'hot') hot++;
      else if (s.leadScore.classification === 'warm') warm++;
      else if (s.leadScore.classification === 'cold') cold++;
    }
    return { hot, warm, cold, total };
  },
});

export const listRecentSessions = query({
  args: {
    storeId: v.string(),
    paginationOpts: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const allSessions = await ctx.db
      .query('sessions')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .order('desc')
      .take(100);
    const sessions = allSessions.slice(0, 50);
    return sessions.map(s => {
      const msgs = (s.messages || []) as Array<{ role: string; timestamp: number }>;
      const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      return {
        _id: s._id,
        sessionId: s.sessionId,
        conversationNumber: s.conversationNumber ?? 0,
        state: s.state,
        leadScore: s.leadScore,
        currentStage: s.currentStage,
        _creationTime: s._creationTime,
        lastMessageTimestamp: lastMsg?.timestamp ?? s._creationTime,
      };
    });
  },
});

export const getLeadScoreBreakdown = query({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const doc = await getSessionBySessionId(ctx.db, args.sessionId);
    if (!doc) return null;
    return doc.leadScore ?? null;
  },
});

export const autoDismissProbes = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    let dismissed = 0;

    const probingSession = await ctx.db
      .query('sessions')
      .withIndex('by_state', q => q.eq('state', 'probing'))
      .first();
    if (!probingSession) return { dismissed: 0 };

    const page = await ctx.db
      .query('sessions')
      .withIndex('by_state', q => q.eq('state', 'probing'))
      .paginate({ numItems: 100, cursor: args.cursor ?? null });
    const candidates = page.page;

    for (const session of candidates) {
      if (session.lastProbeSent && now - session.lastProbeSent > 60000) {
        validateTransition(session.state, 'dismissed');
        await ctx.db.patch(session._id, { state: 'dismissed' });
        dismissed++;
      }
    }

    if (!page.isDone && dismissed > 0) {
      await ctx.scheduler.runAfter(0, internal.sessions.autoDismissProbes, { cursor: page.continueCursor });
    }

    return { dismissed };
  },
});

export const autoDismissSingleProbe = internalMutation({
  args: { sessionId: v.string(), scheduledAt: v.number() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (!session) return;
    if (session.state !== 'probing') return;
    if (session.lastProbeSent && session.lastProbeSent > args.scheduledAt) return;

    validateTransition(session.state, 'dismissed');
    await ctx.db.patch(session._id, { state: 'dismissed' });
  },
});

export const backfillStoreCosts = mutation({
  args: {},
  handler: async (ctx) => {
    const stores = await ctx.db.query('stores').collect();
    let updated = 0;
    for (const store of stores) {
      const sessions = await ctx.db
        .query('sessions')
        .withIndex('by_storeId', q => q.eq('storeId', store.storeId))
        .collect();
      let totalAiCost = 0;
      let totalSessions = 0;
      for (const session of sessions) {
        const cost = session.totalCost ?? 0;
        if (cost > 0) {
          totalAiCost += cost;
          totalSessions++;
        }
      }
      await ctx.db.patch(store._id, { totalAiCost, totalSessions });
      updated++;
    }
    return { updated };
  },
});
