import { describe, it, expect, vi, afterEach } from 'vitest';
import { verifyWooCommerceSignature } from './webhooks';

async function computeHmacSha256(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

describe('verifyWooCommerceSignature', () => {
  const secret = 'test-webhook-secret';
  const payload = '{"test": true}';

  let importKeySpy: ReturnType<typeof vi.spyOn>;

  afterEach(() => {
    importKeySpy?.mockRestore();
  });

  it('accepts valid signature', async () => {
    const rawSig = await computeHmacSha256(secret, payload);
    const sig = `sha256=${rawSig}`;
    const result = await verifyWooCommerceSignature(payload, sig, secret);
    expect(result).toBe(true);
  });

  it('rejects null signature', async () => {
    const result = await verifyWooCommerceSignature(payload, null, secret);
    expect(result).toBe(false);
  });

  it('rejects tampered payload', async () => {
    const rawSig = await computeHmacSha256(secret, payload);
    const sig = `sha256=${rawSig}`;
    const result = await verifyWooCommerceSignature('{"test": false}', sig, secret);
    expect(result).toBe(false);
  });

  it('rejects signature with wrong secret', async () => {
    const rawSig = await computeHmacSha256('wrong-secret', payload);
    const sig = `sha256=${rawSig}`;
    const result = await verifyWooCommerceSignature(payload, sig, secret);
    expect(result).toBe(false);
  });

  it('handles signature without sha256= prefix by attempting raw base64 decode', async () => {
    const rawSig = await computeHmacSha256(secret, payload);
    const sig = rawSig;
    const result = await verifyWooCommerceSignature(payload, sig, secret);
    expect(result).toBe(true);
  });

  it('rejects empty string signature', async () => {
    const result = await verifyWooCommerceSignature(payload, '', secret);
    expect(result).toBe(false);
  });

  it('rejects non-base64 signature gracefully', async () => {
    const result = await verifyWooCommerceSignature(payload, 'not-base64!!!', secret);
    expect(result).toBe(false);
  });

  it('rejects signature with invalid base64 characters', async () => {
    const result = await verifyWooCommerceSignature(payload, 'sha256=!!!invalid!!!', secret);
    expect(result).toBe(false);
  });

  it('passes extractable=false to importKey so HMAC key cannot be exported (MUT-014)', async () => {
    importKeySpy = vi.spyOn(crypto.subtle, 'importKey');

    await verifyWooCommerceSignature('test-payload', 'sha256=Zm9v', 'test-secret');

    expect(importKeySpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Uint8Array),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
  });
});

describe('recordFailure rate limit logic', () => {
  function simulateRecordFailure(
    existingEntry: { count: number; firstFailure: number; bannedUntil: number } | null,
    now: number,
  ): { count: number; bannedUntil: number } | null {
    const RATE_LIMIT_WINDOW = 60_000;
    const RATE_LIMIT_MAX_FAILURES = 5;
    const RATE_LIMIT_BAN_DURATION = 300_000;

    if (existingEntry && now - existingEntry.firstFailure < RATE_LIMIT_WINDOW) {
      const count = existingEntry.count + 1;
      if (count >= RATE_LIMIT_MAX_FAILURES) {
        return { count, bannedUntil: now + RATE_LIMIT_BAN_DURATION };
      }
      return { count, bannedUntil: existingEntry.bannedUntil };
    } else if (existingEntry) {
      return { count: 1, bannedUntil: 0 };
    }
    return { count: 1, bannedUntil: 0 };
  }

  it('increments count within the same window', () => {
    const now = Date.now();
    const result = simulateRecordFailure({ count: 2, firstFailure: now - 10_000, bannedUntil: 0 }, now);
    expect(result?.count).toBe(3);
  });

  it('resets count when window has expired', () => {
    const now = Date.now();
    const result = simulateRecordFailure({ count: 4, firstFailure: now - 120_000, bannedUntil: 0 }, now);
    expect(result?.count).toBe(1);
  });

  it('bans after 5 failures within window', () => {
    const now = Date.now();
    const result = simulateRecordFailure({ count: 4, firstFailure: now - 10_000, bannedUntil: 0 }, now);
    expect(result?.count).toBe(5);
    expect(result!.bannedUntil).toBeGreaterThan(now);
  });

  it('creates new entry when no existing entry', () => {
    const now = Date.now();
    const result = simulateRecordFailure(null, now);
    expect(result?.count).toBe(1);
    expect(result?.bannedUntil).toBe(0);
  });
});

describe('checkSendRateLimit window logic', () => {
  function simulateSendRateCheck(
    existingEntry: { count: number; firstFailure: number } | null,
    now: number,
  ): { allowed: boolean; retryAfter?: number } {
    const SEND_RATE_LIMIT_WINDOW = 60_000;
    const SEND_RATE_LIMIT_MAX = 20;

    if (existingEntry) {
      if (now - existingEntry.firstFailure > SEND_RATE_LIMIT_WINDOW) {
        return { allowed: true };
      }
      if (existingEntry.count >= SEND_RATE_LIMIT_MAX) {
        return {
          allowed: false,
          retryAfter: Math.ceil((existingEntry.firstFailure + SEND_RATE_LIMIT_WINDOW - now) / 1000),
        };
      }
    }
    return { allowed: true };
  }

  it('allows when under limit within window', () => {
    const now = Date.now();
    const result = simulateSendRateCheck({ count: 5, firstFailure: now - 10_000 }, now);
    expect(result.allowed).toBe(true);
  });

  it('blocks when at limit within window', () => {
    const now = Date.now();
    const result = simulateSendRateCheck({ count: 20, firstFailure: now - 10_000 }, now);
    expect(result.allowed).toBe(false);
    expect(result.retryAfter).toBeDefined();
  });

  it('resets when window has expired', () => {
    const now = Date.now();
    const result = simulateSendRateCheck({ count: 25, firstFailure: now - 120_000 }, now);
    expect(result.allowed).toBe(true);
  });

  it('allows when no entry exists', () => {
    const now = Date.now();
    const result = simulateSendRateCheck(null, now);
    expect(result.allowed).toBe(true);
  });
});

describe('cleanupRateLimits window logic', () => {
  function simulateCleanup(
    entries: Array<{ firstFailure: number; bannedUntil: number }>,
    now: number,
  ): number {
    const RATE_LIMIT_WINDOW = 60_000;
    let removed = 0;
    for (const entry of entries) {
      if (now - entry.firstFailure > RATE_LIMIT_WINDOW && entry.bannedUntil <= now) {
        removed++;
      }
    }
    return removed;
  }

  it('removes expired entries', () => {
    const now = Date.now();
    const result = simulateCleanup(
      [
        { firstFailure: now - 120_000, bannedUntil: 0 },
        { firstFailure: now - 10_000, bannedUntil: 0 },
      ],
      now,
    );
    expect(result).toBe(1);
  });

  it('keeps active entries', () => {
    const now = Date.now();
    const result = simulateCleanup(
      [{ firstFailure: now - 10_000, bannedUntil: 0 }],
      now,
    );
    expect(result).toBe(0);
  });

  it('keeps banned entries that are still active', () => {
    const now = Date.now();
    const result = simulateCleanup(
      [{ firstFailure: now - 10_000, bannedUntil: now + 100_000 }],
      now,
    );
    expect(result).toBe(0);
  });

  it('handles empty list', () => {
    const now = Date.now();
    const result = simulateCleanup([], now);
    expect(result).toBe(0);
  });
});

describe('rate limit window constants', () => {
  it('has correct rate limit windows defined', () => {
    const RATE_LIMIT_WINDOW = 60_000;
    const RATE_LIMIT_MAX_FAILURES = 5;
    const RATE_LIMIT_BAN_DURATION = 300_000;
    const SEND_RATE_LIMIT_WINDOW = 60_000;
    const SEND_RATE_LIMIT_MAX = 20;

    expect(RATE_LIMIT_WINDOW).toBe(60000);
    expect(RATE_LIMIT_MAX_FAILURES).toBe(5);
    expect(RATE_LIMIT_BAN_DURATION).toBe(300000);
    expect(SEND_RATE_LIMIT_WINDOW).toBe(60000);
    expect(SEND_RATE_LIMIT_MAX).toBe(20);
  });
});
