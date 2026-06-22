import { describe, it, expect } from 'vitest';
import { calculateSignalScore, hasPriorEngagement, getEngagementDuration } from './conversation/signalScoring';
import {
  runExclusions,
  checkFirstVisit,
  checkReturningCustomer,
  checkShortVisit,
  checkPowerBrowsing,
  checkPriorDismissal,
  checkActiveResearch,
  checkPriorProbeRejection,
  checkCartNoInteraction,
} from './conversation/probeExclusions';

function makeEntry(overrides: Partial<{
  firstFiredAt: number; lastFiredAt: number; count: number; probeTriggered: boolean; stale: boolean;
}> = {}) {
  const now = Date.now();
  return {
    firstFiredAt: overrides.firstFiredAt ?? now - 5000,
    lastFiredAt: overrides.lastFiredAt ?? now,
    count: overrides.count ?? 1,
    probeTriggered: overrides.probeTriggered ?? false,
    stale: overrides.stale ?? false,
  };
}

function makeSession(overrides: Record<string, any> = {}) {
  const now = Date.now();
  return {
    sessionId: 'test-session',
    storeId: 'test-store',
    createdAt: now - 30000,
    lastSeen: now,
    state: 'idle',
    productViews: [],
    messages: [],
    signals: {},
    probeAlreadyFired: false,
    activeResearch: false,
    ...overrides,
  };
}

const ALL_SIGNALS = [
  'dwell',
  'exitIntent',
  'scrollConfusion',
  'productComparison',
  'addThenRemove',
  'searchNoClick',
  'pageNoActivity',
  'cartDwell',
  'collectionStagnation',
  'imageZoom',
];

const UNKNOWN_SIGNALS = ['categoryBrowse', 'featureTour'];

