// @vitest-environment edge-runtime
import { vi, describe, it, expect, beforeEach, type Mock } from 'vitest';
import http from './http';

vi.mock('./webhooks', () => ({
  verifyWooCommerceSignature: vi.fn(),
}));

import { verifyWooCommerceSignature } from './webhooks';

function getHandler(path: string, method: string) {
  const match = http.lookup(path, method);
  if (!match) throw new Error(`No handler for ${method} ${path}`);
  return (match[0] as any)._handler as (ctx: any, request: Request) => Promise<Response>;
}

function mockCtx() {
  return { runQuery: vi.fn(), runMutation: vi.fn(), runAction: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('route registration', () => {
  it('registers all expected routes', () => {
    const routes = http.getRoutes();
    const m = new Set(routes.map(([p, m]) => `${m} ${p}`));
    expect(m.has('POST /api/polar/webhook')).toBe(true);
    expect(m.has('GET /api/polar/checkout')).toBe(true);
    expect(m.has('POST /api/chat')).toBe(true);
    expect(m.has('OPTIONS /api/chat')).toBe(true);
    expect(m.has('GET /api/polar/portal')).toBe(true);
    expect(m.has('POST /api/qa/save')).toBe(true);
    expect(m.has('POST /api/qa/delete')).toBe(true);
    expect(m.has('POST /api/objections/save')).toBe(true);
    expect(m.has('POST /api/objections/delete')).toBe(true);
    expect(m.has('POST /api/webhooks/woocommerce/*')).toBe(true);
    expect(routes.length).toBeGreaterThanOrEqual(10);
  });
});

describe('OPTIONS /api/chat (CORS)', () => {
  it('returns 204 with CORS headers for any origin', async () => {
    const handler = getHandler('/api/chat', 'OPTIONS');
    const response = await handler(mockCtx(), new Request('http://localhost/api/chat', { method: 'OPTIONS' }));
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
    expect(response.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');
  });
});

describe('verifyAdminToken (through /api/qa/save)', () => {
  const validBody = { storeId: 'store-1', question: 'Q?', answer: 'A.', source: 'dashboard' as const, approvedBy: 'u' };

  it('returns 401 when no auth header is present', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(validBody), headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
    expect(ctx.runQuery).not.toHaveBeenCalled();
  });

  it('returns 401 when token does not match store adminSecret', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'correct-secret' });
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-secret' },
    }));
    expect(response.status).toBe(401);
    expect(ctx.runQuery).toHaveBeenCalled();
  });

  it('returns 401 when Bearer token is webhookSecret (not adminSecret)', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'admin-secret', webhookSecret: 'webhook-secret' });
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer webhook-secret' },
    }));
    expect(response.status).toBe(401);
  });

  it('returns 200 when Bearer token matches adminSecret (even when webhookSecret differs)', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'admin-secret', webhookSecret: 'webhook-secret' });
    ctx.runMutation.mockResolvedValue({ qaId: 'qa-123' });
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-secret' },
    }));
    expect(response.status).toBe(200);
  });

  it('returns 401 when store has no adminSecret', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({});
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer any-token' },
    }));
    expect(response.status).toBe(401);
  });

  it('returns 200 when token matches adminSecret', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'my-secret' });
    ctx.runMutation.mockResolvedValue({ qaId: 'qa-123' });
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer my-secret' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, qaId: 'qa-123' });
    expect(ctx.runMutation).toHaveBeenCalled();
  });

  it('handles Bearer token with extra whitespace', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'my-secret' });
    ctx.runMutation.mockResolvedValue({ qaId: 'qa-123' });
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer  my-secret  ' },
    }));
    expect(response.status).toBe(200);
  });
});

