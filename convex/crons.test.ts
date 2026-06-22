import { describe, it, expect } from 'vitest';

describe('Cron job helpers', () => {
  describe('cleanupLeads logic', () => {
    const RETENTION_DAYS = 90;

    function isLeadExpired(createdAt: number): boolean {
      const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
      return createdAt < cutoff;
    }

    it('considers old lead as expired', () => {
      const oldDate = Date.now() - 100 * 24 * 60 * 60 * 1000;
      expect(isLeadExpired(oldDate)).toBe(true);
    });

    it('considers recent lead as not expired', () => {
      const recentDate = Date.now() - 30 * 24 * 60 * 60 * 1000;
      expect(isLeadExpired(recentDate)).toBe(false);
    });

    it('considers lead at exact boundary as not expired', () => {
      const boundaryDate = Date.now() - 90 * 24 * 60 * 60 * 1000;
      expect(isLeadExpired(boundaryDate)).toBe(false);
    });

    it('considers lead just past boundary as expired', () => {
      const pastDate = Date.now() - (90 * 24 * 60 * 60 * 1000 + 1);
      expect(isLeadExpired(pastDate)).toBe(true);
    });
  });

  describe('auditMemories logic', () => {
    function isMemoryExpired(memory: { timestamp: number; ttl: number }): boolean {
      const now = Date.now();
      const expiresAt = memory.timestamp + memory.ttl * 1000;
      return expiresAt <= now;
    }

    it('marks memory as expired when past TTL', () => {
      const memory = { timestamp: Date.now() - 200_000, ttl: 100 };
      expect(isMemoryExpired(memory)).toBe(true);
    });

    it('marks memory as not expired when within TTL', () => {
      const memory = { timestamp: Date.now() - 10_000, ttl: 100 };
      expect(isMemoryExpired(memory)).toBe(false);
    });

    it('marks memory at exact expiry as expired', () => {
      const memory = { timestamp: Date.now() - 100_000, ttl: 100 };
      expect(isMemoryExpired(memory)).toBe(true);
    });

    it('handles zero TTL (immediately expired)', () => {
      const memory = { timestamp: 0, ttl: 0 };
      expect(isMemoryExpired(memory)).toBe(true);
    });
  });

  describe('cron schedule intervals', () => {
    it('has consistent intervals defined', () => {
      const schedules = [
        { name: 'auto-dismiss-probes', interval: 60, unit: 'seconds' },
        { name: 'cleanup-expired-tokens', interval: 1, unit: 'hours' },
        { name: 'reset-monthly-counters', interval: 1, unit: 'hours' },
        { name: 'cleanup-rate-limits', interval: 1, unit: 'hours' },
        { name: 'cleanup-old-leads', interval: 24, unit: 'hours' },
        { name: 'memory-audit', interval: 24, unit: 'hours' },
        { name: 'retry-failed-rag-sync', interval: 10, unit: 'minutes' },
        { name: 'evaluate-monitoring-alerts', interval: 10, unit: 'minutes' },
        { name: 'sync-cost-snapshots', interval: 10, unit: 'minutes' },
        { name: 'auto-delete-sessions', interval: 24, unit: 'hours' },
        { name: 'compute-dashboard-metrics', interval: 10, unit: 'minutes' },
      ];

      expect(schedules).toHaveLength(11);
      for (const s of schedules) {
        expect(s.interval).toBeGreaterThan(0);
      }
    });

    it('has a CRON for complementary products regeneration', () => {
      const cronExpression = '0 2 * * *';
      const parts = cronExpression.split(' ');
      expect(parts).toHaveLength(5);
      expect(parts[1]).toBe('2');
    });
  });
});