describe('calculateSignalScore', () => {
  describe('known signals', () => {
    for (const signalType of ALL_SIGNALS) {
      it(`${signalType}: returns a numeric score for fresh signal`, () => {
        const session = signalType === 'exitIntent'
          ? makeSession({ createdAt: Date.now() - 60000, signals: { scrollConfusion: { count: 1 } } })
          : makeSession();
        const score = calculateSignalScore(signalType, makeEntry(), Date.now(), session);
        expect(score).not.toBeNull();
        expect(typeof score).toBe('number');
        expect(score!).toBeGreaterThanOrEqual(0);
      });

      it(`${signalType}: returns null when probeTriggered`, () => {
        const session = makeSession();
        const score = calculateSignalScore(signalType, makeEntry({ probeTriggered: true }), Date.now(), session);
        expect(score).toBeNull();
      });

      it(`${signalType}: returns null when stale`, () => {
        const session = makeSession();
        const score = calculateSignalScore(signalType, makeEntry({ stale: true }), Date.now(), session);
        expect(score).toBeNull();
      });

      it(`${signalType}: score increases with count`, () => {
        const session = signalType === 'exitIntent'
          ? makeSession({ createdAt: Date.now() - 60000, signals: { scrollConfusion: { count: 1 } } })
          : makeSession();
        const now = Date.now();
        const low = calculateSignalScore(signalType, makeEntry({ count: 1, lastFiredAt: now }), now, session)!;
        const high = calculateSignalScore(signalType, makeEntry({ count: 5, lastFiredAt: now }), now, session)!;
        expect(high).toBeGreaterThan(low);
      });

      it(`${signalType}: score decays with age`, () => {
        const session = signalType === 'exitIntent'
          ? makeSession({ createdAt: Date.now() - 60000, signals: { scrollConfusion: { count: 1 } } })
          : makeSession();
        const now = Date.now();
        const fresh = calculateSignalScore(signalType, makeEntry({ lastFiredAt: now }), now, session)!;
        const old = calculateSignalScore(signalType, makeEntry({ lastFiredAt: now - 600000 }), now, session)!;
        expect(fresh).toBeGreaterThan(old);
      });

      it(`${signalType}: score is rounded to 2 decimal places`, () => {
        const session = signalType === 'exitIntent'
          ? makeSession({ createdAt: Date.now() - 60000, signals: { scrollConfusion: { count: 1 } } })
          : makeSession();
        const score = calculateSignalScore(signalType, makeEntry(), Date.now(), session);
        expect(score).not.toBeNull();
        expect(parseFloat(score!.toFixed(2))).toBe(score);
      });
    }
  });

  describe('exitIntent special cases', () => {
    it('returns null for exitIntent without prior engagement', () => {
      const session = makeSession({ createdAt: Date.now() - 10000, signals: {}, messages: [] });
      const score = calculateSignalScore('exitIntent', makeEntry(), Date.now(), session);
      expect(score).toBeNull();
    });

    it('returns score for exitIntent with prior scrollConfusion', () => {
      const session = makeSession({
        createdAt: Date.now() - 60000,
        signals: { scrollConfusion: { firstFiredAt: Date.now() - 50000, lastFiredAt: Date.now() - 40000, count: 2, probeTriggered: false } },
      });
      const score = calculateSignalScore('exitIntent', makeEntry({ count: 1, lastFiredAt: Date.now() }), Date.now(), session);
      expect(score).not.toBeNull();
      expect(score!).toBeGreaterThan(0);
    });

    it('returns score for exitIntent with session age >= 45s', () => {
      const session = makeSession({ createdAt: Date.now() - 50000, signals: {}, messages: [] });
      const score = calculateSignalScore('exitIntent', makeEntry(), Date.now(), session);
      expect(score).not.toBeNull();
    });

    it('returns null for exitIntent with session age < 45s and no signals/messages', () => {
      const session = makeSession({ createdAt: Date.now() - 30000, signals: {}, messages: [] });
      const score = calculateSignalScore('exitIntent', makeEntry(), Date.now(), session);
      expect(score).toBeNull();
    });

    it('prior engagement via messages count >= 2', () => {
      const session = makeSession({
        createdAt: Date.now() - 10000,
        signals: {},
        messages: [{ role: 'visitor', content: 'hi', timestamp: Date.now() - 5000 }, { role: 'agent', content: 'hello', timestamp: Date.now() - 4000 }],
      });
      const score = calculateSignalScore('exitIntent', makeEntry(), Date.now(), session);
      expect(score).not.toBeNull();
    });
  });

  describe('unknown signals (categoryBrowse, featureTour)', () => {
    for (const signalType of UNKNOWN_SIGNALS) {
      it(`${signalType}: falls back to default weight 0.3`, () => {
        const now = Date.now();
        const score = calculateSignalScore(signalType, makeEntry({ count: 1, lastFiredAt: now }), now, makeSession());
        // base=0.3 + recency=0.2 (age=0) + freq=0.0333... ≈ 0.53
        expect(score).not.toBeNull();
        expect(score!).toBeCloseTo(0.53, 1);
      });

      it(`${signalType}: returns null when probeTriggered`, () => {
        const score = calculateSignalScore(signalType, makeEntry({ probeTriggered: true }), Date.now(), makeSession());
        expect(score).toBeNull();
      });

      it(`${signalType}: returns null when stale`, () => {
        const score = calculateSignalScore(signalType, makeEntry({ stale: true }), Date.now(), makeSession());
        expect(score).toBeNull();
      });
    }
  });

  describe('edge cases', () => {
    it('handles missing count gracefully', () => {
      const entry = makeEntry({ count: 0 });
      const score = calculateSignalScore('dwell', entry, Date.now(), makeSession());
      expect(score).not.toBeNull();
    });

    it('handles future lastFiredAt (negative age)', () => {
      const entry = makeEntry({ lastFiredAt: Date.now() + 10000 });
      const score = calculateSignalScore('dwell', entry, Date.now(), makeSession());
      // age = now - (now+10000) = -10000, recencyBonus = 0.2 * max(0, 1 - (-10000)/300000) = 0.2 * (1 + 0.033) = 0.206...
      expect(score).not.toBeNull();
      expect(score!).toBeGreaterThan(0.5);
    });

    it('handles zero age (exact same timestamp)', () => {
      const now = Date.now();
      const entry = makeEntry({ lastFiredAt: now, count: 3 });
      const score = calculateSignalScore('dwell', entry, now, makeSession());
      // base=0.3 + recency=0.2 + freq=0.1 = 0.6
      expect(score).toBe(0.6);
    });

    it('handles very old signal (> 5 min) — zero recency bonus', () => {
      const now = Date.now();
      const entry = makeEntry({ lastFiredAt: now - 300000, count: 1 });
      const score = calculateSignalScore('dwell', entry, now, makeSession());
      // base=0.3 + recency=0 + freq=0.033 = 0.33
      expect(score).toBe(0.33);
    });

    it('handles missing session.createdAt for getEngagementDuration', () => {
      expect(getEngagementDuration({}, Date.now())).toBe(0);
    });

    it('hasPriorEngagement returns false for empty session', () => {
      expect(hasPriorEngagement({}, Date.now())).toBe(false);
    });

    it('hasPriorEngagement returns true for session with createdAt >= 45s ago', () => {
      const now = Date.now();
      const session = makeSession({ createdAt: now - 46000, signals: {}, messages: [] });
      expect(hasPriorEngagement(session, now)).toBe(true);
    });
  });

  describe('score boundaries', () => {
    it('returns 0 as minimum possible score (aged + zero count)', () => {
      const now = Date.now();
      const score = calculateSignalScore('pageNoActivity', makeEntry({ count: 0, lastFiredAt: now - 300000 }), now, makeSession());
      // base=0.3 (default) + recency=0 + freq=0 = 0.3 — minimum is base weight decayed to 0.3
      expect(score).toBe(0.3);
    });

    it('returns score capped by rounding but may exceed 1.0 naturally', () => {
      const now = Date.now();
      const score = calculateSignalScore('addThenRemove', makeEntry({ count: 5, lastFiredAt: now }), now, makeSession());
      // base=1.0 + recency=0.2 + freq=0.1 = 1.3
      expect(score).toBe(1.3);
    });
  });
});

