import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';
import { api, internal } from './_generated/api';
import { verifyWooCommerceSignature } from './webhooks';
import { polar, polarEvents } from './lib/polar';
import { sendMessage } from './conversation';

const http = httpRouter();

async function verifyAdminToken(ctx: any, request: Request, storeId: string): Promise<boolean> {
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;

  try {
    const store = await ctx.runQuery(internal.stores.getForSync, { storeId });
    if (!store) return false;
    const secret = store.adminSecret;
    if (!secret) return false;
    return token === secret;
  } catch {
    return false;
  }
}

http.route({
  pathPrefix: '/api/webhooks/woocommerce/',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const storeId = url.pathname.replace('/api/webhooks/woocommerce/', '').split('/')[0];
    if (!storeId) {
      return new Response('Missing store ID in URL', { status: 400 });
    }

    const clientIp = request.headers.get('x-forwarded-for') || 'unknown';
    const rateCheck = await ctx.runQuery(internal.webhooks.checkRateLimit, { key: `webhook:${clientIp}` });
    if (!rateCheck.allowed) {
      return new Response('Too Many Requests', {
        status: 429,
        headers: { 'Retry-After': String(rateCheck.retryAfter || 300) },
      });
    }

    const payload = await request.text();
    const signature = request.headers.get('x-wc-webhook-signature');
    const topic = request.headers.get('x-wc-webhook-topic');

    if (!topic) {
      return new Response('Missing webhook topic', { status: 400 });
    }

    const store = await ctx.runQuery(internal.stores.getForSync, { storeId });
    const webhookSecret = store?.webhookSecret;

    if (webhookSecret) {
      const verified = await verifyWooCommerceSignature(payload, signature, webhookSecret);
      if (!verified) {
        const webhookTimestamp = request.headers.get('x-wc-webhook-timestamp');
        if (webhookTimestamp) {
          const ts = parseInt(webhookTimestamp, 10);
          if (!isNaN(ts) && Math.abs(Date.now() - ts * 1000) > 5 * 60 * 1000) {
            return new Response('Stale webhook delivery', { status: 403 });
          }
        }
        await ctx.runMutation(internal.webhooks.recordFailure, { key: `webhook:${clientIp}` });
        return new Response('Unauthorized', { status: 401 });
      }
    } else {
      return new Response('Store not configured', { status: 404 });
    }

    const body = JSON.parse(payload);

    try {
      if (topic.startsWith('product.')) {
        switch (topic) {
          case 'product.created':
          case 'product.updated':
            await ctx.runMutation(internal.products.upsertProduct, { product: body, storeId });
            break;
          case 'product.deleted':
            await ctx.runMutation(internal.products.handleProductDeleted, {
              productId: body.id,
              storeId,
            });
            break;
        }
      } else if (topic.startsWith('order.')) {
        const convSessionId = body.meta_data?.find(
          (m: any) => m.key === '_conv_session_id'
        )?.value;

        if (convSessionId) {
          await ctx.runMutation(internal.sessions.resolveSession, {
            sessionId: convSessionId,
            orderId: String(body.id),
          });

          if (topic === 'order.created') {
            const session = await ctx.runQuery(internal.sessions.getSessionInternal, { sessionId: convSessionId });
            if (session) {
              const messages = await ctx.runQuery(api.messages.listBySession, {
                sessionId: convSessionId,
                storeId: storeId,
                paginationOpts: { numItems: 200, cursor: null },
              });

              const turnCount = Math.ceil(messages.page.length / 2);
              const agentMessages = messages.page.filter((m: any) => m.role === 'agent');
              const lastAgentTimestamp = agentMessages.length > 0
                ? agentMessages[agentMessages.length - 1].timestamp
                : session.createdAt;

              const orderTotal = parseFloat(body.total) || 0;
              if (orderTotal > 0) {
                await ctx.runMutation(internal.analytics.createAttribution, {
                  storeId,
                  orderId: String(body.id),
                  orderTotal,
                  sessionId: convSessionId,
                  conversationId: session.conversationId || convSessionId,
                  turnCount,
                  lastAgentMessageTimestamp: lastAgentTimestamp,
                  attributionTimestamp: Date.now(),
                });
              }
            }
          }
        }

        if (topic === 'order.updated' && body.status) {
          const status = body.status;
          if (status === 'refunded' || status === 'cancelled') {
            await ctx.runMutation(internal.analytics.deactivateAttribution, {
              storeId,
              orderId: String(body.id),
            });
          }
        }
      }
    } catch (error: any) {
      return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }),
});

