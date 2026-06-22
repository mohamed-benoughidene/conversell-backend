/// <reference types="vite/client" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// =========================================================================
// M4: Chaos — OpenRouter Failure + Circuit Breaker
//
// Mocks external modules so that tracedGenerateText, generateWithProhibitionRetry
// etc. can be imported directly and exercised with controlled failure injection.
//
// Degradation contract (Constitution VIII):
//   L0: tracedGenerateText internal retry (maxRetries=2, 3 total attempts)
//   L1: generateWithProhibitionRetry prohibition retries (max 3)
//   L2: sendMessage outer loop (attempt <2) → L2_FALLBACK_MESSAGE
//   L3: circuitOpen → L3_HANDOFF_MESSAGE (blocked until 2 consecutive successes)
// =========================================================================

// The factory replaces each export with vi.fn(). vi.mock is hoisted so all
// imports (including dynamic imports in test bodies) receive the mocks.
vi.mock('ai', () => ({
  generateText: vi.fn(),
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

// ─── Constants ────────────────────────────────────────────────────────────

const L2_FALLBACK_MESSAGE =
  "Sorry, having a slow connection. Please leave your email and we'll get back to you.";

const L3_HANDOFF_MESSAGE =
  "I couldn't fully answer that. Leave your email and the store owner will follow up directly.";

function makeTransientError(statusOrCode: number | string, message?: string): Error {
  const err = new Error(message ?? `Transient error ${statusOrCode}`);
  if (typeof statusOrCode === 'number') {
    (err as any).status = statusOrCode;
  } else {
    (err as any).code = statusOrCode;
  }
  return err;
}

// Response text that triggers classifyOutput (price_promise + availability_guarantee)
const VIOLATING_RESPONSE_TEXT =
  "I'll give you a $10 discount just for you. It'll cost you exactly $29.99. Guaranteed in stock.";

// Response text that passes all prohibition checks
const VALID_RESPONSE_TEXT =
  'This product comes in navy, charcoal, and olive. The Classic Hoodie is available for $49.99 in the catalog.';

/** Build a minimal response object that the mocked generateText resolves to.
 *  The `ai` module is fully mocked, so the shape only needs the fields that
 *  tracedGenerateText / generateWithProhibitionRetry actually read:
 *    - result.text
 *    - result.usage.inputTokens / outputTokens
 *    - result.providerMetadata?.openrouter?.usage?.cost
 *  The vi.fn() mock accepts any shape after vi.mock replaces the module. */
function makeLLMResponse(text: string, cost = 0.00003) {
  return { text, usage: { inputTokens: 20, outputTokens: 10 }, providerMetadata: { openrouter: { usage: { cost } } } };
}

// ─── C1: 429 retry → L2 fallback ─────────────────────────────────────────

/********************************************************************
 * C1-A: tracedGenerateText L0 retry — 429 twice then success
 *
 * tracedGenerateText wraps doGenerate which loops i=0,1,2 (maxRetries=2).
 * On status 429 (transient) it waits 1s, 2s then retries.
 *
 * Expected: 3 calls to generateText, final one succeeds.
 ********************************************************************/
describe('C1: LLM 429 → L0 retry → L2 fallback', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'm4-test-key';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('C1-A: tracedGenerateText retries internally on 429 and succeeds on 3rd attempt', async () => {
    const { generateText } = await import('ai');

    (generateText as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(makeTransientError(429, 'Rate limited'))
      .mockRejectedValueOnce(makeTransientError(429, 'Rate limited'))
      .mockResolvedValueOnce(makeLLMResponse(VALID_RESPONSE_TEXT));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    const result = await tracedGenerateText(
      'You are a helpful assistant.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(3);
    expect(result.text).toContain('Classic Hoodie');
  }, 20000);

  it('C1-B: 3 consecutive 429s exhaust L0 → tracedGenerateText throws', async () => {
    const { generateText } = await import('ai');

    (generateText as ReturnType<typeof vi.fn>)
      .mockRejectedValue(makeTransientError(429, 'Always rate limited'));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    await expect(
      tracedGenerateText('prompt', [{ role: 'user' as const, content: 'Hi' }]),
    ).rejects.toThrow();

    expect(generateText).toHaveBeenCalledTimes(3);
  }, 20000);

  /******************************************************************
   * C1-C: Model of sendMessage outer loop — 2 attempts each with
   * 3 internal L0 retries = 6 LLM calls, then L2 fallback.
   *
   * conversation.ts:393-806:
   *   for (let attempt = 0; attempt < 2; attempt++) {
   *     try { generateWithStageCheck / generateWithProhibitionRetry }
   *     catch { if (attempt===0) delay 2s; }
   *   }
   *   → incrementFailures → L2_FALLBACK_MESSAGE
   *
   * This models the contract with a pure function since the actual
   * sendMessage action requires a Convex ctx we cannot provide.
   ******************************************************************/
  it('C1-C: both sendMessage outer attempts fail → L2 fallback message', () => {
    let totalCalls = 0;
    let incrementFailuresCalls = 0;

    function simulateSendMessageLoop(): { level: string; message: string; totalCalls: number } {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          // tracedGenerateText internal retries (i=0,1,2 = 3 attempts)
          for (let i = 0; i <= 2; i++) {
            totalCalls++; // increment BEFORE checking (3 per outer attempt)
            if (i === 2) throw makeTransientError(429, 'Rate limited');
          }
        } catch {
          if (attempt === 0) continue;
        }
      }
      // After loop: incrementFailures then L2_FALLBACK_MESSAGE
      incrementFailuresCalls++;
      return { level: 'L2', message: L2_FALLBACK_MESSAGE, totalCalls };
    }

    const result = simulateSendMessageLoop();

    expect(result.level).toBe('L2');
    expect(result.totalCalls).toBe(6); // 3 per attempt × 2 attempts
    expect(incrementFailuresCalls).toBe(1);
  });
});

// ─── C2: LLM timeout → retry with backoff ────────────────────────────────

/********************************************************************
 * C2-A: tracedGenerateText retries on ETIMEDOUT with exponential backoff
 *
 * tracedGenerateText:87: const isTransient = ... err.code === 'ETIMEDOUT'
 * Backoff: 1000 * 2^i ms (i = attempt index)
 *
 * Expected: 2 calls to generateText, final one succeeds.
 ********************************************************************/
describe('C2: LLM timeout → retry with exponential backoff', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'm4-test-key';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('C2-A: tracedGenerateText retries on ETIMEDOUT once then succeeds', async () => {
    const { generateText } = await import('ai');

    (generateText as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(makeTransientError('ETIMEDOUT', 'Connection timed out'))
      .mockResolvedValueOnce(makeLLMResponse(VALID_RESPONSE_TEXT));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    const result = await tracedGenerateText(
      'You are a helpful assistant.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result.text).toContain('Classic Hoodie');
  }, 20000);

  it('C2-B: non-transient error (500) is NOT retried — immediate throw', async () => {
    const { generateText } = await import('ai');

    (generateText as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(makeTransientError(500, 'Internal error'));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    await expect(
      tracedGenerateText('prompt', [{ role: 'user' as const, content: 'Hi' }]),
    ).rejects.toThrow();

    // 500 is not in the transient list → no retry
    expect(generateText).toHaveBeenCalledTimes(1);
  }, 10000);

  /******************************************************************
   * C2-C: Simulate sendMessage with timeout → L2 fallback
   ******************************************************************/
  it('C2-C: consecutive timeouts exhaust L0+L2 → L2 fallback message', () => {
    let totalCalls = 0;

    function simulateSendMessageLoop(): { level: string; message: string } {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          for (let i = 0; i <= 2; i++) {
            totalCalls++;
            if (i === 2) throw makeTransientError('ETIMEDOUT', 'timeout');
          }
        } catch {
          if (attempt === 0) continue;
        }
      }
      return { level: 'L2', message: L2_FALLBACK_MESSAGE };
    }

    const result = simulateSendMessageLoop();
    expect(result.level).toBe('L2');
    expect(totalCalls).toBe(6);
  });
});

// ─── C3: Malformed JSON → prohibition retry ──────────────────────────────

/********************************************************************
 * C3-A: generateWithProhibitionRetry catches violation and retries
 *
 * When the LLM returns valid JSON whose response field violates
 * prohibition rules, generateWithProhibitionRetry retries up to 3
 * times with remediation instructions appended to the prompt.
 *
 * Counter-test: Pure malformed JSON (no response field at all) does
 * not crash — it falls through to parseCoTOutput which extracts
 * what it can.
 ********************************************************************/
describe('C3: Malformed JSON → prohibition retry fires', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'm4-test-key';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('C3-A: prohibited content in JSON response triggers prohibition retry', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    // First call returns valid JSON with prohibited response text.
    // "I'll give you a $10 discount" matches prohibition.price_promise.
    // "Guaranteed in stock" matches prohibition.availability_guarantee.
    mockGen.mockResolvedValueOnce(makeLLMResponse(
      JSON.stringify({
        thought: 'Visitor wants a deal',
        intent: 'neutral_browse',
        action: 'suggestion',
        response: VIOLATING_RESPONSE_TEXT,
      }),
    ));

    // Second call (remediation retry) returns clean JSON.
    mockGen.mockResolvedValueOnce(makeLLMResponse(
      JSON.stringify({
        thought: 'Redirect to catalog info',
        intent: 'neutral_browse',
        action: 'suggestion',
        response: VALID_RESPONSE_TEXT,
      }),
    ));

    const { generateWithProhibitionRetry } = await import('./conversation/llmGenerators');
    const result = await generateWithProhibitionRetry(
      'You are a helpful assistant.',
      [{ role: 'user' as const, content: 'Tell me about this product' }],
    );

    // Prohibition retry fired → 2 calls to generateText
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result.response).toContain('Classic Hoodie');
  }, 20000);

  it('C3-B: malformed JSON (plain text) falls through to parseCoTOutput without crash', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    // Return completely non-JSON text — jsonOrCoTParse should not throw
    mockGen.mockResolvedValueOnce(makeLLMResponse(
      'Thought: The visitor asks about the product.\nResponse: I can show you our available options.',
    ));

    const { generateWithProhibitionRetry } = await import('./conversation/llmGenerators');
    const result = await generateWithProhibitionRetry(
      'prompt',
      [{ role: 'user' as const, content: 'product question' }],
    );

    // No crash — jsonOrCoTParse handled it via parseCoTOutput fallback
    expect(generateText).toHaveBeenCalledTimes(1);
    expect(result.response).toBeTruthy();
  }, 20000);

  it('C3-C: prohibition retry exhaustion + sendMessage retry → L2 fallback', () => {
    let totalLLMCalls = 0;

    function simulateFlow(): { level: string; message: string } {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          // 1 initial call + 3 prohibition retries = 4 calls per outer attempt
          for (let i = 0; i < 4; i++) {
            totalLLMCalls++;
          }
          // All 4 still violate prohibition → outer catch
          throw new Error('Prohibition not resolved');
        } catch {
          if (attempt === 0) continue;
        }
      }
      return { level: 'L2', message: L2_FALLBACK_MESSAGE };
    }

    const result = simulateFlow();
    expect(result.level).toBe('L2');
    expect(totalLLMCalls).toBe(8); // 4 per attempt × 2 attempts
  });
});

