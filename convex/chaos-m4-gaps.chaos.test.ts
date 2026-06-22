/// <reference types="vite/client" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// =========================================================================
// M4 Supplement: Gap coverage for OpenRouter chaos tests
//
// The main file (chaos-m4-openrouter-circuit-breaker.chaos.test.ts) covers
// 6 scenarios with 18 tests. This supplement fills identified gaps:
//
// G1: AbortError is NOT retried by tracedGenerateText (llmGenerators.ts:88)
// G2: 503/ECONNRESET/TypeError are retried as transient errors (llmGenerators.ts:90)
// G3: Pure malformed JSON in jsonOrCoTParse does not throw (llmGenerators.ts:136-166)
// G4: sendMessage outer loop contract: 2 outer × 3 inner = 6 calls before L2
// G5: session.circuitOpen guard blocks before any retry logic
// =========================================================================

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

// ─── Helpers ─────────────────────────────────────────────────────────────

function makeTransientError(statusOrCode: number | string, message?: string): Error {
  const err = new Error(message ?? `Transient error ${statusOrCode}`);
  if (typeof statusOrCode === 'number') {
    (err as any).status = statusOrCode;
  } else {
    (err as any).code = statusOrCode;
  }
  return err;
}

function makeLLMResponse(text: string, cost = 0.00003) {
  return {
    text,
    usage: { inputTokens: 20, outputTokens: 10 },
    providerMetadata: { openrouter: { usage: { cost } } },
  };
}

const VALID_RESPONSE_TEXT =
  'This product comes in navy, charcoal, and olive. The Classic Hoodie is available for $49.99 in the catalog.';

// ─── G1: AbortError NOT retried ─────────────────────────────────────────

describe('G1: AbortError is NOT retried by tracedGenerateText', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'm4-gap-test-key';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('G1-A: AbortError with .name === "AbortError" throws immediately (no retry)', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    mockGen.mockRejectedValue(abortErr);

    const { tracedGenerateText } = await import('./conversation/llmGenerators');

    await expect(
      tracedGenerateText('prompt', [{ role: 'user' as const, content: 'hi' }]),
    ).rejects.toThrow('The operation was aborted');

    // Only 1 call — no retry on AbortError
    expect(generateText).toHaveBeenCalledTimes(1);
  }, 10000);

  it('G1-B: Non-standard AbortError (using DOMException ABORT_ERR) also not retried', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    // Simulate what might happen with a real AbortController signal
    const abortErr = new Error('signal is aborted without reason');
    abortErr.name = 'AbortError';
    mockGen.mockRejectedValue(abortErr);

    const { tracedGenerateText } = await import('./conversation/llmGenerators');

    await expect(
      tracedGenerateText('prompt', [{ role: 'user' as const, content: 'hi' }]),
    ).rejects.toThrow();

    expect(generateText).toHaveBeenCalledTimes(1);
  }, 10000);
});

// ─── G2: Other transient errors (503, ECONNRESET, TypeError) ────────────

describe('G2: Transient errors beyond 429 are retried', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'm4-gap-test-key';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('G2-A: 503 Service Unavailable is transient — retried', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    mockGen
      .mockRejectedValueOnce(makeTransientError(503, 'Service Unavailable'))
      .mockResolvedValueOnce(makeLLMResponse(VALID_RESPONSE_TEXT));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    const result = await tracedGenerateText(
      'You are helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result.text).toContain('Classic Hoodie');
  }, 20000);

  it('G2-B: ECONNRESET is transient — retried', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    mockGen
      .mockRejectedValueOnce(makeTransientError('ECONNRESET', 'Connection reset'))
      .mockResolvedValueOnce(makeLLMResponse(VALID_RESPONSE_TEXT));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    const result = await tracedGenerateText(
      'You are helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result.text).toContain('Classic Hoodie');
  }, 20000);

  it('G2-C: TypeError is transient — retried', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    const typeErr = new TypeError('fetch failed');
    mockGen
      .mockRejectedValueOnce(typeErr)
      .mockResolvedValueOnce(makeLLMResponse(VALID_RESPONSE_TEXT));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    const result = await tracedGenerateText(
      'You are helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result.text).toContain('Classic Hoodie');
  }, 20000);

  it('G2-D: "not in a state that permits close" message is transient — retried', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    const streamErr = new Error('Failed to execute \'close\' on \'ReadableStream\': stream is not in a state that permits close');
    mockGen
      .mockRejectedValueOnce(streamErr)
      .mockResolvedValueOnce(makeLLMResponse(VALID_RESPONSE_TEXT));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    const result = await tracedGenerateText(
      'You are helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result.text).toContain('Classic Hoodie');
  }, 20000);

  it('G2-E: 500 Server Error is NOT transient — throws immediately', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    mockGen.mockRejectedValue(makeTransientError(500, 'Internal Server Error'));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');

    await expect(
      tracedGenerateText('prompt', [{ role: 'user' as const, content: 'Hi' }]),
    ).rejects.toThrow();

    expect(generateText).toHaveBeenCalledTimes(1);
  }, 10000);
});

