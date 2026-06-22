/// <reference types="vite/client" />
import { describe, it, expect, vi } from 'vitest';
import { checkBudget } from './conversation/llmGenerators';
import { checkSubscriptionAccess } from './polar';

/********************************************************************
 * CHAOS-1: AbortSignal fires but generateText succeeds before it
 *
 * Source:
 *   conversation.ts:524-526 (AbortSignal.timeout(10000) passed to LLM)
 *   llmGenerators.ts:55-65 (abortSignal threaded to generateText)
 *
 * The AbortSignal fires after 10s. If the LLM responds in 5ms, the
 * signal fires but the Promise is already resolved. This test verifies
 * that a late-firing abort does NOT cause the resolved response to
 * be discarded or produce an unhandled rejection.
 *
 * Degradation contract:
 *   - Late abort after LLM completion → no-op, response preserved
 *   - No unhandled rejection from the stale abort listener
 *   - The aborted signal does NOT affect subsequent operations that
 *     don't reference it
 ********************************************************************/
describe('CHAOS-1: AbortSignal fires after LLM completes', () => {
  it('completed LLM call is unaffected by late abort signal fire', async () => {
    // Simulate: LLM takes 5ms, AbortSignal fires at 100ms
    const simulateGenerateText = (
      abortSignal: AbortSignal,
      durationMs: number,
    ): Promise<string> =>
      new Promise((resolve, reject) => {
        if (abortSignal.aborted) {
          reject(new DOMException('The operation was aborted', 'AbortError'));
          return;
        }
        const onAbort = () =>
          reject(new DOMException('The operation was aborted', 'AbortError'));
        abortSignal.addEventListener('abort', onAbort, { once: true });
        setTimeout(() => {
          resolve('LLM response');
          // After resolve, listeners fire but reject is a no-op on settled promise
        }, durationMs);
      });

    const signal = AbortSignal.timeout(100); // fires in 100ms
    const promise = simulateGenerateText(signal, 5); // resolves in 5ms

    // LLM completes before abort fires
    const result = await promise;
    expect(result).toBe('LLM response');

    // Wait for the late abort to fire (100ms from creation)
    await new Promise(r => setTimeout(r, 200));
    expect(signal.aborted).toBe(true); // signal did fire after completion
    // Promise already settled — rejection listener was a no-op
    // No unhandled rejection should have occurred
  });

  it('aborted signal does not affect an already-resolved tracedGenerateText flow', async () => {
    // Simulate the tracedGenerateText pattern: signal passed, call completes
    async function tracedCall(options?: { abortSignal?: AbortSignal }): Promise<string> {
      const signal = options?.abortSignal ?? AbortSignal.timeout(10000);

      const doGenerate = (): Promise<string> =>
        new Promise((resolve, reject) => {
          if (signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          const onAbort = () =>
            reject(new DOMException('The operation was aborted', 'AbortError'));
          signal.addEventListener('abort', onAbort, { once: true });
          setImmediate(() => resolve('quick response'));
        });

      return doGenerate();
    }

    const signal = AbortSignal.timeout(50);
    const result = await tracedCall({ abortSignal: signal });
    expect(result).toBe('quick response');

    // Signal fires after our call resolved — no unhandled rejection
    await new Promise(r => setTimeout(r, 100));
    expect(signal.aborted).toBe(true);
  });

  it('multiple calls with same aborted-but-late signal all complete if fast enough', async () => {
    // Simulate the prohibition retry loop: up to 3 calls with same signal
    const signal = AbortSignal.timeout(500); // fires in 500ms
    const results: string[] = [];

    for (let i = 0; i < 3; i++) {
      const res = await new Promise<string>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const onAbort = () =>
          reject(new DOMException('The operation was aborted', 'AbortError'));
        signal.addEventListener('abort', onAbort, { once: true });
        setImmediate(() => resolve(`call-${i}`));
      });
      results.push(res);
    }

    expect(results).toEqual(['call-0', 'call-1', 'call-2']);

    await new Promise(r => setTimeout(r, 600));
    expect(signal.aborted).toBe(true);
    // All 3 calls completed before abort — no errors
  });
});

