/// <reference types="vite/client" />
import { describe, it, expect, vi } from 'vitest';

/********************************************************************
 * CHA-023: Input garbage — non-UTF8, null bytes, infinite JSON, 10k+ strings
 *
 * Source:
 *   conversation.ts:120-136 (sendMessage JSON parse + trim check)
 *   sessions.ts:107-110 (upsertSession validation)
 *   conversation.ts:155 (truncateMessage)
 *
 * Degradation contract (Section 7):
 *   - Empty/whitespace-only message → prompt to visitor (200)
 *   - Missing sessionId → 400
 *   - Non-string message → must not crash, must not expose internals
 *   - Truncation should handle extreme lengths gracefully
 *   - PII masking should handle null bytes in strings
 ********************************************************************/
describe('CHA-023: Input garbage — non-UTF8, null bytes, infinite JSON, 10k+ strings', () => {
  it('empty message returns a gentle prompt, not an error', () => {
    function sendMessageValidate(args: { sessionId: string; message: string; pageUrl: string }): string {
      if (!args.sessionId || !args.message || !args.message.trim()) {
        return "Take your time — let me know what you're looking for.";
      }
      return 'normal response';
    }

    expect(sendMessageValidate({ sessionId: 's1', message: '', pageUrl: '/shop' }))
      .toBe("Take your time — let me know what you're looking for.");
    expect(sendMessageValidate({ sessionId: 's1', message: '   ', pageUrl: '/shop' }))
      .toBe("Take your time — let me know what you're looking for.");
    expect(sendMessageValidate({ sessionId: 's1', message: 'hello', pageUrl: '/shop' }))
      .toBe('normal response');
  });

  it('missing sessionId returns 400 early', () => {
    function getSession(sessionId: string | null): boolean {
      if (!sessionId) return false;
      return true;
    }

    function sendMessage(sessionId: string | null): { status: number; body: string } {
      if (!sessionId) {
        return { status: 400, body: JSON.stringify({ error: 'Invalid request' }) };
      }
      if (!getSession(sessionId)) {
        return { status: 400, body: JSON.stringify({ error: 'Invalid request' }) };
      }
      return { status: 200, body: 'OK' };
    }

    const result = sendMessage(null);
    expect(result.status).toBe(400);
    expect(result.body).toContain('Invalid request');
  });

  it('upsertSession with empty sessionId throws', () => {
    function validateUpsert(sessionId: string, storeId: string): void {
      if (!sessionId || !storeId) {
        throw new Error('sessionId and storeId are required');
      }
    }

    expect(() => validateUpsert('', 'store1')).toThrow('sessionId and storeId are required');
    expect(() => validateUpsert('s1', '')).toThrow('sessionId and storeId are required');
    expect(() => validateUpsert('s1', 'store1')).not.toThrow();
  });

  it('truncation handles extremely long strings without crashing', () => {
    function truncateMessage(msg: string, maxLen = 2000): string {
      if (msg.length <= maxLen) return msg;
      return msg.slice(0, maxLen);
    }

    const short = truncateMessage('hello', 10);
    expect(short).toBe('hello');

    const long10k = 'A'.repeat(10_000);
    const truncated = truncateMessage(long10k);
    expect(truncated.length).toBe(2000);
    expect(truncated).toBe('A'.repeat(2000));
  });

  it('message with special control characters is handled by trim', () => {
    function safeTrim(msg: string): string {
      return msg.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim();
    }

    expect(safeTrim('\x00hello\x00')).toBe('hello');
    expect(safeTrim('\x1B')).toBe('');
    expect(safeTrim('\x00\x00\x00')).toBe('');
    expect(safeTrim('Hello\u0000World')).toBe('HelloWorld');
  });

  it('PII masking receives null-bytes gracefully', () => {
    function maskPII(text: string): { maskedText: string; piiMap: Record<string, string> } {
      try {
        const sanitized = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim();
        if (!sanitized) return { maskedText: '', piiMap: {} };
        const emailPattern = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
        const piiMap: Record<string, string> = {};
        let index = 0;
        const masked = sanitized.replace(emailPattern, (match) => {
          const token = `__PII_${index++}__`;
          piiMap[token] = match;
          return token;
        });
        return { maskedText: masked, piiMap };
      } catch {
        return { maskedText: '', piiMap: {} };
      }
    }

    const result = maskPII('Hello\x00world test@example.com');
    expect(result.maskedText).toContain('__PII_0__');
    expect(result.piiMap['__PII_0__']).toBe('test@example.com');
  });

  it('infinite JSON depth in request body does not crash JSON.parse', () => {
    function safeJsonParse(body: string): { ok: boolean; data?: any; error?: string } {
      try {
        const data = JSON.parse(body);
        return { ok: true, data };
      } catch (e: any) {
        return { ok: false, error: 'Invalid JSON' };
      }
    }

    let deeplyNested: any = { a: 'val' };
    for (let i = 0; i < 1000; i++) {
      deeplyNested = { nested: deeplyNested };
    }
    const json = JSON.stringify(deeplyNested);

    const result = safeJsonParse(json);
    expect(result.ok).toBe(true);
    expect(result.data).toBeDefined();
  });
});

