import { describe, it, expect } from 'vitest';
import { calculateSignalScore, hasPriorEngagement, getEngagementDuration } from './signalScoring';

describe('Signal Scoring', () => {
  describe('calculateSignalScore', () => {
    it('returns null for probes already triggered', () => {
      const score = calculateSignalScore('dwell', {
        count: 1, firstFiredAt: 1000, lastFiredAt: 1000, probeTriggered: true,
      }, 2000, {});
      expect(score).toBeNull();
    });

    it('returns null for stale signals', () => {
      const score = calculateSignalScore('dwell', {
        count: 1, firstFiredAt: 1000, lastFiredAt: 1000, stale: true,
      }, 2000, {});
      expect(score).toBeNull();
    });

    it('returns null for exitIntent without prior engagement', () => {
      const score = calculateSignalScore('exitIntent', {
        count: 1, firstFiredAt: 1000, lastFiredAt: 1000,
      }, 2000, {});
      expect(score).toBeNull();
    });

    it('scores exitIntent with prior engagement', () => {
      const now = Date.now();
      const score = calculateSignalScore('exitIntent', {
        count: 1, firstFiredAt: 1000, lastFiredAt: 1000,
      }, now, { createdAt: now - 100000 });
      expect(score).toBeGreaterThan(0);
    });

    it('returns base weight for first occurrence', () => {
      const score = calculateSignalScore('searchNoClick', {
        count: 1, firstFiredAt: 1000, lastFiredAt: 1000,
      }, 1001, {});
      expect(score).toBeGreaterThanOrEqual(0.9);
    });

    it('adds recency bonus for recent signals', () => {
      const recent = calculateSignalScore('dwell', {
        count: 1, firstFiredAt: Date.now(), lastFiredAt: Date.now(),
      }, Date.now() + 1, {});
      const old = calculateSignalScore('dwell', {
        count: 1, firstFiredAt: Date.now() - 600000, lastFiredAt: Date.now() - 600000,
      }, Date.now(), {});
      expect(recent).toBeGreaterThan(old);
    });

    it('scores high-signal types appropriately', () => {
      const score = calculateSignalScore('addThenRemove', {
        count: 10, firstFiredAt: Date.now(), lastFiredAt: Date.now(),
      }, Date.now() + 1, {});
      expect(score).toBeGreaterThan(0.5);
    });

    it('uses default weight for unknown signal types', () => {
      const score = calculateSignalScore('unknown_type', {
        count: 1, firstFiredAt: 1000, lastFiredAt: 1000,
      }, 1001, {});
      expect(score).toBeGreaterThanOrEqual(0.3);
      expect(score).toBeLessThanOrEqual(0.7);
    });
  });

  describe('hasPriorEngagement', () => {
    it('returns true if session created more than 45s ago', () => {
      const now = Date.now();
      const session = { createdAt: now - 60000 };
      expect(hasPriorEngagement(session, now)).toBe(true);
    });

    it('returns true if scrollConfusion signal exists', () => {
      const now = Date.now();
      const session = { signals: { scrollConfusion: { count: 1 } } };
      expect(hasPriorEngagement(session, now)).toBe(true);
    });

    it('returns true if sectionDwell signal exists', () => {
      const now = Date.now();
      const session = { signals: { sectionDwell: { count: 2 } } };
      expect(hasPriorEngagement(session, now)).toBe(true);
    });

    it('returns true if 2+ messages exist', () => {
      const now = Date.now();
      const session = { messages: [{ role: 'visitor' }, { role: 'agent' }] };
      expect(hasPriorEngagement(session, now)).toBe(true);
    });

    it('returns false for empty session', () => {
      expect(hasPriorEngagement({}, Date.now())).toBe(false);
    });
  });

  describe('getEngagementDuration', () => {
    it('returns 0 when no createdAt', () => {
      expect(getEngagementDuration({}, Date.now())).toBe(0);
    });

    it('calculates duration from createdAt to now', () => {
      const now = Date.now();
      const session = { createdAt: now - 5000 };
      const duration = getEngagementDuration(session, now);
      expect(duration).toBeGreaterThanOrEqual(5000);
    });
  });
});
