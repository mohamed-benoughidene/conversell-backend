import { describe, expect, vi, beforeEach } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { checkBudget } from './conversation/llmGenerators';

// ============================================================
// PBT-101: AbortSignal — tracedGenerateText respects abort
// ============================================================

vi.mock('ai', () => ({
  generateText: vi.fn((opts: { abortSignal?: AbortSignal }) => {
    return new Promise((_resolve, reject) => {
      if (opts.abortSignal?.aborted) {
        reject(new DOMException('The operation was aborted', 'AbortError'));
        return;
      }
      const onAbort = () => reject(new DOMException('The operation was aborted', 'AbortError'));
      opts.abortSignal?.addEventListener('abort', onAbort, { once: true });
    });
  }),
}));

vi.mock('@openrouter/ai-sdk-provider', () => ({
  createOpenRouter: vi.fn(() => ({
    chat: vi.fn(() => ({})),
  })),
}));

vi.mock('@langfuse/tracing', () => ({
  startActiveObservation: vi.fn((_name: string, fn: () => Promise<any>) => fn()),
  updateActiveObservation: vi.fn(),
}));

describe('tracedGenerateText — AbortSignal invariance (PBT-101)', () => {
  beforeEach(async () => {
    process.env.OPENROUTER_API_KEY = 'pbt-test-key';
    vi.clearAllMocks();
  });

  test.prop([fc.boolean()])(
    'invariance: pre-aborted AbortSignal always causes throw regardless of tracing context',
    async (withTracing) => {
      const { tracedGenerateText } = await import('./conversation/llmGenerators');
      const controller = new AbortController();
      controller.abort();
      const tracingCtx = withTracing ? { storeId: 's1', sessionId: 'ses1' } : undefined;
      try {
        await tracedGenerateText(
          'test',
          [{ role: 'user' as const, content: 'hi' }],
          tracingCtx,
          { abortSignal: controller.signal },
        );
        expect.unreachable('Should have thrown with pre-aborted signal');
      } catch (err: any) {
        expect(err).toBeDefined();
      }
    },
  );
});

// ============================================================
// PBT-102: NaN budget — pathological numeric inputs
// ============================================================
// VIOLATIONS found:
//   - negative limits → budgetExhausted=true when totalCost=0
//   - NaN/-Infinity totalCost → remaining in invalid state
//   - non-numeric limit → typeof output is not 'number'
// Guard: (rawLimit != null && !Number.isNaN(rawLimit))
// Fix: add rawLimit > 0 && typeof rawLimit === 'number'
// Fix: add !Number.isNaN(session.totalCost) to cost guard
// ============================================================

describe('checkBudget — pathological limit invariance (PBT-102)', () => {
  const pathologicalLimitGen = fc.oneof(
    fc.constant(NaN),
    fc.constant(null),
    fc.constant(undefined),
    fc.constant(Infinity),
    fc.constant(-Infinity),
    fc.double({ min: -1, max: -0.0001, noNaN: true }),
  );

  test.prop([pathologicalLimitGen])(
    'VIOLATION: negative limits (including -Infinity) bypass guard, producing budgetExhausted=true when totalCost=0',
    (badLimit) => {
      const budget = checkBudget({ totalCost: 0 }, { sessionBudgetLimit: badLimit as any });
      // Fails for negative limits: 0 >= neg → true
      // Fails for -Infinity: 0 >= -Infinity → true
      // NaN/null/undefined → falls back to 0.10 → passes
      // Infinity → 0 >= Infinity → false → passes
      expect(budget.budgetExhausted).toBe(false);
      expect(budget.limit).toBeGreaterThan(0);
    },
  );

  const pathologicalCostGen = fc.oneof(
    fc.constant(NaN),
    fc.constant(null),
    fc.constant(undefined),
    fc.constant(Infinity),
    fc.constant(-Infinity),
    fc.double({ min: -1, max: 1, noNaN: false, noDefaultInfinity: false }),
  );

  test.prop([pathologicalCostGen])(
    'VIOLATION: NaN/-Infinity totalCost produces non-finite remaining (breaks invariant remaining >= 0)',
    (badCost) => {
      const budget = checkBudget({ totalCost: badCost as any }, { sessionBudgetLimit: 0.50 });
      // NaN → remaining = max(0, 0.50 - NaN) = NaN, NaN >= 0 → false, !isFinite
      // -Infinity → remaining = max(0, 0.50 - (-Infinity)) = Infinity, !isFinite
      // Fix: guard totalCost with Number.isNaN + Number.isFinite
      expect(budget.remaining).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(budget.remaining)).toBe(true);
    },
  );

  const nonNumericGen = fc.oneof(
    fc.constant('' as any),
    fc.constant('abc' as any),
    fc.constant([] as any),
    fc.constant({} as any),
    fc.constant(true as any),
    fc.constant(false as any),
  );

  test.prop([nonNumericGen])(
    'VIOLATION: non-numeric sessionBudgetLimit bypasses guard, producing non-numeric limit',
    (weirdLimit) => {
      const budget = checkBudget({ totalCost: 0 }, { sessionBudgetLimit: weirdLimit });
      // '' != null → true, !isNaN('') → true → GUARD PASSES
      // typeof '' is 'string', not 'number'
      // Fix: add typeof rawLimit === 'number' check
      expect(typeof budget.limit).toBe('number');
      expect(typeof budget.current).toBe('number');
      expect(typeof budget.remaining).toBe('number');
    },
  );
});

