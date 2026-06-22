import { v } from 'convex/values';
import { internalAction, internalMutation, internalQuery, mutation, query } from './_generated/server';
import { api, internal } from './_generated/api';
import { paginationOptsValidator } from 'convex/server';

export const getConfig = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const config = await ctx.db
      .query('webhookConfigs')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!config) return null;
    return {
      webhookUrl: config.webhookUrl,
      authHeader: config.authHeader,
      enabled: config.enabled,
      updatedAt: config.updatedAt,
    };
  },
});

export const updateConfig = mutation({
  args: {
    storeId: v.string(),
    webhookUrl: v.string(),
    authHeader: v.optional(v.string()),
    enabled: v.boolean(),
  },
  handler: async (ctx, args) => {
    if (!args.webhookUrl.toLowerCase().startsWith('https://')) {
      return { success: false, error: 'webhookUrl must be HTTPS' };
    }

    const existing = await ctx.db
      .query('webhookConfigs')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();

    const data = {
      storeId: args.storeId,
      webhookUrl: args.webhookUrl,
      authHeader: args.authHeader,
      enabled: args.enabled,
      updatedAt: Date.now(),
    };

    if (existing) {
      await ctx.db.patch(existing._id, data);
    } else {
      await ctx.db.insert('webhookConfigs', data);
    }

    return { success: true };
  },
});

export const deliverPayload = internalAction({
  args: {
    storeId: v.string(),
    sessionId: v.string(),
    attempt: v.number(),
  },
  handler: async (ctx, args) => {
    const config = await ctx.runQuery(internal.crmWebhook.getConfigInternal, { storeId: args.storeId });
    if (!config || !config.enabled) return;

    const session = await ctx.runQuery(internal.sessions.getSessionInternal, { sessionId: args.sessionId });
    if (!session) return;

    const messages = await ctx.runQuery(api.messages.listBySession, {
      sessionId: args.sessionId,
      storeId: args.storeId,
      paginationOpts: { numItems: 200, cursor: null },
    });

    const deliveryId = await ctx.runMutation(internal.crmWebhook.logDelivery, {
      storeId: args.storeId,
      sessionId: args.sessionId,
      attempt: args.attempt,
    });

    const transcript = messages.page.map((m: { role: string; content: string; timestamp: number; intent?: string | null }) => ({
      role: m.role,
      content: m.content,
      timestamp: new Date(m.timestamp).toISOString(),
      intent: m.intent || null,
    }));

    const payload = {
      type: 'conversation.completed',
      event_id: `evt_${crypto.randomUUID()}`,
      timestamp: new Date().toISOString(),
      data: {
        storeId: args.storeId,
        sessionId: args.sessionId,
        transcript,
        leadScore: session.leadScore?.total ?? null,
        products: [],
        objections: [],
        intent: 'neutral_browse',
        conversationUrl: `https://example.com/wp-admin/admin.php?page=conversell#/transcripts/${args.sessionId}`,
      },
    };

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (config.authHeader) {
        headers['Authorization'] = config.authHeader;
      }

      const response = await fetch(config.webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const responseBody = await response.text();

      if (response.ok) {
        const now = Date.now();
        await ctx.runMutation(internal.crmWebhook.updateDeliveryStatus, {
          deliveryId,
          status: 'delivered',
          responseStatus: response.status,
          responseBody: responseBody.slice(0, 500),
          deliveryConfirmedAt: now,
        });
      } else if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        await ctx.runMutation(internal.crmWebhook.updateDeliveryStatus, {
          deliveryId,
          status: 'failed',
          responseStatus: response.status,
          responseBody: responseBody.slice(0, 500),
          errorMessage: `HTTP ${response.status}: ${responseBody.slice(0, 200)}`,
        });
      } else {
        const nextAttempt = args.attempt + 1;
        if (nextAttempt <= 4) {
          const backoff = [1000, 5000, 25000][args.attempt - 1] || 25000;
          await ctx.runMutation(internal.crmWebhook.updateDeliveryStatus, {
            deliveryId,
            status: 'pending',
            responseStatus: response.status,
            responseBody: responseBody.slice(0, 500),
          });
          await ctx.scheduler.runAfter(backoff, internal.crmWebhook.deliverPayload, {
            storeId: args.storeId,
            sessionId: args.sessionId,
            attempt: nextAttempt,
          });
        } else {
          await ctx.runMutation(internal.crmWebhook.updateDeliveryStatus, {
            deliveryId,
            status: 'failed',
            responseStatus: response.status,
            responseBody: responseBody.slice(0, 500),
            errorMessage: `Max attempts (4) reached. Last response: ${response.status}`,
          });
        }
      }
    } catch (err: any) {
      const nextAttempt = args.attempt + 1;
      if (nextAttempt <= 4) {
        const backoff = [1000, 5000, 25000][args.attempt - 1] || 25000;
        await ctx.scheduler.runAfter(backoff, internal.crmWebhook.deliverPayload, {
          storeId: args.storeId,
          sessionId: args.sessionId,
          attempt: nextAttempt,
        });
      } else {
        await ctx.runMutation(internal.crmWebhook.updateDeliveryStatus, {
          deliveryId,
          status: 'failed',
          errorMessage: `Network error after 4 attempts: ${err.message}`,
        });
      }
    }
  },
});

export const logDelivery = internalMutation({
  args: {
    storeId: v.string(),
    sessionId: v.string(),
    attempt: v.number(),
  },
  handler: async (ctx, args) => {
    return ctx.db.insert('webhookDeliveries', {
      storeId: args.storeId,
      sessionId: args.sessionId,
      attempt: args.attempt,
      status: 'pending',
      attemptedAt: Date.now(),
    });
  },
});

export const updateDeliveryStatus = internalMutation({
  args: {
    deliveryId: v.id('webhookDeliveries'),
    status: v.union(v.literal('pending'), v.literal('delivered'), v.literal('failed')),
    responseStatus: v.optional(v.number()),
    responseBody: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    deliveryConfirmedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const patch: Record<string, any> = { status: args.status };
    if (args.responseStatus !== undefined) patch.responseStatus = args.responseStatus;
    if (args.responseBody !== undefined) patch.responseBody = args.responseBody;
    if (args.errorMessage !== undefined) patch.errorMessage = args.errorMessage;
    if (args.deliveryConfirmedAt !== undefined) patch.deliveryConfirmedAt = args.deliveryConfirmedAt;
    await ctx.db.patch(args.deliveryId, patch);
  },
});

export const getConfigInternal = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query('webhookConfigs')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
  },
});

export const getDeliveryLog = query({
  args: {
    storeId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    return ctx.db
      .query('webhookDeliveries')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .order('desc')
      .paginate(args.paginationOpts);
  },
});

export const retryDelivery = mutation({
  args: {
    deliveryId: v.id('webhookDeliveries'),
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.storeId !== args.storeId) {
      return { success: false, error: 'not_found' };
    }
    if (delivery.status !== 'failed') {
      return { success: false, error: 'not_failed' };
    }

    await ctx.scheduler.runAfter(0, internal.crmWebhook.deliverPayload, {
      storeId: args.storeId,
      sessionId: delivery.sessionId,
      attempt: 1,
    });

    return { success: true };
  },
});