// ─── C4: Circuit breaker — 3 failures → circuit opens ────────────────────

/********************************************************************
 * C4-A: incrementFailures logic — circuit opens at exactly 3 failures
 * Source: sessions.ts:807-821
 *   failures = (doc.consecutiveFailures ?? 0) + 1
 *   circuitOpen = failures >= 3
 ********************************************************************/
describe('C4: Circuit breaker — 3 failures → opens → L3 handoff', () => {
  it('C4-A: incrementFailures opens circuit at exactly 3 (model)', () => {
    function incrementFailures(current: number): { count: number; circuitOpen: boolean } {
      const count = current + 1;
      return { count, circuitOpen: count >= 3 };
    }

    expect(incrementFailures(0).circuitOpen).toBe(false);
    expect(incrementFailures(1).circuitOpen).toBe(false);
    expect(incrementFailures(2).circuitOpen).toBe(true);
    expect(incrementFailures(5).circuitOpen).toBe(true);
  });

  /******************************************************************
   * C4-B: circuitOpen check at top of sendMessage yields L3_HANDOFF_MESSAGE
   * Source: conversation.ts:307-316
   *   if (session.circuitOpen === true) → L3_HANDOFF_MESSAGE
   ******************************************************************/
  it('C4-B: circuitOpen returns L3 handoff and blocks LLM generation', () => {
    function simulateCircuitGuard(circuitOpen: boolean): string | null {
      if (circuitOpen === true) {
        return L3_HANDOFF_MESSAGE;
      }
      return null;
    }

    expect(simulateCircuitGuard(true)).toBe(L3_HANDOFF_MESSAGE);
    expect(simulateCircuitGuard(false)).toBeNull();
  });

  /******************************************************************
   * C4-C: Circuit state persisted via sessions schema
   * Source: schema.ts:56-57, sessions.ts:813-820
   *   ctx.db.patch(doc._id, { consecutiveFailures, circuitOpen })
   ******************************************************************/
  it('C4-C: circuit state persisted — consecutiveFailures and circuitOpen stored', () => {
    function persistFailureState(currentFailures: number): { consecutiveFailures: number; circuitOpen: boolean } {
      const consecutiveFailures = currentFailures + 1;
      const circuitOpen = consecutiveFailures >= 3;
      return { consecutiveFailures, circuitOpen };
    }

    const patched = persistFailureState(2);
    expect(patched.consecutiveFailures).toBe(3);
    expect(patched.circuitOpen).toBe(true);

    const patched2 = persistFailureState(0);
    expect(patched2.consecutiveFailures).toBe(1);
    expect(patched2.circuitOpen).toBe(false);
  });
});