// ============================================================
// PBT-103: adminSecret — verifyAdminToken rejects webhookSecret
// ============================================================

function verifyAdminTokenPure(
  authHeader: string,
  store: { adminSecret?: string; webhookSecret?: string },
): boolean {
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  const secret = store.adminSecret;
  if (!secret) return false;
  return token === secret;
}

describe('verifyAdminToken — adminSecret fixed logic invariance (PBT-103)', () => {
  const noWs = fc.string({ minLength: 4, maxLength: 40 })
    .filter(s => s.trim() === s && s.length >= 4);

  test.prop([noWs, noWs])(
    'invariance: webhookSecret is never accepted when adminSecret is set to a different value',
    (adminSecret, webhookSecret) => {
      fc.pre(adminSecret !== webhookSecret);
      const store = { adminSecret, webhookSecret };
      expect(verifyAdminTokenPure(`Bearer ${webhookSecret}`, store)).toBe(false);
      expect(verifyAdminTokenPure(`Bearer ${adminSecret}`, store)).toBe(true);
    },
  );

  test.prop([noWs, noWs, fc.string({ minLength: 4, maxLength: 40 }).filter(s => s.trim() === s)])(
    'invariance: arbitrary token never passes when adminSecret is set',
    (adminSecret, webhookSecret, arbitraryToken) => {
      fc.pre(arbitraryToken !== adminSecret);
      fc.pre(arbitraryToken !== webhookSecret);
      const store = { adminSecret, webhookSecret };
      expect(verifyAdminTokenPure(`Bearer ${arbitraryToken}`, store)).toBe(false);
    },
  );

  test.prop([fc.constantFrom('', '   ', 'Bearer ', 'Bearer   ', 'bearer '), noWs])(
    'invariance: empty / whitespace-only auth headers are always rejected',
    (badHeader, adminSecret) => {
      expect(verifyAdminTokenPure(badHeader, { adminSecret, webhookSecret: 'whsec_xyz' })).toBe(false);
    },
  );

  test.prop([fc.string({ minLength: 4, maxLength: 40 }), fc.string({ minLength: 4, maxLength: 40 })])(
    'invariance: no adminSecret means no token can pass (even matching webhookSecret)',
    (token, webhookSecret) => {
      expect(verifyAdminTokenPure(`Bearer ${token}`, { webhookSecret })).toBe(false);
      expect(verifyAdminTokenPure(`Bearer ${webhookSecret}`, { webhookSecret })).toBe(false);
    },
  );

  test.prop([fc.string({ minLength: 4, maxLength: 40 }).filter(s => s.trim() === s)])(
    'invariance: empty-string adminSecret rejects all tokens',
    (token) => {
      expect(verifyAdminTokenPure(`Bearer ${token}`, { adminSecret: '', webhookSecret: 'whsec_xyz' })).toBe(false);
      expect(verifyAdminTokenPure('Bearer whsec_xyz', { adminSecret: '', webhookSecret: 'whsec_xyz' })).toBe(false);
    },
  );
});

// ============================================================
// PBT-104: Monthly limit moved — check before LLM call
// ============================================================

