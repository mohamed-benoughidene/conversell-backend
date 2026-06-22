import { v } from 'convex/values';
import { internalMutation, internalQuery, internalAction } from './_generated/server';
import { internal } from './_generated/api';

const RATE_LIMIT_WINDOW = 60_000;
const RATE_LIMIT_MAX_FAILURES = 5;
const RATE_LIMIT_BAN_DURATION = 300_000;

export async function verifyWooCommerceSignature(
  payload: string,
  signature: string | null,
  webhookSecret: string
): Promise<boolean> {
  if (!signature) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(webhookSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const sig = signature.replace('sha256=', '');
  let expectedSig: Uint8Array;
  try {
    expectedSig = Uint8Array.from(atob(sig), c => c.charCodeAt(0));
  } catch {
    return false;
  }

  return crypto.subtle.verify('HMAC', key, expectedSig as BufferSource, encoder.encode(payload));
}

export const checkRateLimit = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const entry = await ctx.db
      .query('rateLimits')
      .withIndex('by_key', q => q.eq('key', args.key))
      .first();

    if (entry) {
      if (entry.bannedUntil > now) {
        return { allowed: false, retryAfter: Math.ceil((entry.bannedUntil - now) / 1000) };
      }
      if (now - entry.firstFailure > RATE_LIMIT_WINDOW) {
        return { allowed: true };
      }
    }

    return { allowed: true };
  },
});

export const recordFailure = internalMutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const entry = await ctx.db
      .query('rateLimits')
      .withIndex('by_key', q => q.eq('key', args.key))
      .first();

    if (entry && now - entry.firstFailure < RATE_LIMIT_WINDOW) {
      const count = entry.count + 1;
      if (count >= RATE_LIMIT_MAX_FAILURES) {
        await ctx.db.patch(entry._id, {
          count,
          bannedUntil: now + RATE_LIMIT_BAN_DURATION,
        });
      } else {
        await ctx.db.patch(entry._id, { count });
      }
    } else if (entry) {
      await ctx.db.patch(entry._id, { count: 1, firstFailure: now, bannedUntil: 0 });
    } else {
      await ctx.db.insert('rateLimits', {
        key: args.key,
        count: 1,
        firstFailure: now,
        bannedUntil: 0,
      });
    }
  },
});

const SEND_RATE_LIMIT_WINDOW = 60_000;
const SEND_RATE_LIMIT_MAX = 20;

export const checkSendRateLimit = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const key = `sendmsg:${args.sessionId}`;
    const now = Date.now();
    const entry = await ctx.db
      .query('rateLimits')
      .withIndex('by_key', q => q.eq('key', key))
      .first();

    if (entry) {
      if (now - entry.firstFailure > SEND_RATE_LIMIT_WINDOW) {
        return { allowed: true };
      }
      if (entry.count >= SEND_RATE_LIMIT_MAX) {
        return {
          allowed: false,
          retryAfter: Math.ceil((entry.firstFailure + SEND_RATE_LIMIT_WINDOW - now) / 1000),
        };
      }
    }

    return { allowed: true };
  },
});

export const recordSendRequest = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    const key = `sendmsg:${args.sessionId}`;
    const now = Date.now();
    const entry = await ctx.db
      .query('rateLimits')
      .withIndex('by_key', q => q.eq('key', key))
      .first();

    if (entry) {
      if (now - entry.firstFailure > SEND_RATE_LIMIT_WINDOW) {
        await ctx.db.patch(entry._id, { count: 1, firstFailure: now, bannedUntil: 0 });
      } else {
        await ctx.db.patch(entry._id, { count: entry.count + 1 });
      }
    } else {
      await ctx.db.insert('rateLimits', { key, count: 1, firstFailure: now, bannedUntil: 0 });
    }
  },
});

export const cleanupRateLimits = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const entries = await ctx.db.query('rateLimits').collect();
    let removed = 0;
    for (const entry of entries) {
      if (now - entry.firstFailure > RATE_LIMIT_WINDOW && entry.bannedUntil <= now) {
        await ctx.db.delete(entry._id);
        removed++;
      }
    }
    return { removed };
  },
});

export const handleProductWebhook = internalMutation({
  args: { product: v.any(), storeId: v.string() },
  handler: async (ctx, args) => {
    await ctx.runMutation(internal.products.upsertProduct, {
      product: args.product,
      storeId: args.storeId,
    });
  },
});

export const handleProductDeleted = internalMutation({
  args: { productId: v.number(), storeId: v.string() },
  handler: async (ctx, args) => {
    await ctx.runMutation(internal.products.handleProductDeleted, {
      productId: args.productId,
      storeId: args.storeId,
    });
  },
});

export const registerWebhooks = internalAction({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.runQuery(internal.stores.getForSync, { storeId: args.storeId });
    if (!store) throw new Error('Store not found');

    const keys = await ctx.runQuery(internal.stores.getDecryptedApiKeys, { storeId: args.storeId });
    if (!keys) throw new Error('API keys not found');

    const auth = btoa(`${keys.consumerKey}:${keys.consumerSecret}`);
    const baseUrl = `${store.wpSiteUrl.replace(/\/$/, '')}/wp-json/wc/v3`;
    const webhookSecret = crypto.randomUUID();
    const deploymentUrl = process.env.CONVERSELL_DEPLOYMENT_URL || '';

    const topics = ['product.created', 'product.updated', 'product.deleted', 'order.created', 'order.updated'];
    const webhookIds: number[] = [];

    for (const topic of topics) {
      const res = await fetch(`${baseUrl}/webhooks`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: `Conversell - ${topic}`,
          topic,
          delivery_url: `${deploymentUrl}/api/webhooks/woocommerce/${args.storeId}`,
          secret: webhookSecret,
        }),
      });

      if (res.ok) {
        const webhook = await res.json();
        webhookIds.push(webhook.id);
      }
    }

    await ctx.runMutation(internal.webhooks.saveWebhookMetadata, {
      storeId: args.storeId,
      webhookSecret,
      webhookIds,
    });
  },
});

export const saveWebhookMetadata = internalMutation({
  args: {
    storeId: v.string(),
    webhookSecret: v.string(),
    webhookIds: v.array(v.number()),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    await ctx.db.patch(store._id, {
      webhookSecret: args.webhookSecret,
      webhookIds: args.webhookIds,
      updatedAt: Date.now(),
    });
  },
});

export const cleanupWebhooks = internalAction({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.runQuery(internal.stores.getForSync, { storeId: args.storeId });
    if (!store || !store.webhookIds || store.webhookIds.length === 0) return;

    const keys = await ctx.runQuery(internal.stores.getDecryptedApiKeys, { storeId: args.storeId });
    if (!keys) return;

    const auth = btoa(`${keys.consumerKey}:${keys.consumerSecret}`);
    const baseUrl = `${store.wpSiteUrl.replace(/\/$/, '')}/wp-json/wc/v3`;

    for (const webhookId of store.webhookIds) {
      await fetch(`${baseUrl}/webhooks/${webhookId}`, {
        method: 'DELETE',
        headers: { Authorization: `Basic ${auth}` },
      });
    }
  },
});