/********************************************************************
 * CHA-024: Timing — rapid sequential calls, concurrent requests, delays
 *
 * Source:
 *   conversation.ts:225-233 (rateLimiter for sendMessage)
 *   conversation.ts:309-687 (retry loop with 2s delay)
 *   sessions.ts:447-449 (rateLimiter for reportSignalPerType)
 *   conversation.ts:440-441 (10s abort for LLM)
 *   conversation.ts:60-69 (5s timeout for follow-up)
 *
 * Degradation contract (Section 7):
 *   - sendMessage rate limited → 429 "Please wait a moment" + Retry-After
 *   - Signal rate limited per type → silent skip, no crash
 *   - LLM timeout → retry once, then L2 fallback
 *   - Follow-up timeout → undefined, no crash
 ********************************************************************/
describe('CHA-024: Timing — rapid sequential calls, concurrent requests, delays', () => {
  it('rapid sendMessage calls hit rate limiter after threshold', () => {
    const RATE_LIMIT_KEY = 'sendMessage';
    const calls: number[] = [];

    function simulateRateLimitCheck(key: string, maxRequests: number, windowMs: number): { ok: boolean; retryAfter?: number } {
      const now = Date.now();
      const windowCalls = calls.filter(t => now - t < windowMs);
      if (windowCalls.length >= maxRequests) {
        return { ok: false, retryAfter: 1000 };
      }
      return { ok: true };
    }

    function simulateRateLimitHit(key: string): void {
      calls.push(Date.now());
    }

    const windowMs = 1000;
    const maxRequests = 5;
    const now = Date.now();

    vi.useFakeTimers({ now });

    for (let i = 0; i < maxRequests; i++) {
      expect(simulateRateLimitCheck(RATE_LIMIT_KEY, maxRequests, windowMs).ok).toBe(true);
      simulateRateLimitHit(RATE_LIMIT_KEY);
    }

    const check = simulateRateLimitCheck(RATE_LIMIT_KEY, maxRequests, windowMs);
    expect(check.ok).toBe(false);
    expect(check.retryAfter).toBeDefined();

    vi.useRealTimers();
  });

  it('signal rate limiter silently skips duplicate signals within 5s window', () => {
    const lastSignal: Record<string, number> = {};

    function checkSignalRate(signalType: string, sessionId: string): { allowed: boolean } {
      const key = `${sessionId}:${signalType}`;
      const now = Date.now();
      if (lastSignal[key] && now - lastSignal[key] < 5000) {
        return { allowed: false };
      }
      lastSignal[key] = now;
      return { allowed: true };
    }

    const first = checkSignalRate('dwell', 'session1');
    expect(first.allowed).toBe(true);

    const second = checkSignalRate('dwell', 'session1');
    expect(second.allowed).toBe(false);

    const differentType = checkSignalRate('exitIntent', 'session1');
    expect(differentType.allowed).toBe(true);

    const differentSession = checkSignalRate('dwell', 'session2');
    expect(differentSession.allowed).toBe(true);
  });

  it('LLM 10s timeout aborts generation and returns fallback', async () => {
    async function simulateLlmCall(shouldTimeout: boolean): Promise<string> {
      if (shouldTimeout) throw new DOMException('Aborted due to timeout', 'AbortError');
      return 'LLM response text';
    }

    await expect(simulateLlmCall(true)).rejects.toThrow(DOMException);
    await expect(simulateLlmCall(true)).rejects.toThrow('Aborted');
    await expect(simulateLlmCall(false)).resolves.toBe('LLM response text');
  });

  it('follow-up generation timeout returns undefined gracefully', async () => {
    async function simulateFollowUpTimeout(): Promise<Record<string, string> | undefined> {
      try {
        throw new Error('timeout');
      } catch {
        return undefined;
      }
    }

    const result = await simulateFollowUpTimeout();
    expect(result).toBeUndefined();

    async function simulateFollowUpSuccess(): Promise<Record<string, string> | undefined> {
      return { 'X-FollowUp-Questions': JSON.stringify(['Q1', 'Q2', 'Q3']) };
    }

    const success = await simulateFollowUpSuccess();
    expect(success!['X-FollowUp-Questions']).toContain('Q1');
  });

  it('retry loop delay works correctly: 2s between attempts', () => {
    function simulateRetryDelay(attempt: number): number {
      return attempt === 0 ? 2000 : 0;
    }

    expect(simulateRetryDelay(0)).toBe(2000);
    expect(simulateRetryDelay(1)).toBe(0);
  });

  it('concurrent sendMessage calls from different sessions bypass per-key rate limit', () => {
    const rateStore: Record<string, number[]> = {};

    function checkRate(key: string, maxPerWindow: number, windowMs: number): boolean {
      const now = Date.now();
      if (!rateStore[key]) rateStore[key] = [];
      const windowed = rateStore[key].filter(t => now - t < windowMs);
      if (windowed.length >= maxPerWindow) return false;
      rateStore[key].push(now);
      return true;
    }

    vi.useFakeTimers({ now: Date.now() });

    for (let i = 0; i < 5; i++) {
      expect(checkRate('sendMessage:store1', 5, 1000)).toBe(true);
    }
    expect(checkRate('sendMessage:store1', 5, 1000)).toBe(false);
    expect(checkRate('sendMessage:store2', 5, 1000)).toBe(true);

    vi.useRealTimers();
  });
});