describe('QA save handler', () => {
  it('returns 400 when storeId is missing', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const response = await handler(mockCtx(), new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify({ question: 'Q?', answer: 'A.', source: 'dashboard', approvedBy: 'u' }),
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('storeId is required');
    expect(response.headers.get('Content-Type')).toBe('application/json');
  });

  it('returns 400 on JSON parse error', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const response = await handler(mockCtx(), new Request('http://localhost/api/qa/save', {
      method: 'POST', body: 'not-json', headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(400);
  });
});

describe('QA delete handler', () => {
  it('returns 400 when storeId is missing', async () => {
    const handler = getHandler('/api/qa/delete', 'POST');
    const response = await handler(mockCtx(), new Request('http://localhost/api/qa/delete', {
      method: 'POST', body: JSON.stringify({ qaId: 'qa-1' }),
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('storeId is required');
  });

  it('returns 200 on successful delete', async () => {
    const handler = getHandler('/api/qa/delete', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'secret' });
    const response = await handler(ctx, new Request('http://localhost/api/qa/delete', {
      method: 'POST', body: JSON.stringify({ qaId: 'qa-1', storeId: 'store-1' }),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe('Objections save handler', () => {
  const validObj = { storeId: 'store-1', objection: 'Too expensive', triggerPhrases: ['pricey'], responseTemplate: 'Value', tags: ['price'], variables: {} };

  it('returns 400 when storeId is missing', async () => {
    const handler = getHandler('/api/objections/save', 'POST');
    const response = await handler(mockCtx(), new Request('http://localhost/api/objections/save', {
      method: 'POST', body: JSON.stringify({ objection: 'Too expensive', triggerPhrases: [], responseTemplate: '', tags: [], variables: {} }),
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(400);
  });

  it('returns 200 on successful save with objectionId', async () => {
    const handler = getHandler('/api/objections/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'secret' });
    ctx.runMutation.mockResolvedValue({ objectionId: 'obj-1' });
    const response = await handler(ctx, new Request('http://localhost/api/objections/save', {
      method: 'POST', body: JSON.stringify(validObj),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, objectionId: 'obj-1' });
  });
});

describe('Objections delete handler', () => {
  it('returns 200 on successful delete', async () => {
    const handler = getHandler('/api/objections/delete', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'secret' });
    const response = await handler(ctx, new Request('http://localhost/api/objections/delete', {
      method: 'POST', body: JSON.stringify({ objectionId: 'obj-1', storeId: 'store-1' }),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe('Polar checkout handler', () => {
  it('returns 400 when storeId is missing', async () => {
    const handler = getHandler('/api/polar/checkout', 'GET');
    const response = await handler(mockCtx(), new Request('http://localhost/api/polar/checkout'));
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Missing storeId');
  });

  it('returns 302 redirect when checkout link is generated', async () => {
    const handler = getHandler('/api/polar/checkout', 'GET');
    const ctx = mockCtx();
    ctx.runAction.mockResolvedValue('https://checkout.polar.sh/abc');
    const response = await handler(ctx, new Request('http://localhost/api/polar/checkout?storeId=store-1'));
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('https://checkout.polar.sh/abc');
  });

  it('returns 500 when checkout link generation returns null', async () => {
    const handler = getHandler('/api/polar/checkout', 'GET');
    const ctx = mockCtx();
    ctx.runAction.mockResolvedValue(null);
    const response = await handler(ctx, new Request('http://localhost/api/polar/checkout?storeId=store-1'));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Failed to generate checkout link');
  });

  it('returns 500 when runAction throws', async () => {
    const handler = getHandler('/api/polar/checkout', 'GET');
    const ctx = mockCtx();
    ctx.runAction.mockRejectedValue(new Error('API down'));
    const response = await handler(ctx, new Request('http://localhost/api/polar/checkout?storeId=store-1'));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('API down');
  });
});

describe('Polar portal handler', () => {
  it('returns 400 when storeId is missing', async () => {
    const handler = getHandler('/api/polar/portal', 'GET');
    const response = await handler(mockCtx(), new Request('http://localhost/api/polar/portal'));
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Missing storeId');
  });

  it('returns 302 redirect when portal URL is generated', async () => {
    const handler = getHandler('/api/polar/portal', 'GET');
    const ctx = mockCtx();
    ctx.runAction.mockResolvedValue('https://portal.polar.sh/abc');
    const response = await handler(ctx, new Request('http://localhost/api/polar/portal?storeId=store-1'));
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('https://portal.polar.sh/abc');
  });

  it('returns 500 when portal URL generation fails', async () => {
    const handler = getHandler('/api/polar/portal', 'GET');
    const ctx = mockCtx();
    ctx.runAction.mockResolvedValue(null);
    const response = await handler(ctx, new Request('http://localhost/api/polar/portal?storeId=store-1'));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Failed to generate portal URL');
  });

  it('returns 500 when runAction throws', async () => {
    const handler = getHandler('/api/polar/portal', 'GET');
    const ctx = mockCtx();
    ctx.runAction.mockRejectedValue(new Error('API error'));
    const response = await handler(ctx, new Request('http://localhost/api/polar/portal?storeId=store-1'));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('API error');
  });
});

describe('WooCommerce webhook handler', () => {
  beforeEach(() => {
    (verifyWooCommerceSignature as Mock).mockResolvedValue(true);
  });

  it('returns 400 when store ID is missing from URL', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ allowed: true });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/', { method: 'POST' }));
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Missing store ID in URL');
  });

  it('returns 429 when rate limited', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ allowed: false, retryAfter: 120 });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', headers: { 'x-forwarded-for': '1.2.3.4' },
    }));
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('120');
  });

  it('returns 400 when topic header is missing', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ allowed: true });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{}',
    }));
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Missing webhook topic');
  });

  it('returns 404 when store has no webhookSecret', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({});
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{}', headers: { 'x-wc-webhook-topic': 'product.created' },
    }));
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Store not configured');
  });

  it('processes product.created and calls upsertProduct', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({ id: 123, name: 'Test' }),
      headers: { 'x-wc-webhook-topic': 'product.created' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      product: expect.objectContaining({ id: 123 }),
    }));
  });

  it('processes product.updated and calls upsertProduct', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({ id: 456, name: 'Updated' }),
      headers: { 'x-wc-webhook-topic': 'product.updated' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      product: expect.objectContaining({ id: 456 }),
    }));
  });

  it('processes product.deleted and calls handleProductDeleted', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({ id: 789 }),
      headers: { 'x-wc-webhook-topic': 'product.deleted' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      productId: 789, storeId: 'store-1',
    }));
  });

  it('returns 401 when HMAC fails and webhook is fresh', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    (verifyWooCommerceSignature as Mock).mockResolvedValue(false);
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{}',
      headers: {
        'x-wc-webhook-topic': 'product.created',
        'x-wc-webhook-timestamp': String(Math.floor(Date.now() / 1000) - 60),
      },
    }));
    expect(response.status).toBe(401);
    expect(ctx.runMutation).toHaveBeenCalled();
  });

  it('returns 403 when HMAC fails and webhook is stale', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    (verifyWooCommerceSignature as Mock).mockResolvedValue(false);
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{}',
      headers: {
        'x-wc-webhook-topic': 'product.created',
        'x-wc-webhook-timestamp': String(Math.floor(Date.now() / 1000) - 400),
      },
    }));
    expect(response.status).toBe(403);
  });

  it('passes signature to verifyWooCommerceSignature', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'my-secret' });
    (verifyWooCommerceSignature as Mock).mockResolvedValue(true);
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{"id":1}',
      headers: {
        'x-wc-webhook-topic': 'product.updated',
        'x-wc-webhook-signature': 'sha256=abc123',
      },
    }));
    expect(response.status).toBe(200);
    expect(verifyWooCommerceSignature).toHaveBeenCalledWith('{"id":1}', 'sha256=abc123', 'my-secret');
  });

  it('processes order.created with conv session and creates attribution', async () => {
    const now = Date.now();
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ webhookSecret: 'secret' })
      .mockResolvedValueOnce({ conversationId: 'conv-1', createdAt: now })
      .mockResolvedValueOnce({
        page: [
          { role: 'user', timestamp: now - 2000 },
          { role: 'agent', timestamp: now - 1000 },
        ],
      });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({
        id: 999, total: '149.99',
        meta_data: [{ key: '_conv_session_id', value: 'session-1' }],
      }),
      headers: { 'x-wc-webhook-topic': 'order.created' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      sessionId: 'session-1', orderId: '999',
    }));
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      orderTotal: 149.99, turnCount: 1, sessionId: 'session-1',
    }));
  });

  it('returns 500 when topic processing throws', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    ctx.runMutation.mockRejectedValue(new Error('DB failure'));
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({ id: 1 }),
      headers: { 'x-wc-webhook-topic': 'product.created' },
    }));
    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('DB failure');
  });

  it('uses unknown client IP when x-forwarded-for is missing', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ allowed: true });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST',
    }));
    expect(response.status).toBe(400);
    expect(ctx.runQuery).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      key: 'webhook:unknown',
    }));
  });

  it('returns 401 with Unauthorized text when HMAC fails without timestamp', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    (verifyWooCommerceSignature as Mock).mockResolvedValue(false);
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{}',
      headers: { 'x-wc-webhook-topic': 'order.created' },
    }));
    expect(response.status).toBe(401);
    expect(await response.text()).toBe('Unauthorized');
    expect(ctx.runMutation).toHaveBeenCalled();
  });

  it('returns 403 with stale text when HMAC fails and webhook is stale', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    (verifyWooCommerceSignature as Mock).mockResolvedValue(false);
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{}',
      headers: {
        'x-wc-webhook-topic': 'product.created',
        'x-wc-webhook-timestamp': String(Math.floor(Date.now() / 1000) - 400),
      },
    }));
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('Stale webhook delivery');
  });

  it('returns 429 with Too Many Requests text when rate limited', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ allowed: false, retryAfter: 300 });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST',
    }));
    expect(response.status).toBe(429);
    expect(await response.text()).toBe('Too Many Requests');
  });

  it('processes order.created without conv session and skips attribution', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ webhookSecret: 'secret' });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({ id: 1, total: '50', meta_data: [] }),
      headers: { 'x-wc-webhook-topic': 'order.created' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).not.toHaveBeenCalled();
  });

  it('processes order.updated with conv session but 0 total and skips attribution', async () => {
    const now = Date.now();
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ webhookSecret: 'secret' })
      .mockResolvedValueOnce({ conversationId: 'conv-1', createdAt: now });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({
        id: 2, total: '0.00',
        meta_data: [{ key: '_conv_session_id', value: 'session-1' }],
      }),
      headers: { 'x-wc-webhook-topic': 'order.updated' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      sessionId: 'session-1', orderId: '2',
    }));
    expect(ctx.runMutation).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      orderTotal: expect.any(Number),
    }));
  });

  it('order.created with 0 total resolves session but skips attribution', async () => {
    const now = Date.now();
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ webhookSecret: 'secret' })
      .mockResolvedValueOnce({ conversationId: 'conv-1', createdAt: now })
      .mockResolvedValueOnce({
        page: [{ role: 'user', timestamp: now - 2000 }, { role: 'agent', timestamp: now - 1000 }],
      });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({
        id: 10, total: '0.00',
        meta_data: [{ key: '_conv_session_id', value: 'session-1' }],
      }),
      headers: { 'x-wc-webhook-topic': 'order.created' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      sessionId: 'session-1',
    }));
    expect(ctx.runMutation).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      orderTotal: expect.any(Number),
    }));
  });

  it('order.created without matching conv session skips all session handling', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ webhookSecret: 'secret' });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({
        id: 11, total: '100',
        meta_data: [{ key: 'other_key', value: 'not-session' }],
      }),
      headers: { 'x-wc-webhook-topic': 'order.created' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).not.toHaveBeenCalled();
  });

  it('order.created with null session returns 200 and skips attribution', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ webhookSecret: 'secret' })
      .mockResolvedValueOnce(null);
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({
        id: 12, total: '50',
        meta_data: [{ key: '_conv_session_id', value: 'session-1' }],
      }),
      headers: { 'x-wc-webhook-topic': 'order.created' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      sessionId: 'session-1',
    }));
    expect(ctx.runMutation).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      orderTotal: expect.any(Number),
    }));
  });

  it('skips order handling for non-order non-product topics', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ webhookSecret: 'secret' });
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{}',
      headers: { 'x-wc-webhook-topic': 'customer.created' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runMutation).not.toHaveBeenCalled();
  });
});