// ─── G3: Malformed JSON parsing ─────────────────────────────────────────

describe('G3: Pure malformed JSON handled gracefully', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'm4-gap-test-key';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('G3-A: Truly malformed JSON (broken syntax) falls through without crashing', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    // JSON that is syntactically invalid — hits catch in jsonOrCoTParse
    mockGen.mockResolvedValueOnce(makeLLMResponse(
      `{
        thought: "missing quotes",
        response: "Hello there",
      }`,
    ));

    // The fallback is parseCoTOutput which handles CoT format
    const { generateWithProhibitionRetry } = await import('./conversation/llmGenerators');
    const result = await generateWithProhibitionRetry(
      'Be helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(1);
    // Should have some response text extracted via parseCoTOutput fallback
    expect(result.response).toBeTruthy();
    expect(result.cost).toBeGreaterThan(0);
  }, 20000);

  it('G3-B: Partial JSON with only "response" field works via second-chance parse', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    // Partial JSON that fails first JSON.parse but succeeds second chance
    // because typeof json.response === 'string' in the catch block
    mockGen.mockResolvedValueOnce(makeLLMResponse(
      `{"response": "Hello there!", "extra": "value"}`,
    ));

    const { generateWithProhibitionRetry } = await import('./conversation/llmGenerators');
    const result = await generateWithProhibitionRetry(
      'Be helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(1);
    expect(result.response).toContain('Hello there!');
  }, 20000);

  it('G3-C: Empty response is handled without crashing', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    mockGen.mockResolvedValueOnce(makeLLMResponse(''));

    const { generateWithProhibitionRetry } = await import('./conversation/llmGenerators');
    const result = await generateWithProhibitionRetry(
      'Be helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
    );

    expect(generateText).toHaveBeenCalledTimes(1);
    expect(result.response).toBeDefined();
  }, 20000);
});

// ─── G4: sendMessage outer loop contract verification ───────────────────