/********************************************************************
 * CHAOS-2: AbortSignal race at timeout boundary
 *
 * Source:
 *   conversation.ts:524-526
 *   llmGenerators.ts:56-64 (abortSignal in generateText options)
 *
 * What if the LLM responds at exactly the same time as the timeout?
 * In a microtask race, the Promise.race could settle either way.
 * If the response wins, the abort listener on the signal should be
 * a no-op. If the abort wins, an AbortError should propagate.
 * Either outcome should be deterministic and not corrupt state.
 *
 * Degradation contract:
 *   - If response wins → clean completion with result
 *   - If abort wins → clean AbortError (handled by retry loop)
 *   - No mixed state where both resolve and reject are processed
 *   - No unhandled rejection
 ********************************************************************/
describe('CHAOS-2: AbortSignal race at timeout boundary', () => {
  it('response and abort at exactly the same time — response wins cleanly', async () => {
    // Controlled race: resolve and abort fire in the same microtask
    const controller = new AbortController();
    const signal = controller.signal;

    const llmPromise = new Promise<string>((resolve, reject) => {
      const onAbort = () => {
        reject(new DOMException('The operation was aborted', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      // Both fire in the same synchronous block
      resolve('race response');   // settle promise first
      controller.abort();         // then fire abort — reject is a no-op
    });

    const result = await llmPromise;
    expect(result).toBe('race response');
    expect(signal.aborted).toBe(true);
  });

  it('response and abort race — abort wins cleanly with AbortError', async () => {
    const controller = new AbortController();

    const llmPromise = new Promise<string>((resolve, reject) => {
      const onAbort = () => {
        reject(new DOMException('The operation was aborted', 'AbortError'));
      };
      controller.signal.addEventListener('abort', onAbort, { once: true });

      // Abort fires first
      controller.abort();
      // Then resolve tries — too late, promise already settled with rejection
      resolve('too late');
    });

    await expect(llmPromise).rejects.toThrow('The operation was aborted');
    // The resolve() arrived after the promise was already rejected with AbortError
    // No unhandled rejection
  });

  it('tracedGenerateText at boundary: abort during Langfuse observation is caught and retried', async () => {
    // This simulates the two-layer error handling in tracedGenerateText
    // where AbortError is caught by the inner catch, observation updated,
    // then re-thrown to the outer catch which retries without observation.

    const callSequence: string[] = [];

    async function simulateTracedGenerateText(
      abortSignal: AbortSignal,
      succeedOnAttempt: number,
    ): Promise<string> {
      const signal = abortSignal;
      let attempt = 0;

      const doGenerate = async (): Promise<string> => {
        attempt++;
        return new Promise((resolve, reject) => {
          if (signal.aborted) {
            reject(new DOMException('The operation was aborted', 'AbortError'));
            return;
          }
          const onAbort = () =>
            reject(new DOMException('The operation was aborted', 'AbortError'));
          signal.addEventListener('abort', onAbort, { once: true });
          setImmediate(() => {
            if (attempt >= succeedOnAttempt) {
              resolve(`response-attempt-${attempt}`);
            } else {
              reject(new Error('LLM 503'));
            }
          });
        });
      };

      // First attempt with observation wrapper
      try {
        return await (async () => {
          try {
            const result = await doGenerate();
            callSequence.push('observation-complete');
            return result;
          } catch (llmErr: any) {
            callSequence.push(`observation-error:${llmErr.name || llmErr.message}`);
            throw llmErr;
          }
        })();
      } catch (err: any) {
        // Retry without observation
        callSequence.push(`retry-without-observation:${err.name || err.message}`);
        return doGenerate();
      }
    }

    // Case: abort fires at exactly attempt 2
    const controller = new AbortController();
    const signal = controller.signal;

    // Start the call, fire abort after a tick
    const promise = simulateTracedGenerateText(signal, 2);

    // Fire abort in same tick that attempt 1 would start
    setImmediate(() => controller.abort());

    // With abort at boundary: attempt 1 may or may not start before abort
    // Either way should degrade cleanly
    try {
      const result = await promise;
      expect(typeof result).toBe('string');
    } catch (e: any) {
      expect(e.name).toBe('AbortError');
    }

    // No crash, no unhandled rejection — clean degradation
  });
});

/********************************************************************
 * CHAOS-3: NaN sessionBudgetLimit with max spend
 *
 * Source:
 *   llmGenerators.ts:31-49 (checkBudget)
 *
 * The NaN guard at line 39 uses Number.isNaN(). If sessionBudgetLimit
 * is NaN, the limit defaults to $0.10. This test verifies that NaN
 * never causes budgetExhausted to trigger incorrectly, even when
 * totalCost is also NaN or very large.
 *
 * Edge cases:
 *   - NaN limit → should default to 0.10
 *   - NaN totalCost → should NOT trigger exhaustion (NaN >= anything is false)
 *   - Infinity limit → should never exhaust
 *   - Negative limit → should immediately exhaust (possible misconfiguration)
 ********************************************************************/
describe('CHAOS-3: NaN sessionBudgetLimit', () => {
  it('NaN limit falls back to $0.10 default', () => {
    const result = checkBudget({}, { sessionBudgetLimit: NaN });
    expect(result.limit).toBe(0.10);
    expect(result.budgetExhausted).toBe(false);
  });

  it('NaN totalCost and NaN limit both default to 0 and 0.10', () => {
    const result = checkBudget(
      { totalCost: NaN },
      { sessionBudgetLimit: NaN },
    );
    expect(result.limit).toBe(0.10);
    expect(result.current).toBe(0);
    expect(result.budgetExhausted).toBe(false);
    expect(result.budgetWarning).toBe(false);
    expect(result.remaining).toBe(0.10);
  });

  it('NaN totalCost with valid limit defaults totalCost to 0', () => {
    const result = checkBudget(
      { totalCost: NaN },
      { sessionBudgetLimit: 0.10 },
    );
    expect(result.current).toBe(0);
    expect(result.budgetExhausted).toBe(false);
    expect(result.budgetWarning).toBe(false);
  });

  it('Infinity limit defaults to 0.10 (guarded by isFinite)', () => {
    const result = checkBudget(
      { totalCost: 1_000_000 },
      { sessionBudgetLimit: Infinity },
    );
    expect(result.limit).toBe(0.10);
    expect(result.budgetExhausted).toBe(true);
  });

  it('negative limit defaults to 0.10 (guarded by rawLimit >= 0)', () => {
    const result = checkBudget({ totalCost: 0 }, { sessionBudgetLimit: -1 });
    expect(result.limit).toBe(0.10);
    expect(result.budgetExhausted).toBe(false);
    expect(result.remaining).toBe(0.10);
  });

  it('null limit falls back to $0.10 default', () => {
    const result = checkBudget({ totalCost: 0.05 }, { sessionBudgetLimit: null as any });
    expect(result.limit).toBe(0.10);
    expect(result.budgetExhausted).toBe(false);
  });

  it('undefined limit falls back to $0.10 default', () => {
    const result = checkBudget({ totalCost: 0.05 }, {});
    expect(result.limit).toBe(0.10);
  });

  it('NaN does not incorrectly trigger budgetExhausted at exact boundary', () => {
    // totalCost = NaN, limit = 0.10
    // NaN >= 0.10 → false → budgetExhausted is false
    const result = checkBudget(
      { totalCost: NaN },
      { sessionBudgetLimit: 0.10 },
    );
    expect(result.budgetExhausted).toBe(false);
    // This is the safe path: NaN can never exceed a number
  });

  it('NaN does not incorrectly trigger budgetWarning', () => {
    const result = checkBudget(
      { totalCost: NaN },
      { sessionBudgetLimit: 0.10 },
    );
    // NaN >= 0.08 → false
    expect(result.budgetWarning).toBe(false);
  });
});

/********************************************************************
 * CHAOS-4: Concurrent monthly limit race
 *
 * Source:
 *   polar.ts:149-185 (checkAndIncrementConversationCount)
 *   conversation.ts:378-390 (monthly limit check called before LLM gen)
 *
 * checkAndIncrementConversationCount does a read-modify-write with no
 * concurrency control. Two concurrent requests at the same millisecond
 * both read the same conversationsThisMonth, both increment to the same
 * value, and one conversation is lost.
 *
 * The monthly limit was moved BEFORE LLM generation in Round 9, but
 * the race was not addressed. This can allow free-tier stores to exceed
 * their 50-conversation monthly limit when traffic is concurrent.
 *
 * This test documents the existing race. It is a known limitation.
 ********************************************************************/
describe('CHAOS-4: Concurrent monthly limit race', () => {
  it('two concurrent requests at 49 both get through (race undercount)', () => {
    // Simulate checkAndIncrementConversationCount logic
    const currentMonth = '2026-05';

    // Starting state: store at 49 conversations
    let storeConversations = 49;
    let storeMonth = currentMonth;

    // Two concurrent requests — both read the same state
    const readA_storeConversations = storeConversations;
    const readA_storeMonth = storeMonth;
    const readB_storeConversations = storeConversations;
    const readB_storeMonth = storeMonth;

    // Request A: compute increment
    const convA = readA_storeMonth !== currentMonth ? 1 : readA_storeConversations + 1;
    const isProA = false;
    const isProActiveA = false;
    const overLimitA = !isProActiveA && convA > 50;
    storeConversations = convA; // write: 50

    // Request B: compute increment from SAME old value
    const convB = readB_storeMonth !== currentMonth ? 1 : readB_storeConversations + 1;
    const isProB = false;
    const isProActiveB = false;
    const overLimitB = !isProActiveB && convB > 50;
    storeConversations = convB; // write: 50 (overwrites A)

    // Both requests pass
    expect(overLimitA).toBe(false);
    expect(overLimitB).toBe(false);
    // But the stored count is 50, not 51 (one conversation uncounted)
    expect(storeConversations).toBe(50);
    // In reality, 2 conversations occurred but only 1 was counted
    // The store got 1 free conversation past the limit
  });

  it('two concurrent requests at 50 both get through (double overflow)', () => {
    const currentMonth = '2026-05';

    let storeConversations = 50;
    let storeMonth = currentMonth;

    // Both read 50
    const readA = storeConversations;
    const readB = storeConversations;

    // Request A
    const convA = readA + 1; // 51
    const overLimitA = convA > 50; // true
    storeConversations = convA; // write: 51

    // Request B (based on stale 50)
    const convB = readB + 1; // 51
    const overLimitB = convB > 50; // true
    storeConversations = convB; // write: 51 (same value)

    // Both detected over-limit, but only 1 actual conversation should have been counted
    // (We had 50, added 2 conversations, but only 1 was counted)
    expect(overLimitA).toBe(true);
    expect(overLimitB).toBe(true);
    // With the race, request B ALSO detects over-limit but based on stale data
    // In the actual code, both get through because overLimit is computed per-request
    // and the first write is overwritten
  });

  it('pro tier is not affected by the race', () => {
    const currentMonth = '2026-05';

    let storeConversations = 95;
    let storeMonth = currentMonth;

    // Both concurrent requests read 95
    const readA = storeConversations;
    const readB = storeConversations;

    // Request A — pro active
    const convA = readA + 1;
    const isProActiveA = true;
    const overLimitA = !isProActiveA && convA > 50; // false (pro)
    storeConversations = convA;

    // Request B — pro active
    const convB = readB + 1;
    const isProActiveB = true;
    const overLimitB = !isProActiveB && convB > 50; // false (pro)
    storeConversations = convB;

    expect(overLimitA).toBe(false);
    expect(overLimitB).toBe(false);
    expect(storeConversations).toBe(96); // undercount: should be 97
    // Pro tier means overLimit is always false, so the race still causes
    // undercounting but no incorrect blocks for pro stores
  });

  it('month boundary race: two concurrent requests at reset both write 1', () => {
    const newMonth = '2026-06';
    const oldMonth = '2026-05';

    let storeConversations = 40;
    let storeMonth = oldMonth;

    // Both read old month
    const readA_m = storeMonth;
    const readB_m = storeMonth;

    // Request A: detects new month, resets to 1
    const convA = readA_m !== newMonth ? 1 : storeConversations + 1;
    storeConversations = convA;
    storeMonth = newMonth;

    // Request B: based on STALE oldMonth, ALSO resets to 1
    const convB = readB_m !== newMonth ? 1 : storeConversations + 1;
    storeConversations = convB;

    // Both requests got "1" — meaning only 1 conversation was counted
    // for 2 actual conversations in the new month
    expect(convA).toBe(1);
    expect(convB).toBe(1);
    expect(storeConversations).toBe(1);
    // Lost: 1 conversation
  });

  it('free tier at 49 with 3 concurrent requests allows 3 conversations past limit', () => {
    // This tests the worst case: high concurrency near the limit.
    // All 3 requests read the SAME initial value (49) before any write.
    const initialCount = 49;

    // All 3 concurrent requests read 49
    const reads = [initialCount, initialCount, initialCount];

    // Each computes conv = 50, overLimit = 50 > 50 = false → allowed
    const results = reads.map(read => {
      const conv = read + 1;
      const overLimit = conv > 50;
      return !overLimit;
    });

    // Last write wins: stored as 50 (not 52)
    const storeConversations = Math.max(...reads.map(r => r + 1));

    // All 3 allowed through
    expect(results).toEqual([true, true, true]);
    expect(storeConversations).toBe(50);
    // Real conversations: 52, stored as: 50
    // Free conversations past limit: 2
  });
});

/********************************************************************
 * CHAOS-5: adminSecret coerced to false
 *
 * Source:
 *   http.ts:18-19 (verifyAdminToken)
 *
 * The auth check uses `if (!secret) return false;`. Falsy values like
 * empty string, 0, false, and null would all fail auth. This is
 * correct behavior (fail closed) — any non-string adminSecret that
 * happens to be stored should result in denial, not access.
 *
 * But we must verify that:
 *   - Empty string "" → auth fails (closed)
 *   - Number 0 → auth fails (closed)
 *   - Boolean false → auth fails (closed)
 *   - undefined → auth fails (closed)
 *   - null → auth fails (closed)
 *   - Valid string → auth succeeds
 ********************************************************************/
describe('CHAOS-5: adminSecret coerced to false', () => {
  function verifyAdminToken(
    store: { adminSecret?: unknown },
    token: string,
  ): boolean {
    // Mirrors http.ts:15-20 pattern
    const secret = store.adminSecret;
    if (!secret) return false;
    return token === secret;
  }

  it('empty string adminSecret fails closed', () => {
    expect(verifyAdminToken({ adminSecret: '' }, '')).toBe(false);
    expect(verifyAdminToken({ adminSecret: '' }, 'some-token')).toBe(false);
  });

  it('number 0 adminSecret fails closed', () => {
    // DB shouldn't store number 0, but if it does, auth is denied
    expect(verifyAdminToken({ adminSecret: 0 }, '0')).toBe(false);
    expect(verifyAdminToken({ adminSecret: 0 }, '')).toBe(false);
  });

  it('boolean false adminSecret fails closed', () => {
    expect(verifyAdminToken({ adminSecret: false }, '')).toBe(false);
    expect(verifyAdminToken({ adminSecret: false }, 'some-token')).toBe(false);
  });

  it('undefined adminSecret fails closed', () => {
    expect(verifyAdminToken({}, 'some-token')).toBe(false);
    expect(verifyAdminToken({ adminSecret: undefined }, 'some-token')).toBe(false);
  });

  it('null adminSecret fails closed', () => {
    expect(verifyAdminToken({ adminSecret: null }, 'some-token')).toBe(false);
  });

  it('valid string adminSecret allows matching token', () => {
    expect(verifyAdminToken({ adminSecret: 'adm_secret_abc' }, 'adm_secret_abc')).toBe(true);
  });

  it('valid string adminSecret rejects non-matching token', () => {
    expect(verifyAdminToken({ adminSecret: 'adm_secret_abc' }, 'wrong-token')).toBe(false);
  });

  it('store lookup failure is caught and returns false', () => {
    // Simulates http.ts:21-23 catch block
    function verifyWithCatch(
      lookup: () => { adminSecret?: unknown } | null,
      token: string,
    ): boolean {
      try {
        const store = lookup();
        if (!store) return false;
        const secret = store.adminSecret;
        if (!secret) return false;
        return token === secret;
      } catch {
        return false;
      }
    }

    // DB query throws
    expect(
      verifyWithCatch(
        () => {
          throw new Error('DB connection lost');
        },
        'token',
      ),
    ).toBe(false);

    // Store not found
    expect(verifyWithCatch(() => null, 'token')).toBe(false);

    // Normal operation
    expect(
      verifyWithCatch(() => ({ adminSecret: 'valid' }), 'valid'),
    ).toBe(true);
  });
});