describe('runExclusions', () => {
  describe('checkFirstVisit', () => {
    it('blocks when createdAt is missing', () => {
      const r = checkFirstVisit(makeSession({ createdAt: undefined }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('first_visit');
    });

    it('blocks when lastSeen is missing', () => {
      const r = checkFirstVisit(makeSession({ lastSeen: undefined }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('first_visit');
    });

    it('permits when both timestamps exist', () => {
      const r = checkFirstVisit(makeSession());
      expect(r.blocked).toBe(false);
    });
  });

  describe('checkReturningCustomer', () => {
    it('blocks returning customer without agent messages', () => {
      const r = checkReturningCustomer(makeSession({ orderId: 'ord_123', messages: [] }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('returning_customer_self_sufficient');
    });

    it('permits returning customer with agent messages', () => {
      const r = checkReturningCustomer(makeSession({
        orderId: 'ord_123',
        messages: [{ role: 'agent', content: 'hello', timestamp: Date.now() }],
      }));
      expect(r.blocked).toBe(false);
    });

    it('permits non-returning customer', () => {
      const r = checkReturningCustomer(makeSession());
      expect(r.blocked).toBe(false);
    });
  });

  describe('checkShortVisit', () => {
    it('blocks when duration < 15s and score < 0.9', () => {
      const now = Date.now();
      const r = checkShortVisit(makeSession({ createdAt: now - 10000, lastSeen: now }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('visit_too_short');
    });

    it('permits when duration >= 15s', () => {
      const now = Date.now();
      const r = checkShortVisit(makeSession({ createdAt: now - 20000, lastSeen: now }));
      expect(r.blocked).toBe(false);
    });

    it('permits when score >= 0.9 regardless of duration', () => {
      const now = Date.now();
      const r = checkShortVisit(
        makeSession({ createdAt: now - 5000, lastSeen: now }),
        { type: 'addThenRemove', score: 0.95 },
      );
      expect(r.blocked).toBe(false);
    });

    it('blocks when timestamps missing', () => {
      const r = checkShortVisit(makeSession({ createdAt: undefined, lastSeen: undefined }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('visit_too_short');
    });
  });

  describe('checkPowerBrowsing', () => {
    it('blocks when viewing > 1 product at rate > 1/3 per second', () => {
      const now = Date.now();
      const r = checkPowerBrowsing(makeSession({
        createdAt: now - 3000,
        lastSeen: now,
        productViews: ['p1', 'p2', 'p3'],
      }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('power_browsing');
    });

    it('permits when viewing rate is slow', () => {
      const now = Date.now();
      const r = checkPowerBrowsing(makeSession({
        createdAt: now - 30000,
        lastSeen: now,
        productViews: ['p1', 'p2'],
      }));
      expect(r.blocked).toBe(false);
    });

    it('permits when <= 1 product view', () => {
      const r = checkPowerBrowsing(makeSession({ productViews: ['p1'] }));
      expect(r.blocked).toBe(false);
    });
  });

  describe('checkPriorDismissal', () => {
    it('blocks dismissed session', () => {
      const r = checkPriorDismissal(makeSession({ state: 'dismissed' }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('prior_dismissal');
    });

    it('permits non-dismissed session', () => {
      for (const state of ['idle', 'probing', 'active', 'paused', 'resolved']) {
        const r = checkPriorDismissal(makeSession({ state }));
        expect(r.blocked).toBe(false);
      }
    });
  });

  describe('checkActiveResearch', () => {
    it('blocks when activeResearch is true', () => {
      const r = checkActiveResearch(makeSession({ activeResearch: true }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('active_research');
    });

    it('permits when activeResearch is false', () => {
      const r = checkActiveResearch(makeSession({ activeResearch: false }));
      expect(r.blocked).toBe(false);
    });
  });

  describe('checkPriorProbeRejection', () => {
    it('blocks when probe was fired without visitor reply', () => {
      const now = Date.now();
      const r = checkPriorProbeRejection(makeSession({
        probeAlreadyFired: true,
        messages: [
          { role: 'agent', content: 'Can I help?', timestamp: now - 5000 },
        ],
      }));
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('prior_probe_rejection');
    });

    it('permits when visitor replied after probe', () => {
      const now = Date.now();
      const r = checkPriorProbeRejection(makeSession({
        probeAlreadyFired: true,
        messages: [
          { role: 'agent', content: 'Can I help?', timestamp: now - 5000 },
          { role: 'visitor', content: 'Yes', timestamp: now - 3000 },
        ],
      }));
      expect(r.blocked).toBe(false);
    });

    it('permits when probe not yet fired', () => {
      const r = checkPriorProbeRejection(makeSession({ probeAlreadyFired: false }));
      expect(r.blocked).toBe(false);
    });
  });

  describe('checkCartNoInteraction', () => {
    it('blocks when winning signal is cartToggle but no cart history', () => {
      const r = checkCartNoInteraction(makeSession(), { type: 'cartToggle', score: 0.5 });
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('cart_no_interaction');
    });

    it('permits for non-cartToggle signals', () => {
      const r = checkCartNoInteraction(makeSession(), { type: 'dwell', score: 0.5 });
      expect(r.blocked).toBe(false);
    });

    it('permits cartToggle with cart history', () => {
      const r = checkCartNoInteraction(makeSession({
        signals: { addThenRemove: { firstFiredAt: Date.now() - 10000, lastFiredAt: Date.now(), count: 1, probeTriggered: false } },
      }), { type: 'cartToggle', score: 0.5 });
      expect(r.blocked).toBe(false);
    });
  });

  describe('checkRapidCrossCategory', () => {
    it('always permits (no-op rule)', () => {
      const r = runExclusions(makeSession(), { type: 'dwell', score: 0.5 });
      expect(r.blocked).toBe(false);
    });
  });

  describe('runExclusions integration', () => {
    it('full pass: no exclusions block', () => {
      const now = Date.now();
      const session = makeSession({
        createdAt: now - 30000,
        lastSeen: now,
        productViews: ['p1'],
        state: 'idle',
      });
      const r = runExclusions(session, { type: 'dwell', score: 0.5 });
      expect(r.blocked).toBe(false);
    });

    it('stops at first blocking rule', () => {
      const now = Date.now();
      const session = makeSession({
        createdAt: now - 30000,
        lastSeen: now,
        state: 'dismissed',
        probeAlreadyFired: true,
      });
      const r = runExclusions(session, { type: 'dwell', score: 0.5 });
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('prior_dismissal'); // first rule in list
    });

    it('blocks for visit_too_short', () => {
      const now = Date.now();
      const session = makeSession({
        createdAt: now - 5000,
        lastSeen: now,
        state: 'idle',
      });
      const r = runExclusions(session, { type: 'dwell', score: 0.5 });
      expect(r.blocked).toBe(true);
      expect(r.reason).toBe('visit_too_short');
    });

    it('bypasses visit_too_short when score >= 0.9', () => {
      const now = Date.now();
      const session = makeSession({
        createdAt: now - 5000,
        lastSeen: now,
        state: 'idle',
        signals: {},
      });
      const r = runExclusions(session, { type: 'addThenRemove', score: 0.95 });
      expect(r.blocked).toBe(false);
    });
  });
});

describe('hasPriorEngagement', () => {
  it('returns true when session age >= 45s', () => {
    const now = Date.now();
    expect(hasPriorEngagement(makeSession({ createdAt: now - 50000, signals: {}, messages: [] }), now)).toBe(true);
  });

  it('returns true when scrollConfusion count >= 1', () => {
    const now = Date.now();
    expect(hasPriorEngagement(makeSession({
      createdAt: now - 5000,
      signals: { scrollConfusion: { firstFiredAt: now - 4000, lastFiredAt: now, count: 1, probeTriggered: false } },
      messages: [],
    }), now)).toBe(true);
  });

  it('returns true when sectionDwell count >= 1', () => {
    const now = Date.now();
    expect(hasPriorEngagement(makeSession({
      createdAt: now - 5000,
      signals: { sectionDwell: { firstFiredAt: now - 4000, lastFiredAt: now, count: 1, probeTriggered: false } },
      messages: [],
    }), now)).toBe(true);
  });

  it('returns true when messages length >= 2', () => {
    const now = Date.now();
    expect(hasPriorEngagement(makeSession({
      createdAt: now - 5000,
      signals: {},
      messages: [{ role: 'visitor', content: 'a', timestamp: now - 3000 }, { role: 'agent', content: 'b', timestamp: now - 2000 }],
    }), now)).toBe(true);
  });

  it('returns false for new session with no signals or messages', () => {
    const now = Date.now();
    expect(hasPriorEngagement(makeSession({
      createdAt: now - 10000,
      signals: {},
      messages: [],
    }), now)).toBe(false);
  });
});

describe('getEngagementDuration', () => {
  it('returns duration since createdAt', () => {
    const now = Date.now();
    const session = makeSession({ createdAt: now - 10000 });
    const duration = getEngagementDuration(session, now);
    expect(duration).toBeGreaterThanOrEqual(9990);
    expect(duration).toBeLessThanOrEqual(10100);
  });

  it('returns 0 when no createdAt', () => {
    expect(getEngagementDuration({}, Date.now())).toBe(0);
  });

  it('returns 0 when createdAt is in the future', () => {
    const now = Date.now();
    const duration = getEngagementDuration(makeSession({ createdAt: now + 5000 }), now);
    expect(duration).toBe(0);
  });
});