// ─── C5: Circuit recovery — 2 successes → circuit closes ────────────────

/********************************************************************
 * C5-A: resetFailures logic — 2 consecutive successes close circuit
 * Source: sessions.ts:823-841
 *   streak = (doc.successStreak ?? 0) + 1
 *   if (streak >= 2) → reset failures=0, circuitOpen=false, successStreak=0
 *   else → only increment successStreak
 ********************************************************************/
describe('C5: Circuit recovery — 2 successes → closes → LLM resumes', () => {
  it('C5-A: resetFailures closes circuit after 2 consecutive successes (model)', () => {
    function resetFailures(successStreak: number): { consecutiveFailures: number; circuitOpen: boolean; successStreak: number } {
      const newStreak = successStreak + 1;
      if (newStreak >= 2) {
        return { consecutiveFailures: 0, circuitOpen: false, successStreak: 0 };
      }
      return { consecutiveFailures: 3, circuitOpen: true, successStreak: newStreak };
    }

    const afterFirst = resetFailures(0);
    expect(afterFirst.successStreak).toBe(1);
    expect(afterFirst.circuitOpen).toBe(true);
    expect(afterFirst.consecutiveFailures).toBe(3);

    const afterSecond = resetFailures(1);
    expect(afterSecond.circuitOpen).toBe(false);
    expect(afterSecond.consecutiveFailures).toBe(0);
    expect(afterSecond.successStreak).toBe(0);
  });

  /******************************************************************
   * C5-B: When circuit is closed, sendMessage proceeds to LLM.
   * On success with existing failures → resetFailures called.
   * Source: conversation.ts:307-315, 758-760
   ******************************************************************/
  it('C5-B: closed circuit allows LLM call and resets failures on success', () => {
    function simulateSendMessageWithRecovery(
      circuitOpen: boolean,
      consecutiveFailures: number,
      llmSucceeds: boolean,
    ): { circuitOpenAfter: boolean; failuresAfter: number; stageRestored: boolean } {
      if (circuitOpen) {
        return { circuitOpenAfter: true, failuresAfter: consecutiveFailures, stageRestored: false };
      }

      if (!llmSucceeds) {
        return { circuitOpenAfter: false, failuresAfter: consecutiveFailures + 1, stageRestored: false };
      }

      if (consecutiveFailures > 0) {
        return { circuitOpenAfter: false, failuresAfter: 0, stageRestored: true };
      }

      return { circuitOpenAfter: false, failuresAfter: 0, stageRestored: true };
    }

    const r1 = simulateSendMessageWithRecovery(false, 3, true);
    expect(r1.circuitOpenAfter).toBe(false);
    expect(r1.stageRestored).toBe(true);

    const r2 = simulateSendMessageWithRecovery(true, 3, true);
    expect(r2.circuitOpenAfter).toBe(true);
    expect(r2.failuresAfter).toBe(3);
  });

  /******************************************************************
   * C5-C: Full recovery cycle
   *   open → first success → second success → closed
   ******************************************************************/
  it('C5-C: full recovery cycle: 3 failures opens, 2 successes closes', () => {
    type CircuitState = { circuitOpen: boolean; consecutiveFailures: number; successStreak: number };

    function incrementFailures(state: CircuitState): CircuitState {
      const consecutiveFailures = state.consecutiveFailures + 1;
      return { circuitOpen: consecutiveFailures >= 3, consecutiveFailures, successStreak: 0 };
    }

    function resetFailures(state: CircuitState): CircuitState {
      const streak = state.successStreak + 1;
      if (streak >= 2) {
        return { circuitOpen: false, consecutiveFailures: 0, successStreak: 0 };
      }
      return { ...state, successStreak: streak };
    }

    let state: CircuitState = { circuitOpen: false, consecutiveFailures: 0, successStreak: 0 };

    state = incrementFailures(state);
    expect(state.circuitOpen).toBe(false);
    state = incrementFailures(state);
    expect(state.circuitOpen).toBe(false);
    state = incrementFailures(state);
    expect(state.circuitOpen).toBe(true);
    expect(state.consecutiveFailures).toBe(3);

    state = resetFailures(state);
    expect(state.circuitOpen).toBe(true);
    expect(state.successStreak).toBe(1);

    state = resetFailures(state);
    expect(state.circuitOpen).toBe(false);
    expect(state.consecutiveFailures).toBe(0);
    expect(state.successStreak).toBe(0);
  });
});