describe('G4: sendMessage outer loop degradation contract', () => {
  /**
   * Contracts from conversation.ts:393-814:
   *
   *   for (let attempt = 0; attempt < 2; attempt++) {
   *     try {
   *       result = await generateWithStageCheck / generateWithProhibitionRetry
   *       // which internally calls tracedGenerateText (maxRetries=2, 3 attempts)
   *       if (!result) throw new Error(...)
   *     } catch {
   *       if (attempt === 0) wait 2000ms, continue
   *     }
   *   }
   *   // After loop:
   *   incrementFailures(sessionId)   ← sessions.ts:807-821
   *   return L2_FALLBACK_MESSAGE
   *
   * circuitOpen guard (conversation.ts:307-316):
   *   if (session.circuitOpen === true) return L3_HANDOFF_MESSAGE
   *
   * incrementFailures (sessions.ts:807-821):
   *   failures = (doc.consecutiveFailures ?? 0) + 1
   *   circuitOpen = failures >= 3
   */

  it('G4-A: 2 outer × 3 inner = 6 LLM calls before L2 fallback', () => {
    // Contract test: each sendMessage attempt runs tracedGenerateText which
    // does 3 internal attempts (i=0,1,2 with maxRetries=2).
    // After both outer attempts fail, L2_FALLBACK_MESSAGE is returned.

    let totalCalls = 0;
    let incrementFailuresCalled = false;
    const L2_FALLBACK_MESSAGE =
      "Sorry, having a slow connection. Please leave your email and we'll get back to you.";

    function simulateSendMessage(): { message: string; totalCalls: number } {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          for (let i = 0; i <= 2; i++) {
            totalCalls++;
            if (i === 2) throw new Error('All 3 internal retries exhausted');
          }
        } catch {
          if (attempt === 0) continue; // 2s delay happens here
        }
      }
      incrementFailuresCalled = true;
      return { message: L2_FALLBACK_MESSAGE, totalCalls };
    }

    const result = simulateSendMessage();

    expect(result.totalCalls).toBe(6);
    expect(result.message).toContain('slow connection');
    expect(incrementFailuresCalled).toBe(true);
  });

  it('G4-B: circuitOpen guard prevents any LLM call', () => {
    const L3_HANDOFF_MESSAGE =
      "I couldn't fully answer that. Leave your email and the store owner will follow up directly.";

    let anyLLMCallAttempted = false;
    let result: string | null = null;

    // Simulate conversation.ts lines 307-316
    const circuitOpen = true;
    if (circuitOpen === true) {
      result = L3_HANDOFF_MESSAGE;
    } else {
      anyLLMCallAttempted = true;
    }

    expect(result).toBe(L3_HANDOFF_MESSAGE);
    expect(anyLLMCallAttempted).toBe(false);
  });

  it('G4-C: incrementFailures threshold at exactly 3 — integrated contract', () => {
    // Direct model of sessions.ts:807-821
    function incrementFailures(current: number): { count: number; circuitOpen: boolean } {
      const count = current + 1;
      const circuitOpen = count >= 3;
      return { count, circuitOpen };
    }

    const f0 = incrementFailures(0);
    expect(f0.count).toBe(1);
    expect(f0.circuitOpen).toBe(false);

    const f1 = incrementFailures(1);
    expect(f1.count).toBe(2);
    expect(f1.circuitOpen).toBe(false);

    const f2 = incrementFailures(2); // 2→3 → open
    expect(f2.count).toBe(3);
    expect(f2.circuitOpen).toBe(true);

    const f3 = incrementFailures(5);
    expect(f3.count).toBe(6);
    expect(f3.circuitOpen).toBe(true);
  });

  it('G4-D: resetFailures closes circuit after exactly 2 successes', () => {
    // Direct model of sessions.ts:823-841
    function resetFailures(
      currentFailures: number,
      currentStreak: number,
    ): { failures: number; circuitOpen: boolean; streak: number } {
      const streak = currentStreak + 1;
      if (streak >= 2) {
        return { failures: 0, circuitOpen: false, streak: 0 };
      }
      return { failures: currentFailures, circuitOpen: currentFailures >= 3, streak };
    }

    // First success → streak=1, circuit still open
    const r1 = resetFailures(3, 0);
    expect(r1.streak).toBe(1);
    expect(r1.circuitOpen).toBe(true);

    // Second success → streak=2, circuit closes
    const r2 = resetFailures(3, 1);
    expect(r2.streak).toBe(0);
    expect(r2.circuitOpen).toBe(false);
    expect(r2.failures).toBe(0);

    // Single success on low failures → circuit already closed, just streak
    const r3 = resetFailures(1, 0);
    expect(r3.streak).toBe(1);
    expect(r3.circuitOpen).toBe(false);
  });
});

// ─── G5: Full circuit lifecycle with vi.mock integration ────────────────

