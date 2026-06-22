import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { validateTransition, isValidState, VALID_TRANSITIONS } from './stateMachine';

const SESSION_STATES = ['idle', 'probing', 'active', 'paused', 'dismissed', 'resolved'] as const;
const NON_TERMINAL = ['idle', 'probing', 'active', 'paused', 'dismissed'] as const;
const stateGen = fc.constantFrom(...SESSION_STATES);
const nonTerminalGen = fc.constantFrom(...NON_TERMINAL);

describe('validateTransition - Round 8 - Amendment-derived transitions', () => {
  test.prop([nonTerminalGen])(
    'invariance: CON-026 — all non-terminal states can transition to resolved',
    (from) => {
      expect(() => validateTransition(from, 'resolved')).not.toThrow();
    },
  );

  test.prop([stateGen])(
    'invariance: CON-003/004 — dismissed can transition to active (returning visitor)',
    (to) => {
      if (to === 'active') {
        expect(() => validateTransition('dismissed', to)).not.toThrow();
      }
    },
  );

  test.prop([stateGen])(
    'invariance: resolved can transition to active (post-purchase re-engagement)',
    (to) => {
      if (to === 'active') {
        expect(() => validateTransition('resolved', to)).not.toThrow();
      }
    },
  );

  test.prop([stateGen])(
    'invariance: CON-017 — idle can transition to active (first message)',
    (to) => {
      if (to === 'active') {
        expect(() => validateTransition('idle', to)).not.toThrow();
      }
    },
  );

  test.prop([stateGen])(
    'invariance: CON-022 — probing can transition to paused',
    (to) => {
      if (to === 'paused') {
        expect(() => validateTransition('probing', to)).not.toThrow();
      }
    },
  );

  test.prop([stateGen])(
    'invariance: CON-024 — idle can transition to paused',
    (to) => {
      if (to === 'paused') {
        expect(() => validateTransition('idle', to)).not.toThrow();
      }
    },
  );
});

describe('validateTransition - Round 8 - Negative invariants', () => {
  test.prop([nonTerminalGen])(
    'invariance: no state transitions to idle (acyclic — never return to idle)',
    (from) => {
      expect(() => validateTransition(from, 'idle')).toThrow();
    },
  );

  test.prop([stateGen])(
    'invariance: dismissed never transitions to probing (no reprobing after dismissal)',
    (to) => {
      if (to === 'probing') {
        expect(() => validateTransition('dismissed', to)).toThrow();
      }
    },
  );

  test.prop([stateGen])(
    'invariance: resolved never transitions to probing',
    (to) => {
      if (to === 'probing') {
        expect(() => validateTransition('resolved', to)).toThrow();
      }
    },
  );

  test.prop([stateGen])(
    'invariance: resolved never transitions to dismissed',
    (to) => {
      if (to === 'dismissed') {
        expect(() => validateTransition('resolved', to)).toThrow();
      }
    },
  );

  test.prop([stateGen])(
    'invariance: resolved never transitions to idle',
    (to) => {
      if (to === 'idle') {
        expect(() => validateTransition('resolved', to)).toThrow();
      }
    },
  );
});

describe('VALID_TRANSITIONS - Round 8 - Structural invariants', () => {
  test.prop([stateGen])(
    'invariance: every state has a transitions entry',
    (state) => {
      expect(VALID_TRANSITIONS[state]).toBeDefined();
      expect(Array.isArray(VALID_TRANSITIONS[state])).toBe(true);
    },
  );

  test.prop([stateGen])(
    'invariance: all transition targets are valid states',
    (state) => {
      for (const target of VALID_TRANSITIONS[state]) {
        expect(isValidState(target)).toBe(true);
      }
    },
  );

  test.prop([stateGen])(
    'invariance: no self-transitions (no state can stay in same state)',
    (state) => {
      expect(VALID_TRANSITIONS[state]).not.toContain(state);
    },
  );

  test.prop([stateGen])(
    'invariance: no duplicate targets in any transition list',
    (state) => {
      const targets = VALID_TRANSITIONS[state];
      expect(new Set(targets).size).toBe(targets.length);
    },
  );
});

describe('isValidState - Round 8', () => {
  test.prop([fc.oneof(fc.constantFrom(...SESSION_STATES), fc.string())])(
    'invariance: returns boolean for any string input',
    (input) => {
      expect(typeof isValidState(input)).toBe('boolean');
    },
  );

  test.prop([fc.constantFrom(null, undefined, '', '  ', 'unknown_state', 'resolved!', 'Active', 'IDLE')])(
    'invariance: empty, whitespace, unknown, and wrong-case inputs return false',
    (input) => {
      expect(isValidState(input as string)).toBe(false);
    },
  );
});