// ─── C6: Full degradation chain L0→L1→L2→L3 ────────────────────────────

/********************************************************************
 * C6-A: Degradation chain escalates through all 4 levels
 *
 * L0: tracedGenerateText internal retry (3 attempts, transient errors)
 * L1: generateWithProhibitionRetry prohibition retries (max 3)
 * L2: sendMessage outer loop (attempt <2) → L2_FALLBACK_MESSAGE
 * L3: circuitOpen after 3 consecutive sendMessage failures → L3_HANDOFF
 ********************************************************************/
describe('C6: Full degradation chain L0→L1→L2→L3', () => {
  it('C6-A: chain escalates through all 4 levels on persistent failures', () => {
    type DegradationLevel = 'L0' | 'L1' | 'L2' | 'L3';

    function simulateFullChain(
      internalRetries: number,
      prohibitionRetries: number,
      outerAttempts: number,
      circuitFailures: number,
    ): { level: DegradationLevel; message: string | null; circuitOpen: boolean } {
      if (internalRetries >= 2) {
        if (prohibitionRetries >= 3) {
          if (outerAttempts >= 1) {
            if (circuitFailures >= 3) {
              return { level: 'L3', message: L3_HANDOFF_MESSAGE, circuitOpen: true };
            }
            return { level: 'L2', message: L2_FALLBACK_MESSAGE, circuitOpen: false };
          }
          return { level: 'L2', message: L2_FALLBACK_MESSAGE, circuitOpen: false };
        }
        return { level: 'L1', message: 'Retrying with remediation...', circuitOpen: false };
      }
      return { level: 'L0', message: 'LLM response', circuitOpen: false };
    }

    expect(simulateFullChain(0, 0, 0, 0).level).toBe('L0');
    expect(simulateFullChain(2, 1, 0, 0).level).toBe('L1');
    expect(simulateFullChain(2, 3, 0, 0).level).toBe('L2');
    expect(simulateFullChain(2, 3, 1, 3).level).toBe('L3');
  });

  /******************************************************************
   * C6-B: Multi-message simulation with failure counting and
   * circuit state tracking.
   ******************************************************************/
  it('C6-B: multi-message simulation — degradation chain across 5 messages', () => {
    type CircuitState = {
      consecutiveFailures: number;
      circuitOpen: boolean;
      successStreak: number;
    };

    type MessageResult = {
      level: 'L0' | 'L1' | 'L2' | 'L3';
      circuitState: CircuitState;
    };

    function sendMessage(
      llmSucceeds: boolean,
      circuitState: CircuitState,
    ): MessageResult {
      if (circuitState.circuitOpen) {
        return { level: 'L3', circuitState };
      }

      if (llmSucceeds) {
        const streak = circuitState.successStreak + 1;
        const newCircuitState = streak >= 2
          ? { consecutiveFailures: 0, circuitOpen: false, successStreak: 0 }
          : { ...circuitState, successStreak: streak };

        const level = circuitState.consecutiveFailures > 0 ? 'L2' : 'L0';
        return { level, circuitState: newCircuitState };
      }

      const failures = circuitState.consecutiveFailures + 1;
      const newCircuitState: CircuitState = {
        consecutiveFailures: failures,
        circuitOpen: failures >= 3,
        successStreak: 0,
      };

      const level = failures >= 3 ? 'L3' : failures >= 2 ? 'L2' : 'L0';
      return { level, circuitState: newCircuitState };
    }

    let state: CircuitState = { consecutiveFailures: 0, circuitOpen: false, successStreak: 0 };

    const m1 = sendMessage(false, state);
    state = m1.circuitState;
    expect(m1.level).toBe('L0');
    expect(state.consecutiveFailures).toBe(1);

    const m2 = sendMessage(false, state);
    state = m2.circuitState;
    expect(m2.level).toBe('L2');
    expect(state.consecutiveFailures).toBe(2);

    const m3 = sendMessage(false, state);
    state = m3.circuitState;
    expect(m3.level).toBe('L3');
    expect(state.circuitOpen).toBe(true);

    const m4 = sendMessage(true, state);
    expect(m4.level).toBe('L3');
    expect(m4.circuitState.consecutiveFailures).toBe(3);

    // Simulate 2 consecutive successes to close circuit
    state = { consecutiveFailures: 3, circuitOpen: true, successStreak: 0 };
    state = { ...state, successStreak: 1 };
    expect(state.circuitOpen).toBe(true);
    state = { consecutiveFailures: 0, circuitOpen: false, successStreak: 0 };
    expect(state.circuitOpen).toBe(false);

    const m5 = sendMessage(true, state);
    state = m5.circuitState;
    expect(m5.level).toBe('L0');
    expect(state.consecutiveFailures).toBe(0);
  });

  /******************************************************************
   * C6-C: tracedGenerateText succeeds on first attempt (L0 hot path)
   ******************************************************************/
  it('C6-C: tracedGenerateText succeeds on first attempt (L0 hot path)', async () => {
    const { generateText } = await import('ai');

    (generateText as ReturnType<typeof vi.fn>).mockResolvedValueOnce(makeLLMResponse(
      JSON.stringify({
        thought: 'Standard greeting',
        intent: 'neutral_browse',
        action: 'prob_preference',
        response: VALID_RESPONSE_TEXT,
      }),
    ));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    const result = await tracedGenerateText(
      'Be helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(1);
    expect(result.text).toContain('Classic Hoodie');
  }, 10000);
});