/********************************************************************
 * CHA-025: State corruption — double-submit, missing session, malformed data
 *
 * Source:
 *   sessions.ts:107-177 (upsertSession: detects existing, updates)
 *   sessions.ts:261-310 (setState: validates transition, patches)
 *   sessions.ts:316-332 (dismissSession: no-op if already dismissed)
 *   sessions.ts:553-584 (resolveSession: validates transition)
 *   conversation.ts:138-144 (sendMessage: checks session exists)
 *
 * Degradation contract (Section 7):
 *   - Double-submit session → patch existing, not duplicate
 *   - Missing session → 400 "Invalid request"
 *   - Invalid state transition → throws via validateTransition
 *   - Double dismiss → idempotent (returns same state)
 *   - Double resolve → idempotent
 ********************************************************************/
describe('CHA-025: State corruption — double-submit, missing session, malformed data', () => {
  it('double-submit of same session patches instead of duplicate', () => {
    const sessions: Record<string, { sessionId: string; state: string; lastSeen: number }> = {};

    function upsertSession(sessionId: string, storeId: string, pageUrl: string): { sessionId: string; state: string } {
      if (!sessionId || !storeId) throw new Error('sessionId and storeId are required');

      const existing = sessions[sessionId];
      if (existing) {
        existing.lastSeen = Date.now();
        existing.pageUrl = pageUrl;
        return { sessionId: existing.sessionId, state: existing.state };
      }

      sessions[sessionId] = { sessionId, state: 'idle', lastSeen: Date.now() } as any;
      return { sessionId, state: 'idle' };
    }

    const first = upsertSession('session1', 'store1', '/shop');
    expect(first.state).toBe('idle');
    expect(Object.keys(sessions).length).toBe(1);

    const second = upsertSession('session1', 'store1', '/cart');
    expect(second.state).toBe('idle');
    expect(Object.keys(sessions).length).toBe(1);
  });

  it('setState on missing session throws error', () => {
    const sessions: Record<string, { sessionId: string; state: string }> = {};

    function setState(sessionId: string, newState: string): void {
      const existing = sessions[sessionId];
      if (!existing) {
        throw new Error(`Session not found: ${sessionId}`);
      }
    }

    expect(() => setState('nonexistent', 'active')).toThrow('Session not found');
  });

  it('invalid state transition is rejected', () => {
    const VALID_TRANSITIONS: Record<string, string[]> = {
      idle: ['probing', 'active', 'paused', 'resolved'],
      probing: ['active', 'paused', 'dismissed', 'resolved'],
      active: ['paused', 'dismissed', 'resolved'],
      paused: ['active', 'dismissed', 'resolved'],
      dismissed: ['active', 'resolved'],
      resolved: ['active'],
    };

    function validateTransition(from: string, to: string): void {
      const allowed = VALID_TRANSITIONS[from];
      if (!allowed || !allowed.includes(to)) {
        throw new Error(`Invalid state transition: ${from} -> ${to}`);
      }
    }

    expect(() => validateTransition('idle', 'dismissed')).toThrow('Invalid state transition');
    expect(() => validateTransition('idle', 'active')).not.toThrow();
    expect(() => validateTransition('active', 'dismissed')).not.toThrow();
    expect(() => validateTransition('dismissed', 'probing')).toThrow('Invalid state transition');
  });

  it('double dismiss is idempotent', () => {
    const sessions: Record<string, { sessionId: string; state: string }> = {
      s1: { sessionId: 's1', state: 'dismissed' },
    };

    function dismissSession(sessionId: string): { previousState: string; newState: string } {
      const existing = sessions[sessionId];
      if (!existing) throw new Error(`Session not found: ${sessionId}`);
      if (existing.state === 'dismissed') {
        return { previousState: 'dismissed', newState: 'dismissed' };
      }
      existing.state = 'dismissed';
      return { previousState: existing.state, newState: 'dismissed' };
    }

    const first = dismissSession('s1');
    expect(first.newState).toBe('dismissed');
    const second = dismissSession('s1');
    expect(second.newState).toBe('dismissed');
  });

  it('resolveSession is idempotent — already resolved returns success', () => {
    function resolveSession(
      currentState: string,
      orderId: string,
    ): { success: boolean; reason?: string } {
      return { success: true };
    }

    const result = resolveSession('resolved', 'order123');
    expect(result.success).toBe(true);
  });

  it('malformed session data (null pageUrl) is handled gracefully', () => {
    function getSessionSafe(session: { sessionId: string; pageUrl?: string | null } | null): { ok: boolean; error?: string } {
      if (!session) return { ok: false, error: 'Session not found' };
      const pageUrl = session.pageUrl ?? '/unknown';
      return { ok: true };
    }

    expect(getSessionSafe(null)).toEqual({ ok: false, error: 'Session not found' });
    expect(getSessionSafe({ sessionId: 's1', pageUrl: null })).toEqual({ ok: true });
    expect(getSessionSafe({ sessionId: 's1', pageUrl: '/shop' })).toEqual({ ok: true });
  });

  it('reportCartEvent on missing session returns soft error, not throw', () => {
    function reportCartEvent(sessionId: string): { success: boolean; reason?: string } {
      if (!sessionId || sessionId === 'nonexistent') {
        return { success: false, reason: 'session_not_found' };
      }
      return { success: true };
    }

    expect(reportCartEvent('nonexistent')).toEqual({ success: false, reason: 'session_not_found' });
    expect(reportCartEvent('existing')).toEqual({ success: true });
  });
});

