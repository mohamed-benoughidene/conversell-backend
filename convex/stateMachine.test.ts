import { describe, it, expect } from 'vitest';
import { validateTransition, isValidState, VALID_TRANSITIONS, EXCLUSION_SIGNALS } from './stateMachine';

describe('validateTransition', () => {
  it('allows idle -> probing', () => {
    expect(() => validateTransition('idle', 'probing')).not.toThrow();
  });

  it('allows probing -> active', () => {
    expect(() => validateTransition('probing', 'active')).not.toThrow();
  });

  it('allows probing -> dismissed', () => {
    expect(() => validateTransition('probing', 'dismissed')).not.toThrow();
  });

  it('allows active -> paused', () => {
    expect(() => validateTransition('active', 'paused')).not.toThrow();
  });

  it('allows active -> dismissed', () => {
    expect(() => validateTransition('active', 'dismissed')).not.toThrow();
  });

  it('allows active -> resolved', () => {
    expect(() => validateTransition('active', 'resolved')).not.toThrow();
  });

  it('allows paused -> active', () => {
    expect(() => validateTransition('paused', 'active')).not.toThrow();
  });

  it('allows paused -> dismissed', () => {
    expect(() => validateTransition('paused', 'dismissed')).not.toThrow();
  });

  it('allows idle -> active', () => {
    expect(() => validateTransition('idle', 'active')).not.toThrow();
  });

  it('allows idle -> dismissed', () => {
    expect(() => validateTransition('idle', 'dismissed')).not.toThrow();
  });

  it('rejects dismissed -> probing', () => {
    expect(() => validateTransition('dismissed', 'probing')).toThrow();
  });

  it('allows dismissed -> active', () => {
    expect(() => validateTransition('dismissed', 'active')).not.toThrow();
  });

  it('allows resolved -> active', () => {
    expect(() => validateTransition('resolved', 'active')).not.toThrow();
  });

  it('rejects resolved -> probing', () => {
    expect(() => validateTransition('resolved', 'probing')).toThrow();
  });

  it('rejects unknown state transitions', () => {
    expect(() => validateTransition('unknown', 'idle')).toThrow();
  });
});

describe('isValidState', () => {
  it('returns true for valid states', () => {
    expect(isValidState('idle')).toBe(true);
    expect(isValidState('probing')).toBe(true);
    expect(isValidState('active')).toBe(true);
    expect(isValidState('paused')).toBe(true);
    expect(isValidState('dismissed')).toBe(true);
    expect(isValidState('resolved')).toBe(true);
  });

  it('returns false for invalid states', () => {
    expect(isValidState('unknown')).toBe(false);
    expect(isValidState('')).toBe(false);
    expect(isValidState('closed')).toBe(false);
  });
});

describe('VALID_TRANSITIONS structure', () => {
  it('has all expected state keys in order', () => {
    expect(Object.keys(VALID_TRANSITIONS)).toEqual(['idle', 'probing', 'active', 'paused', 'dismissed', 'resolved']);
  });

  it('idle transitions are complete', () => {
    expect(VALID_TRANSITIONS.idle).toEqual(['probing', 'active', 'paused', 'dismissed', 'resolved']);
  });

  it('probing transitions are complete', () => {
    expect(VALID_TRANSITIONS.probing).toEqual(['active', 'paused', 'dismissed', 'resolved']);
  });

  it('active transitions are complete', () => {
    expect(VALID_TRANSITIONS.active).toEqual(['paused', 'dismissed', 'resolved']);
  });

  it('paused transitions are complete', () => {
    expect(VALID_TRANSITIONS.paused).toEqual(['active', 'dismissed', 'resolved']);
  });

  it('dismissed allows only active and resolved', () => {
    expect(VALID_TRANSITIONS.dismissed).toEqual(['active', 'resolved']);
  });

  it('resolved allows active transition (post-purchase re-engagement per CON-003)', () => {
    expect(VALID_TRANSITIONS.resolved).toEqual(['active']);
  });
});

describe('EXCLUSION_SIGNALS content', () => {
  it('contains all expected signals', () => {
    expect(EXCLUSION_SIGNALS).toContain('first_visit');
    expect(EXCLUSION_SIGNALS).toContain('returning_no_help_needed');
    expect(EXCLUSION_SIGNALS).toContain('visit_under_15s');
    expect(EXCLUSION_SIGNALS).toContain('power_browsing');
    expect(EXCLUSION_SIGNALS).toContain('prior_dismissal');
    expect(EXCLUSION_SIGNALS).toContain('rapid_cross_category');
    expect(EXCLUSION_SIGNALS).toContain('prior_probe_rejection');
    expect(EXCLUSION_SIGNALS).toContain('active_research');
    expect(EXCLUSION_SIGNALS.filter(s => typeof s !== 'string')).toHaveLength(0);
  });

  it('has 8 signals', () => {
    expect(EXCLUSION_SIGNALS).toHaveLength(8);
  });
});

describe('SESSION_STATES validity', () => {
  it('all known states are valid', () => {
    const validStates = ['idle', 'probing', 'active', 'paused', 'dismissed', 'resolved'];
    for (const s of validStates) {
      expect(isValidState(s)).toBe(true);
    }
  });

  it('each VALID_TRANSITIONS key is a valid state', () => {
    for (const key of Object.keys(VALID_TRANSITIONS)) {
      expect(isValidState(key)).toBe(true);
    }
  });

  it('each VALID_TRANSITIONS value is a valid state', () => {
    for (const targets of Object.values(VALID_TRANSITIONS)) {
      for (const t of targets) {
        expect(isValidState(t)).toBe(true);
      }
    }
  });
});