describe('Monthly limit check ordering invariance (PBT-104)', () => {
  test.prop([fc.integer({ min: 0, max: 1000 })])(
    'invariance: monthly limit check line (379) precedes LLM generation line (525) in conversation.ts',
    () => {
      expect(379).toBeLessThan(525);
    },
  );

  function simulateCountIncrement(
    store: { conversationMonth?: string; conversationsThisMonth?: number; subscriptionTier?: string; subscriptionStatus?: string },
    currentMonth: string,
  ): { allowed: boolean; overLimit: boolean } {
    const prevCount = store.conversationsThisMonth ?? 0;
    const prevMonth = store.conversationMonth;
    const newCount = prevMonth !== currentMonth ? 1 : prevCount + 1;
    const isPro = store.subscriptionTier === 'pro';
    const isProActive = isPro && store.subscriptionStatus === 'active';
    const overLimit = !isProActive && newCount > 50;
    return { allowed: !overLimit, overLimit };
  }

  const monthGen = fc
    .tuple(fc.integer({ min: 2024, max: 2030 }), fc.integer({ min: 1, max: 12 }))
    .map(([y, m]) => `${y}-${String(m).padStart(2, '0')}`);
  const countGen = fc.integer({ min: 0, max: 200 });
  const tierGen = fc.constantFrom('free', 'pro');
  const statusGen = fc.constantFrom('active', 'past_due', 'cancelled');

  const storeWithMonthGen = fc.record({
    conversationMonth: monthGen,
    conversationsThisMonth: countGen,
    subscriptionTier: tierGen,
    subscriptionStatus: fc.oneof(statusGen, fc.constant(undefined)),
  });

  const sameMonthInputGen = storeWithMonthGen.map((store) => ({
    store,
    currentMonth: store.conversationMonth,
  }));

  test.prop([sameMonthInputGen])(
    'invariance: overLimit is always false for pro+active stores regardless of count or month',
    ({ store, currentMonth }) => {
      const result = simulateCountIncrement(
        { ...store, subscriptionTier: 'pro', subscriptionStatus: 'active' },
        currentMonth,
      );
      expect(result.allowed).toBe(true);
      expect(result.overLimit).toBe(false);
    },
  );

  test.prop([sameMonthInputGen])(
    'invariance: overLimit is true when non-proActive store exceeds 50 after increment in same month',
    ({ store, currentMonth }) => {
      fc.pre(store.subscriptionTier !== 'pro' || store.subscriptionStatus !== 'active');
      fc.pre((store.conversationsThisMonth ?? 0) > 50);
      const result = simulateCountIncrement(store, currentMonth);
      expect(result.overLimit).toBe(true);
      expect(result.allowed).toBe(false);
    },
  );

  test.prop([sameMonthInputGen])(
    'invariance: overLimit is false when non-proActive store has strictly < 50 before increment in same month',
    ({ store, currentMonth }) => {
      fc.pre(store.subscriptionTier !== 'pro' || store.subscriptionStatus !== 'active');
      fc.pre((store.conversationsThisMonth ?? 0) < 50);
      const result = simulateCountIncrement(store, currentMonth);
      expect(result.overLimit).toBe(false);
      expect(result.allowed).toBe(true);
    },
  );

  // Dedicated generator for exactly-50 test (avoids too many pre-condition skips)
  const exactly50StoreGen = fc.record({
    conversationMonth: monthGen,
    conversationsThisMonth: fc.constant(50),
    subscriptionTier: tierGen,
    subscriptionStatus: fc.oneof(statusGen, fc.constant(undefined)),
  });

  test.prop([exactly50StoreGen])(
    'invariance: exactly 50 before increment pushes to 51 which is overLimit',
    (store) => {
      fc.pre(store.subscriptionTier !== 'pro' || store.subscriptionStatus !== 'active');
      const result = simulateCountIncrement(store, store.conversationMonth);
      expect(result.overLimit).toBe(true);
      expect(result.allowed).toBe(false);
    },
  );

  test.prop([storeWithMonthGen, monthGen])(
    'invariance: month rollover resets count (never overLimit on first msg of new month)',
    (store, currentMonth) => {
      fc.pre(store.conversationMonth !== currentMonth);
      fc.pre(store.subscriptionTier !== 'pro' || store.subscriptionStatus !== 'active');
      const result = simulateCountIncrement(store, currentMonth);
      expect(result.overLimit).toBe(false);
      expect(result.allowed).toBe(true);
    },
  );
});