polar.registerRoutes(http, {
  path: '/api/polar/webhook',
  events: polarEvents,
});

http.route({
  path: '/api/polar/checkout',
  method: 'GET',
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const storeId = url.searchParams.get('storeId');
    if (!storeId) return new Response('Missing storeId', { status: 400 });

    const productKey = url.searchParams.get('productKey') || 'proMonthly';

    try {
      const checkoutUrl = await ctx.runAction(api.lib.polar.generateCheckoutLink, { storeId, productKey });
      if (!checkoutUrl) return new Response('Failed to generate checkout link', { status: 500 });
      return new Response(null, { status: 302, headers: { Location: checkoutUrl } });
    } catch (error: any) {
      return new Response(error.message, { status: 500 });
    }
  }),
});

http.route({
  path: '/api/chat',
  method: 'POST',
  handler: sendMessage,
});

http.route({
  path: '/api/chat',
  method: 'OPTIONS',
  handler: httpAction(async (_ctx, _request) => {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }),
});

http.route({
  path: '/api/polar/portal',
  method: 'GET',
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const storeId = url.searchParams.get('storeId');
    if (!storeId) return new Response('Missing storeId', { status: 400 });

    try {
      const portalUrl = await ctx.runAction(api.lib.polar.generateCustomerPortalUrl, { storeId });
      if (!portalUrl) return new Response('Failed to generate portal URL', { status: 500 });
      return new Response(null, { status: 302, headers: { Location: portalUrl } });
    } catch (error: any) {
      return new Response(error.message, { status: 500 });
    }
  }),
});

http.route({
  path: '/api/qa/save',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    try {
      const body = await request.json() as {
        storeId: string;
        question: string;
        answer: string;
        source: 'dashboard' | 'transcript_review';
        approvedBy: string;
      };
      if (!body.storeId) {
        return new Response(JSON.stringify({ error: 'storeId is required' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      const authed = await verifyAdminToken(ctx, request, body.storeId);
      if (!authed) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
      }
      const result = await ctx.runMutation(internal.qa.upsertQAPair, body);
      return new Response(JSON.stringify({ ok: true, qaId: result.qaId }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error: any) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }),
});

http.route({
  path: '/api/qa/delete',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    try {
      const body = await request.json() as { qaId: string; storeId?: string };
      if (!body.storeId) {
        return new Response(JSON.stringify({ error: 'storeId is required' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      const authed = await verifyAdminToken(ctx, request, body.storeId);
      if (!authed) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
      }
      await ctx.runMutation(internal.qa.deleteQAPair, { qaId: body.qaId as any });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error: any) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }),
});

http.route({
  path: '/api/objections/save',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    try {
      const body = await request.json() as {
        storeId: string;
        objection: string;
        triggerPhrases: string[];
        responseTemplate: string;
        tags: string[];
        variables: Record<string, string>;
      };
      if (!body.storeId) {
        return new Response(JSON.stringify({ error: 'storeId is required' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      const authed = await verifyAdminToken(ctx, request, body.storeId);
      if (!authed) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
      }
      const result = await ctx.runMutation(internal.objections.upsertObjection, body);
      return new Response(JSON.stringify({ ok: true, objectionId: result.objectionId }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error: any) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }),
});

http.route({
  path: '/api/objections/delete',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    try {
      const body = await request.json() as { objectionId: string; storeId?: string };
      if (!body.storeId) {
        return new Response(JSON.stringify({ error: 'storeId is required' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      const authed = await verifyAdminToken(ctx, request, body.storeId);
      if (!authed) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
      }
      await ctx.runMutation(internal.objections.deleteObjection, { objectionId: body.objectionId as any });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error: any) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }),
});

export default http;
