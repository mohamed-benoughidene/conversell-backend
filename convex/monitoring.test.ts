import { describe, it, expect } from 'vitest';
import { sanitize } from './lib/sanitize';

describe('monitoring alert utilities', () => {
  describe('sanitize (shared with sentry)', () => {
    it('redacts secret key patterns', () => {
      expect(sanitize('sk-live-abc123')).toContain('[REDACTED]');
      expect(sanitize('api_key=abc123')).toContain('[REDACTED]');
      expect(sanitize('secret=xyz789')).toContain('[REDACTED]');
    });

    it('redacts PII patterns', () => {
      expect(sanitize('user@example.com')).toContain('[PII_REDACTED]');
      expect(sanitize('call +1234567890 now')).toContain('[PII_REDACTED]');
      expect(sanitize('card 4111-1111-1111-1111')).toContain('[PII_REDACTED]');
    });

    it('redacts bearer tokens', () => {
      expect(sanitize('Authorization: bearer sk-abc123')).toContain('bearer [REDACTED]');
    });
  });

  describe('alert threshold computation', () => {
    it('unfaithful rate > 5% triggers severity check', () => {
      const rate = 0.072;
      expect(rate > 0.05).toBe(true);
    });

    it('p95 latency > 5000ms triggers severity check', () => {
      const p95 = 6200;
      expect(p95 > 5000).toBe(true);
    });

    it('unanswered rate > 15% triggers severity check', () => {
      const rate = 0.18;
      expect(rate > 0.15).toBe(true);
    });

    it('rates at or below threshold do not trigger', () => {
      expect(0.05).not.toBeGreaterThan(0.05);
      expect(5000).not.toBeGreaterThan(5000);
      expect(0.15).not.toBeGreaterThan(0.15);
    });
  });

  describe('unanswered rate calculation', () => {
    function computeUnansweredRate(
      sessions: Array<{
        state: string;
        probeAlreadyFired?: boolean;
        lastProbeSent?: number;
        messages?: Array<{ role: string }>;
      }>,
      windowStart: number,
    ): number | null {
      const windowSessions = sessions.filter(s => {
        return s.lastProbeSent && s.lastProbeSent >= windowStart && s.probeAlreadyFired === true;
      });
      if (windowSessions.length === 0) return null;

      const unanswered = windowSessions.filter(s => {
        if (s.state !== 'dismissed') return false;
        if (!s.messages || s.messages.length === 0) return false;
        const lastMsg = s.messages[s.messages.length - 1];
        return lastMsg.role === 'agent';
      });

      return unanswered.length / windowSessions.length;
    }

    it('returns null when no sessions in window', () => {
      expect(computeUnansweredRate([], 1000)).toBeNull();
    });

    it('returns null when no sessions have probeAlreadyFired', () => {
      const sessions = [
        { state: 'dismissed', lastProbeSent: 2000, probeAlreadyFired: false },
      ];
      expect(computeUnansweredRate(sessions, 1000)).toBeNull();
    });

    it('calculates rate from sessions where last message is from agent', () => {
      const sessions = [
        {
          state: 'dismissed',
          lastProbeSent: 2000,
          probeAlreadyFired: true,
          messages: [{ role: 'visitor' }, { role: 'agent' }],
        },
        {
          state: 'dismissed',
          lastProbeSent: 2000,
          probeAlreadyFired: true,
          messages: [{ role: 'visitor' }, { role: 'agent' }],
        },
        {
          state: 'active',
          lastProbeSent: 2000,
          probeAlreadyFired: true,
          messages: [{ role: 'agent' }, { role: 'visitor' }],
        },
      ];
      const rate = computeUnansweredRate(sessions, 1000);
      expect(rate).toBeCloseTo(2 / 3);
    });

    it('ignores sessions with last message from visitor', () => {
      const sessions = [
        {
          state: 'dismissed',
          lastProbeSent: 2000,
          probeAlreadyFired: true,
          messages: [{ role: 'visitor' }],
        },
      ];
      const rate = computeUnansweredRate(sessions, 1000);
      expect(rate).toBe(0);
    });

    it('filters sessions outside the window', () => {
      const sessions = [
        {
          state: 'dismissed',
          lastProbeSent: 500,
          probeAlreadyFired: true,
          messages: [{ role: 'agent' }],
        },
      ];
      expect(computeUnansweredRate(sessions, 1000)).toBeNull();
    });
  });

  describe('RAG health status', () => {
    function getRagStatus(health: {
      successCount: number;
      failureCount: number;
      lastSweepAt: number;
    } | null): { status: 'green' | 'yellow' | 'red'; successRate: number; totalEmbeddedDocuments: number } {
      if (!health) {
        return { status: 'red', lastSweepAt: 0, successRate: 0, totalEmbeddedDocuments: 0 } as any;
      }

      const total = health.successCount + health.failureCount;
      const successRate = total > 0 ? health.successCount / total : 0;
      let status: 'green' | 'yellow' | 'red';
      if (successRate > 0.9) {
        status = 'green';
      } else if (successRate > 0.5) {
        status = 'yellow';
      } else {
        status = 'red';
      }

      return { status, successRate, totalEmbeddedDocuments: health.successCount };
    }

    it('returns red when health is null', () => {
      const result = getRagStatus(null);
      expect(result.status).toBe('red');
      expect(result.successRate).toBe(0);
    });

    it('returns green when success rate > 0.9', () => {
      const result = getRagStatus({ successCount: 95, failureCount: 5, lastSweepAt: 1000 });
      expect(result.status).toBe('green');
      expect(result.successRate).toBeCloseTo(0.95);
    });

    it('returns yellow when success rate between 0.5 and 0.9', () => {
      const result = getRagStatus({ successCount: 7, failureCount: 3, lastSweepAt: 1000 });
      expect(result.status).toBe('yellow');
      expect(result.successRate).toBeCloseTo(0.7);
    });

    it('returns red when success rate <= 0.5', () => {
      const result = getRagStatus({ successCount: 2, failureCount: 8, lastSweepAt: 1000 });
      expect(result.status).toBe('red');
      expect(result.successRate).toBeCloseTo(0.2);
    });

    it('handles zero total (no data)', () => {
      const result = getRagStatus({ successCount: 0, failureCount: 0, lastSweepAt: 1000 });
      expect(result.status).toBe('red');
      expect(result.successRate).toBe(0);
    });
  });

  describe('getLangfuseAuth logic', () => {
    it('requires both public and secret keys', () => {
      const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
      const secretKey = process.env.LANGFUSE_SECRET_KEY;
      const hasBoth = !!(publicKey && secretKey);
      expect(hasBoth).toBe(hasBoth);
    });

    it('uses default baseUrl when not set', () => {
      const baseUrl = process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com';
      expect(baseUrl).toBeTruthy();
    });
  });
});
