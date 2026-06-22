import { describe, it, expect } from 'vitest';

describe('Dashboard Metrics', () => {
  describe('engagement rate calculation', () => {
    function computeEngagementRate(sessions: Array<{ messages?: Array<{ role: string }> }>): number {
      const totalSessions = sessions.length;
      if (totalSessions === 0) return 0;
      const engagedSessions = sessions.filter(s => {
        const msgs = s.messages || [];
        return msgs.some(m => m.role === 'visitor');
      }).length;
      return engagedSessions / totalSessions;
    }

    it('returns 0 for empty sessions', () => {
      expect(computeEngagementRate([])).toBe(0);
    });

    it('returns 1 when all sessions have visitor messages', () => {
      const sessions = [
        { messages: [{ role: 'visitor' }, { role: 'agent' }] },
        { messages: [{ role: 'visitor' }] },
      ];
      expect(computeEngagementRate(sessions)).toBe(1);
    });

    it('returns 0 when no sessions have visitor messages', () => {
      const sessions = [
        { messages: [{ role: 'agent' }] },
        { messages: [] },
        {},
      ];
      expect(computeEngagementRate(sessions)).toBe(0);
    });

    it('calculates partial engagement rate', () => {
      const sessions = [
        { messages: [{ role: 'visitor' }, { role: 'agent' }] },
        { messages: [{ role: 'agent' }] },
        { messages: [{ role: 'visitor' }] },
      ];
      expect(computeEngagementRate(sessions)).toBeCloseTo(2 / 3);
    });
  });

  describe('average turn length calculation', () => {
    function computeAvgTurnLength(sessions: Array<{ messages?: Array<{ role: string }> }>): number {
      const turnLengths = sessions.map(s => {
        const msgs = s.messages || [];
        return Math.floor(msgs.length / 2);
      });
      if (turnLengths.length === 0) return 0;
      return turnLengths.reduce((a: number, b: number) => a + b, 0) / turnLengths.length;
    }

    it('returns 0 for empty sessions', () => {
      expect(computeAvgTurnLength([])).toBe(0);
    });

    it('calculates average turn length', () => {
      const sessions = [
        { messages: [{ role: 'agent' }, { role: 'visitor' }] },
        { messages: [{ role: 'agent' }, { role: 'visitor' }, { role: 'agent' }, { role: 'visitor' }] },
      ];
      expect(computeAvgTurnLength(sessions)).toBe(1.5);
    });
  });

  describe('drop-off distribution', () => {
    function computeDropOffDistribution(turnLengths: number[]): Record<string, number> {
      const distribution: Record<string, number> = {};
      for (const len of turnLengths) {
        const key = String(len);
        distribution[key] = (distribution[key] || 0) + 1;
      }
      return distribution;
    }

    it('builds distribution map from turn lengths', () => {
      const lengths = [1, 1, 2, 3, 1];
      const dist = computeDropOffDistribution(lengths);
      expect(dist['1']).toBe(3);
      expect(dist['2']).toBe(1);
      expect(dist['3']).toBe(1);
    });

    it('handles empty input', () => {
      expect(computeDropOffDistribution([])).toEqual({});
    });
  });

  describe('checkout suggestion accept rate', () => {
    function computeAcceptRate(suggestions: Array<{ accepted: boolean }>): number {
      if (suggestions.length === 0) return 0;
      return suggestions.filter(s => s.accepted).length / suggestions.length;
    }

    it('returns 0 for empty suggestions', () => {
      expect(computeAcceptRate([])).toBe(0);
    });

    it('returns 1 when all accepted', () => {
      expect(computeAcceptRate([{ accepted: true }, { accepted: true }])).toBe(1);
    });

    it('returns 0 when none accepted', () => {
      expect(computeAcceptRate([{ accepted: false }, { accepted: false }])).toBe(0);
    });

    it('calculates partial rate', () => {
      expect(computeAcceptRate([{ accepted: true }, { accepted: false }])).toBe(0.5);
    });
  });

  describe('RAG health status', () => {
    function getRagHealthStatus(embeddingHealth: { successCount: number; failureCount: number } | null): 'green' | 'yellow' | 'red' {
      if (!embeddingHealth) return 'red';
      const total = embeddingHealth.successCount + embeddingHealth.failureCount;
      if (total === 0) return 'red';
      const rate = embeddingHealth.successCount / total;
      if (rate > 0.9) return 'green';
      if (rate > 0.5) return 'yellow';
      return 'red';
    }

    it('returns green when rate > 0.9', () => {
      expect(getRagHealthStatus({ successCount: 95, failureCount: 5 })).toBe('green');
    });

    it('returns yellow when rate between 0.5 and 0.9', () => {
      expect(getRagHealthStatus({ successCount: 70, failureCount: 30 })).toBe('yellow');
    });

    it('returns red when rate <= 0.5', () => {
      expect(getRagHealthStatus({ successCount: 40, failureCount: 60 })).toBe('red');
    });

    it('returns red when null', () => {
      expect(getRagHealthStatus(null)).toBe('red');
    });

    it('returns red when total is 0', () => {
      expect(getRagHealthStatus({ successCount: 0, failureCount: 0 })).toBe('red');
    });
  });

  describe('snapshot upsert logic', () => {
    function shouldUpsert(existing: any | null): 'patch' | 'insert' {
      if (existing) return 'patch';
      return 'insert';
    }

    it('patches existing snapshot', () => {
      expect(shouldUpsert({ _id: 'snap-1' })).toBe('patch');
    });

    it('inserts new snapshot when not found', () => {
      expect(shouldUpsert(null)).toBe('insert');
    });
  });
});