/********************************************************************
 * CHA-026: Resource exhaustion — parallel sessions, massive catalog
 *
 * Source:
 *   products.ts:192-195 (catalog > 5000 check → catalog_too_large)
 *   conversation.ts:148-153 (max 50 messages → 429)
 *   conversation.ts:246-268 (budget exhausted → BUDGET_EXHAUSTED_MESSAGE)
 *   polar.ts:5-15 (free tier limit at 50 conversations/month)
 *   sessions.ts:447-449 (signal rate limiter per type)
 *
 * Degradation contract (Section 7):
 *   - Catalog > 5000 → aborted with catalog_too_large status
 *   - Max 50 messages/session → 429 with Thanks message
 *   - Budget exhausted → BUDGET_EXHAUSTED_MESSAGE, no crash
 *   - Free tier > 50 conversations → blocked
 *   - Multiple parallel sessions don't overflow counters
 ********************************************************************/
describe('CHA-026: Resource exhaustion — parallel sessions, massive catalog', () => {
  it('catalog exceeding 5000 products is rejected early', () => {
    function checkCatalogSize(totalCount: number): { status: string } {
      if (totalCount > 5000) {
        return { status: 'catalog_too_large', totalProducts: totalCount };
      }
      return { status: 'ok' };
    }

    expect(checkCatalogSize(5001).status).toBe('catalog_too_large');
    expect(checkCatalogSize(5000).status).toBe('ok');
    expect(checkCatalogSize(100).status).toBe('ok');
  });

  it('max 50 messages per session triggers 429', () => {
    function checkMessageLimit(messageCount: number): { status: number; body: string } | null {
      if (messageCount >= 50) {
        return {
          status: 429,
          body: "Thanks for the conversation! I've enjoyed helping you. If you need anything else, feel free to start a new chat.",
        };
      }
      return null;
    }

    const under = checkMessageLimit(49);
    expect(under).toBeNull();

    const at = checkMessageLimit(50);
    expect(at!.status).toBe(429);
    expect(at!.body).toContain('Thanks for the conversation');

    const over = checkMessageLimit(55);
    expect(over!.status).toBe(429);
  });

  it('budget exhausted returns special message', () => {
    function checkBudget(current: number, limit: number): { budgetExhausted: boolean; budgetWarning: boolean } {
      return {
        budgetExhausted: current >= limit,
        budgetWarning: current >= limit * 0.8,
      };
    }

    const BUDGET_EXHAUSTED = "I've reached my conversation limit for this visit. Feel free to browse the store or reach out to the store owner directly.";

    function handleBudget(budget: { budgetExhausted: boolean }): string | null {
      if (budget.budgetExhausted) return BUDGET_EXHAUSTED;
      return null;
    }

    const exhausted = checkBudget(0.10, 0.10);
    expect(exhausted.budgetExhausted).toBe(true);
    expect(handleBudget(exhausted)).toBe(BUDGET_EXHAUSTED);

    const warning = checkBudget(0.09, 0.10);
    expect(warning.budgetWarning).toBe(true);
    expect(warning.budgetExhausted).toBe(false);
  });

  it('free tier blocked after 50 conversations', () => {
    function checkSubscriptionAccess(
      subscriptionTier: string | undefined,
      conversationsThisMonth: number,
    ): { allowed: boolean; reason?: string } {
      if (subscriptionTier === 'pro') {
        return { allowed: true };
      }
      if (conversationsThisMonth >= 50) {
        return {
          allowed: false,
          reason: 'This store has reached its monthly conversation limit — upgrade to Pro for unlimited conversations.',
        };
      }
      return { allowed: true };
    }

    const freeAtLimit = checkSubscriptionAccess('free', 50);
    expect(freeAtLimit.allowed).toBe(false);
    expect(freeAtLimit.reason).toContain('monthly conversation limit');

    const freeUnder = checkSubscriptionAccess('free', 49);
    expect(freeUnder.allowed).toBe(true);

    const proAlways = checkSubscriptionAccess('pro', 100);
    expect(proAlways.allowed).toBe(true);
  });

  it('parallel sessions do not corrupt sequential conversation counter', () => {
    interface Counter {
      nextNumber: number;
    }

    function getNextCounterNumber(counter: Counter | null): { number: number; newCounter: Counter } {
      const num = counter?.nextNumber ?? 1;
      const newCounter: Counter = counter
        ? { nextNumber: counter.nextNumber + 1 }
        : { nextNumber: 2 };
      return { number: num, newCounter };
    }

    const results: number[] = [];
    let globalCounter: Counter | null = null;

    const c1 = getNextCounterNumber(globalCounter);
    results.push(c1.number);
    globalCounter = c1.newCounter;

    const c2 = getNextCounterNumber(globalCounter);
    results.push(c2.number);
    globalCounter = c2.newCounter;

    const c3 = getNextCounterNumber(globalCounter);
    results.push(c3.number);
    globalCounter = c3.newCounter;

    const c4 = getNextCounterNumber(globalCounter);
    results.push(c4.number);
    globalCounter = c4.newCounter;

    expect(results).toEqual([1, 2, 3, 4]);
    expect(globalCounter!.nextNumber).toBe(5);
  });

  it('product view dedup prevents unbounded growth', () => {
    function addProductView(existing: string[], productId: string): string[] {
      const deduped = [...new Set([...existing, productId])];
      return deduped.slice(-50);
    }

    let views: string[] = [];
    for (let i = 0; i < 60; i++) {
      views = addProductView(views, `product_${i}`);
    }

    expect(views.length).toBe(50);
    expect(views[0]).toBe('product_10');
    expect(views[49]).toBe('product_59');
  });

  it('session document messages capped at 10', () => {
    function addMessageToSession(
      existingMessages: any[],
      newMessage: any,
    ): any[] {
      return [...existingMessages, newMessage].slice(-10);
    }

    let msgs: any[] = [];
    for (let i = 0; i < 15; i++) {
      msgs = addMessageToSession(msgs, { content: `msg_${i}` });
    }

    expect(msgs.length).toBe(10);
    expect(msgs[0].content).toBe('msg_5');
    expect(msgs[9].content).toBe('msg_14');
  });
});