describe('verifyAdminToken error handling', () => {
  it('returns 401 when runQuery throws in verifyAdminToken', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockRejectedValue(new Error('DB error'));
    const body = { storeId: 'store-1', question: 'Q?', answer: 'A.', source: 'dashboard' as const, approvedBy: 'u' };
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer any-token' },
    }));
    expect(response.status).toBe(401);
  });
});

describe('QA delete - unauthorized and error', () => {
  it('returns 401 when no auth header is present', async () => {
    const handler = getHandler('/api/qa/delete', 'POST');
    const response = await handler(mockCtx(), new Request('http://localhost/api/qa/delete', {
      method: 'POST', body: JSON.stringify({ qaId: 'qa-1', storeId: 'store-1' }),
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns 400 on unexpected error', async () => {
    const handler = getHandler('/api/qa/delete', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'secret' });
    ctx.runMutation.mockRejectedValue(new Error('delete failed'));
    const response = await handler(ctx, new Request('http://localhost/api/qa/delete', {
      method: 'POST', body: JSON.stringify({ qaId: 'qa-1', storeId: 'store-1' }),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('delete failed');
  });
});

describe('Objections save - unauthorized and error', () => {
  const validObj = { storeId: 'store-1', objection: 'Too expensive', triggerPhrases: ['pricey'], responseTemplate: 'Value', tags: ['price'], variables: {} };

  it('returns 401 when no auth header is present', async () => {
    const handler = getHandler('/api/objections/save', 'POST');
    const response = await handler(mockCtx(), new Request('http://localhost/api/objections/save', {
      method: 'POST', body: JSON.stringify(validObj),
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns 400 on unexpected error', async () => {
    const handler = getHandler('/api/objections/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'secret' });
    ctx.runMutation.mockRejectedValue(new Error('save failed'));
    const response = await handler(ctx, new Request('http://localhost/api/objections/save', {
      method: 'POST', body: JSON.stringify(validObj),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('save failed');
  });
});

describe('Objections delete - validation, unauthorized, and error', () => {
  it('returns 400 when storeId is missing', async () => {
    const handler = getHandler('/api/objections/delete', 'POST');
    const response = await handler(mockCtx(), new Request('http://localhost/api/objections/delete', {
      method: 'POST', body: JSON.stringify({ objectionId: 'obj-1' }),
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('storeId is required');
  });

  it('returns 401 when no auth header is present', async () => {
    const handler = getHandler('/api/objections/delete', 'POST');
    const response = await handler(mockCtx(), new Request('http://localhost/api/objections/delete', {
      method: 'POST', body: JSON.stringify({ objectionId: 'obj-1', storeId: 'store-1' }),
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns 400 on unexpected error', async () => {
    const handler = getHandler('/api/objections/delete', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'secret' });
    ctx.runMutation.mockRejectedValue(new Error('delete error'));
    const response = await handler(ctx, new Request('http://localhost/api/objections/delete', {
      method: 'POST', body: JSON.stringify({ objectionId: 'obj-1', storeId: 'store-1' }),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('delete error');
    expect(response.headers.get('Content-Type')).toBe('application/json');
  });
});

describe('targeted mutation killers', () => {
  it('asserts verifyAdminToken calls runQuery with storeId', async () => {
    const handler = getHandler('/api/qa/save', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValue({ adminSecret: 'my-secret' });
    ctx.runMutation.mockResolvedValue({ qaId: 'qa-1' });
    const body = { storeId: 'store-1', question: 'Q?', answer: 'A.', source: 'dashboard' as const, approvedBy: 'u' };
    const response = await handler(ctx, new Request('http://localhost/api/qa/save', {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer my-secret' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runQuery).toHaveBeenCalledWith(expect.anything(), { storeId: 'store-1' });
  });

  it('asserts recordFailure called with full webhook key', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    (verifyWooCommerceSignature as Mock).mockResolvedValue(false);
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: '{}',
      headers: { 'x-wc-webhook-topic': 'order.created' },
    }));
    expect(response.status).toBe(401);
    expect(ctx.runMutation).toHaveBeenCalledWith(expect.anything(), { key: 'webhook:unknown' });
  });

  it('asserts WooCommerce handler passes storeId to getForSync', async () => {
    const handler = getHandler('/api/webhooks/woocommerce/store-1', 'POST');
    const ctx = mockCtx();
    ctx.runQuery.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ webhookSecret: 'secret' });
    (verifyWooCommerceSignature as Mock).mockResolvedValue(true);
    const response = await handler(ctx, new Request('http://localhost/api/webhooks/woocommerce/store-1', {
      method: 'POST', body: JSON.stringify({ id: 1 }),
      headers: { 'x-wc-webhook-topic': 'product.created' },
    }));
    expect(response.status).toBe(200);
    expect(ctx.runQuery).toHaveBeenCalledWith(expect.anything(), { storeId: 'store-1' });
  });
});