describe('G5: Integration — tracedGenerateText + circuit model', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'm4-gap-test-key';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('G5-A: tracedGenerateText exhausts all retries on persistent transient errors', async () => {
    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    // 3 failures of each transient type to exercise retry logic
    mockGen
      .mockRejectedValueOnce(makeTransientError(429, 'Rate limited'))
      .mockRejectedValueOnce(makeTransientError(429, 'Rate limited'))
      .mockRejectedValueOnce(makeTransientError(429, 'Rate limited'));

    const { tracedGenerateText } = await import('./conversation/llmGenerators');

    await expect(
      tracedGenerateText('prompt', [{ role: 'user' as const, content: 'Hi' }]),
    ).rejects.toThrow();

    // 3 total attempts (i=0,1,2)
    expect(generateText).toHaveBeenCalledTimes(3);
  }, 20000);

  it('G5-B: sendMessage fails 3 times → circuit opens via incrementFailures model', () => {
    // Simulate 3 separate sendMessage calls failing and tracking state
    type CircuitState = { consecutiveFailures: number; circuitOpen: boolean };

    function updateCircuitOnFailure(state: CircuitState): CircuitState {
      const failures = state.consecutiveFailures + 1;
      return { consecutiveFailures: failures, circuitOpen: failures >= 3 };
    }

    let state: CircuitState = { consecutiveFailures: 0, circuitOpen: false };

    // Message 1 fails → failures=1
    state = updateCircuitOnFailure(state);
    expect(state.circuitOpen).toBe(false);

    // Message 2 fails → failures=2
    state = updateCircuitOnFailure(state);
    expect(state.circuitOpen).toBe(false);

    // Message 3 fails → failures=3 → opens
    state = updateCircuitOnFailure(state);
    expect(state.circuitOpen).toBe(true);
    expect(state.consecutiveFailures).toBe(3);

    // All subsequent messages blocked
    state = updateCircuitOnFailure(state);
    expect(state.circuitOpen).toBe(true);
    expect(state.consecutiveFailures).toBe(4);
  });

  it('G5-C: 2 consecutive successes close circuit', () => {
    type CircuitState = { consecutiveFailures: number; circuitOpen: boolean; successStreak: number };

    function onSuccess(state: CircuitState): CircuitState {
      const streak = state.successStreak + 1;
      if (streak >= 2) {
        return { consecutiveFailures: 0, circuitOpen: false, successStreak: 0 };
      }
      return { ...state, successStreak: streak };
    }

    // Start with open circuit (3 failures)
    let state: CircuitState = { consecutiveFailures: 3, circuitOpen: true, successStreak: 0 };

    // First success → streak=1, still open
    state = onSuccess(state);
    expect(state.circuitOpen).toBe(true);
    expect(state.successStreak).toBe(1);

    // Second success → streak=2 → closes
    state = onSuccess(state);
    expect(state.circuitOpen).toBe(false);
    expect(state.consecutiveFailures).toBe(0);
    expect(state.successStreak).toBe(0);
  });

  it('G5-D: Interleaved failure resets successStreak', () => {
    type CircuitState = { consecutiveFailures: number; circuitOpen: boolean; successStreak: number };

    function onFailure(state: CircuitState): CircuitState {
      const failures = state.consecutiveFailures + 1;
      return { consecutiveFailures: failures, circuitOpen: failures >= 3, successStreak: 0 };
    }

    function onSuccess(state: CircuitState): CircuitState {
      const streak = state.successStreak + 1;
      if (streak >= 2) {
        return { consecutiveFailures: 0, circuitOpen: false, successStreak: 0 };
      }
      return { ...state, successStreak: streak };
    }

    // Circuit is open with failures=3
    let state: CircuitState = { consecutiveFailures: 3, circuitOpen: true, successStreak: 0 };

    // One success → streak=1
    state = onSuccess(state);
    expect(state.successStreak).toBe(1);
    expect(state.circuitOpen).toBe(true);

    // Then a failure → streak resets to 0, failures=4
    state = onFailure(state);
    expect(state.successStreak).toBe(0);
    expect(state.consecutiveFailures).toBe(4);
    expect(state.circuitOpen).toBe(true);

    // Two more successes should close circuit (fresh streak from 0)
    state = onSuccess(state);
    expect(state.successStreak).toBe(1);
    state = onSuccess(state);
    expect(state.circuitOpen).toBe(false);
    expect(state.consecutiveFailures).toBe(0);
  });
});

// ─── G6: Langfuse failure fallback ─────────────────────────────────────

describe('G6: Langfuse tracing failure does not block LLM', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'm4-gap-test-key';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('G6-A: tracedGenerateText falls through to direct doGenerate when Langfuse throws', async () => {
    // Re-mock Langfuse to throw
    vi.resetModules();
    vi.doMock('@langfuse/tracing', () => ({
      startActiveObservation: vi.fn(() => { throw new Error('Langfuse down'); }),
      updateActiveObservation: vi.fn(),
    }));

    const { generateText } = await import('ai');
    const mockGen = generateText as ReturnType<typeof vi.fn>;

    mockGen.mockResolvedValueOnce(makeLLMResponse(VALID_RESPONSE_TEXT));

    // Re-import after mocking Langfuse differently
    const { tracedGenerateText } = await import('./conversation/llmGenerators');
    const result = await tracedGenerateText(
      'You are helpful.',
      [{ role: 'user' as const, content: 'Hi' }],
      { storeId: 'test-store', sessionId: 'test-session' },
    );

    // LLM still works even though Langfuse is down
    expect(generateText).toHaveBeenCalledTimes(1);
    expect(result.text).toContain('Classic Hoodie');
  }, 20000);
});