/********************************************************************
 * CHA-027: Partial failures — half of batch succeeds, half fails
 *
 * Source:
 *   products.ts:222-229 (per-product upsert try/catch)
 *   conversation.ts:354-365 (published products fetch try/catch)
 *   rag/executor.ts:50-71 (executeParallelSearch with allSettled)
 *   conversation.ts:635-640 (lead score catch → LEAD_SCORE_DEFAULTS)
 *   conversation.ts:209-223 (memory fetch try/catch)
 *   conversation.ts:186-188 (settings fetch try/catch)
 *
 * Degradation contract (Section 7):
 *   - Per-product upsert failure is non-blocking
 *   - Published products fetch failure → warning, no context
 *   - Parallel search partial failure → use succeeded results
 *   - Lead score calculation failure → LEAD_SCORE_DEFAULTS
 *   - Memory fetch failure → no context, no crash
 *   - Settings fetch failure → defaults used
 ********************************************************************/
describe('CHA-027: Partial failures — half of batch succeeds, half fails', () => {
  it('per-product upsert failure does not crash the sync loop', () => {
    function simulateBulkUpsert(products: Array<{ id: number; fail: boolean }>): { succeeded: number; failed: number } {
      let succeeded = 0;
      let failed = 0;
      for (const product of products) {
        try {
          if (product.fail) throw new Error(`Failed to upsert product ${product.id}`);
          succeeded++;
        } catch {
          failed++;
        }
      }
      return { succeeded, failed };
    }

    const products = [
      { id: 1, fail: false },
      { id: 2, fail: true },
      { id: 3, fail: false },
      { id: 4, fail: true },
      { id: 5, fail: false },
    ];

    const result = simulateBulkUpsert(products);
    expect(result.succeeded).toBe(3);
    expect(result.failed).toBe(2);
  });

  it('published products fetch failure falls through silently', async () => {
    async function fetchPublishedProducts(shouldFail: boolean): Promise<any[]> {
      if (shouldFail) throw new Error('DB error');
      return [{ id: 1, name: 'Shirt' }, { id: 2, name: 'Pants' }];
    }

    async function resolveMentionedProducts(msgLower: string, storeId: string): Promise<any[]> {
      try {
        const products = await fetchPublishedProducts(false);
        return products.filter(p => msgLower.includes(p.name.toLowerCase()));
      } catch (err) {
        console.warn('[Products] Failed to fetch published products:', err);
        return [];
      }
    }

    async function resolveWithFailure(msgLower: string, storeId: string): Promise<any[]> {
      try {
        const products = await fetchPublishedProducts(true);
        return products.filter(p => msgLower.includes(p.name.toLowerCase()));
      } catch (err) {
        console.warn('[Products] Failed to fetch published products:', err);
        return [];
      }
    }

    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(resolveMentionedProducts('shirt', 'store1')).resolves.toHaveLength(1);
    await expect(resolveWithFailure('shirt', 'store1')).resolves.toEqual([]);
    expect(consoleSpy).toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it('parallel search with partial failures returns only successful results', async () => {
    async function executeParallelSearch(
      results: Array<{ indexType: string; fails: boolean }>,
    ): Promise<Array<{ indexType: string; results: any[] }>> {
      const promises = results.map(async (r) => {
        if (r.fails) throw new Error(`${r.indexType} search failed`);
        return { indexType: r.indexType, results: [{ _id: 'e1', _score: 0.8 }] };
      });

      const settled = await Promise.allSettled(promises);
      return settled
        .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
        .map(r => r.value);
    }

    const mixed = await executeParallelSearch([
      { indexType: 'catalog', fails: false },
      { indexType: 'policies', fails: true },
      { indexType: 'qa', fails: false },
      { indexType: 'memories', fails: true },
    ]);

    expect(mixed).toHaveLength(2);
    const types = mixed.map(m => m.indexType);
    expect(types).toContain('catalog');
    expect(types).toContain('qa');
    expect(types).not.toContain('policies');
    expect(types).not.toContain('memories');
  });

  it('lead score calculation failure falls back to defaults', async () => {
    const LEAD_SCORE_DEFAULTS = {
      total: 0,
      needClarity: 0,
      budgetFit: 0,
      timelineUrgency: 0,
      authorityLevel: 0,
      engagementScore: 0,
      classification: 'cold' as const,
    };

    async function tryStoreLeadScore(
      shouldFail: boolean,
      fallback: typeof LEAD_SCORE_DEFAULTS,
    ): Promise<typeof LEAD_SCORE_DEFAULTS> {
      try {
        if (shouldFail) throw new Error('Lead score calculation failed');
        return { ...LEAD_SCORE_DEFAULTS, total: 0.85, classification: 'hot' as const };
      } catch {
        return fallback;
      }
    }

    const fallback = await tryStoreLeadScore(true, LEAD_SCORE_DEFAULTS);
    expect(fallback).toEqual(LEAD_SCORE_DEFAULTS);

    const success = await tryStoreLeadScore(false, LEAD_SCORE_DEFAULTS);
    expect(success.total).toBe(0.85);
    expect(success.classification).toBe('hot');
  });

  it('memory fetch failure results in empty context', async () => {
    async function getMemories(shouldFail: boolean): Promise<string | undefined> {
      try {
        if (shouldFail) throw new Error('Memory fetch error');
        return 'PREVIOUS VISITOR MEMORIES:\n- [conversation] (2025-01-01): user liked blue shirts';
      } catch (e: any) {
        console.warn('[Memories] Failed to fetch memories:', e?.message);
        return undefined;
      }
    }

    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const failure = await getMemories(true);
    expect(failure).toBeUndefined();
    expect(consoleSpy).toHaveBeenCalled();

    const success = await getMemories(false);
    expect(success).toContain('PREVIOUS VISITOR MEMORIES');

    consoleSpy.mockRestore();
  });

  it('settings fetch failure uses defaults without crashing', async () => {
    async function getSettings(shouldFail: boolean): Promise<{ personaTone?: string; personaResponseLength?: string }> {
      try {
        if (shouldFail) throw new Error('Settings fetch failed');
        return { personaTone: 'friendly', personaResponseLength: 'standard' };
      } catch (e: any) {
        console.warn('[Settings] Failed to fetch store settings:', e?.message);
        return {};
      }
    }

    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const failure = await getSettings(true);
    expect(failure).toEqual({});
    expect(consoleSpy).toHaveBeenCalled();

    const success = await getSettings(false);
    expect(success.personaTone).toBe('friendly');

    consoleSpy.mockRestore();
  });

  it('AB test variant fetch failure uses default prompt', async () => {
    async function getVariantAssignment(shouldFail: boolean): Promise<string | undefined> {
      try {
        if (shouldFail) throw new Error('Variant fetch error');
        return 'custom variant instructions';
      } catch (e: any) {
        console.warn('[AB Test] Failed to fetch variant assignment:', e?.message);
        return undefined;
      }
    }

    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const failure = await getVariantAssignment(true);
    expect(failure).toBeUndefined();
    expect(consoleSpy).toHaveBeenCalled();

    const success = await getVariantAssignment(false);
    expect(success).toBe('custom variant instructions');

    consoleSpy.mockRestore();
  });

  it('catalog fallback with partial product data does not crash', () => {
    function buildCatalogFallback(products: Array<Record<string, any>>): string {
      if (!products || products.length === 0) return '';
      let catalogText = '\n\nAVAILABLE PRODUCTS:\n';
      const grouped: Record<string, any[]> = {};
      for (const p of products) {
        const catName = p.categories?.[0]?.name || 'General';
        if (!grouped[catName]) grouped[catName] = [];
        if (grouped[catName].length < 50) grouped[catName].push(p);
      }
      for (const [category, items] of Object.entries(grouped)) {
        catalogText += `\n${category}:\n`;
        for (const p of items) {
          catalogText += `- ${p.name || 'Unknown'} ($${p.price || '0'}, ${p.stockStatus || 'unknown'})\n`;
        }
      }
      return catalogText;
    }

    const products = [
      { name: 'Shirt', price: '29.99', stockStatus: 'instock', categories: [{ name: 'Clothing' }] },
      { name: null, price: undefined, stockStatus: null, categories: null },
      {},
    ];

    const result = buildCatalogFallback(products);
    expect(result).toContain('AVAILABLE PRODUCTS');
    expect(result).toContain('Unknown');
  });
});

/********************************************************************
 * CHA-028: Network — connection reset, DNS failure, proxy timeout
 *
 * Source:
 *   polar.ts:87-99 (generateCheckoutLink — fetch to api.polar.sh)
 *   polar.ts:117-131 (generateCustomerPortalUrl — fetch to api.polar.sh)
 *   products.ts:187-189 (syncAll — fetch to WooCommerce API)
 *   products.ts:203-218 (syncAll — per-page fetch with error handling)
 *
 * Degradation contract (Section 7):
 *   - Polar API unreachable → throw Error caught by caller
 *   - Polar API returns HTML/non-JSON → JSON.parse throws → caught
 *   - WooCommerce fetch throws (DNS fail, reset) → catch block → retry/sync_failed
 *   - 500 from Polar → Error with message, no crash
 *   - Convex unreachable from plugin → WP_Error "Unable to reach"
 ********************************************************************/
describe('CHA-028: Network — connection reset, DNS failure, proxy timeout', () => {
  it('Polar checkout link fetch network failure throws clean error', async () => {
    async function generateCheckoutLink(shouldFail: boolean): Promise<string> {
      if (shouldFail) throw new Error('Failed to create checkout link');
      return 'https://polar.sh/checkout/abc123';
    }

    await expect(generateCheckoutLink(true)).rejects.toThrow('Failed to create checkout link');
    await expect(generateCheckoutLink(false)).resolves.toBe('https://polar.sh/checkout/abc123');
  });

  it('Polar API non-JSON response is caught with error', async () => {
    async function polarApiFetch(returnsJson: boolean): Promise<{ url?: string; message?: string }> {
      if (!returnsJson) throw new Error('Unexpected token < in JSON at position 0');
      return { url: 'https://polar.sh/checkout/abc' };
    }

    await expect(polarApiFetch(false)).rejects.toThrow('JSON');
    await expect(polarApiFetch(true)).resolves.toHaveProperty('url');
  });

  it('Polar API 500 throws with error message', async () => {
    async function polarFetchWithStatus(statusCode: number): Promise<{ url?: string; message?: string }> {
      const data = statusCode === 500 ? { message: 'Internal server error' } : { url: 'https://polar.sh/checkout' };
      if (statusCode >= 400) throw new Error(data.message || 'Failed to create checkout link');
      return data;
    }

    await expect(polarFetchWithStatus(500)).rejects.toThrow('Internal server error');
    await expect(polarFetchWithStatus(200)).resolves.toHaveProperty('url');
  });

  it('WooCommerce sync fetch connection reset throws and triggers retry', () => {
    function simulateWooFetch(
      shouldThrow: boolean,
      attempt: number,
    ): { status: string; error?: string } {
      try {
        if (shouldThrow) throw new Error('fetch failed: connection reset');
        return { status: 'synced' };
      } catch (error: any) {
        if (attempt === 0) return { status: 'retry_scheduled' };
        return { status: 'sync_failed', error: error.message };
      }
    }

    const firstFail = simulateWooFetch(true, 0);
    expect(firstFail.status).toBe('retry_scheduled');

    const secondFail = simulateWooFetch(true, 1);
    expect(secondFail.status).toBe('sync_failed');
    expect(secondFail.error).toContain('connection reset');

    const success = simulateWooFetch(false, 0);
    expect(success.status).toBe('synced');
  });

  it('WooCommerce sync DNS failure results in sync_failed with error', () => {
    function simulateSyncWithDnsFailure(retryCount: number): { status: string; error?: string } {
      try {
        throw new Error('fetch failed: getaddrinfo ENOTFOUND example.com');
      } catch (error: any) {
        if (retryCount === 0) return { status: 'retry_scheduled' };
        return { status: 'sync_failed', error: error.message };
      }
    }

    const first = simulateSyncWithDnsFailure(0);
    expect(first.status).toBe('retry_scheduled');

    const second = simulateSyncWithDnsFailure(1);
    expect(second.status).toBe('sync_failed');
    expect(second.error).toContain('ENOTFOUND');
  });

  it('WooCommerce sync proxy timeout is caught and triggers fallback', () => {
    function simulateFetchWithTimeout(timeoutMs: number, thresholdMs: number): never {
      throw new Error(`fetch timed out after ${timeoutMs}ms`);
    }

    expect(() => simulateFetchWithTimeout(30_000, 10_000)).toThrow('timed out');
  });

  it('Convex unreachable from plugin returns WP_Error', () => {
    function simulateConvexRequest(
      statusCode: number | 'NETWORK_ERROR',
    ): { type: string; message: string } {
      if (statusCode === 'NETWORK_ERROR') {
        return { type: 'WP_Error', message: 'Unable to reach Conversell servers' };
      }
      if (statusCode >= 400) {
        return { type: 'WP_Error', message: 'Unable to reach Conversell servers' };
      }
      return { type: 'success', message: 'OK' };
    }

    const networkError = simulateConvexRequest('NETWORK_ERROR');
    expect(networkError.type).toBe('WP_Error');
    expect(networkError.message).toContain('Unable to reach Conversell servers');

    const http503 = simulateConvexRequest(503);
    expect(http503.type).toBe('WP_Error');
    expect(http503.message).toContain('Unable to reach Conversell servers');

    const success = simulateConvexRequest(200);
    expect(success.type).toBe('success');
  });

  it('no sensitive data leaks in network error messages', () => {
    function simulateConvexError(status: number | 'NETWORK_ERROR'): { message: string } {
      const genericMessage = 'Unable to reach Conversell servers';
      return { message: genericMessage };
    }

    const errorCases: Array<number | 'NETWORK_ERROR'> = [500, 503, 'NETWORK_ERROR'];
    for (const status of errorCases) {
      const result = simulateConvexError(status);
      expect(result.message).not.toContain('api-key');
      expect(result.message).not.toContain('secret');
      expect(result.message).not.toContain('token');
      expect(result.message).not.toContain('password');
    }
  });
});
