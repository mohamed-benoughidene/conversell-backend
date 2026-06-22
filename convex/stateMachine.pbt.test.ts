import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { validateTransition, isValidState } from './stateMachine';
import { SPEC_TRANSITIONS } from './stateMachine.spec';

const SESSION_STATES = Object.keys(SPEC_TRANSITIONS);
const stateGen = fc.constantFrom(...SESSION_STATES);
const ALL_STATES = ['idle', 'probing', 'active', 'paused', 'dismissed', 'resolved'];

describe('validateTransition - Property-Based (spec-derived)', () => {
  test.prop([stateGen, stateGen])(
    'must match spec-defined transitions',
    (from, to) => {
      const allowed = SPEC_TRANSITIONS[from] || [];
      const isValid = allowed.includes(to);
      if (isValid) {
        expect(() => validateTransition(from, to)).not.toThrow();
      } else {
        expect(() => validateTransition(from, to)).toThrow();
      }
    },
  );

  test.prop([stateGen])(
    'all spec targets are valid states',
    (from) => {
      const allowed = SPEC_TRANSITIONS[from] || [];
      for (const target of allowed) {
        expect(isValidState(target)).toBe(true);
      }
    },
  );

  test.prop([stateGen])(
    'no duplicate spec targets',
    (from) => {
      const allowed = SPEC_TRANSITIONS[from] || [];
      expect(new Set(allowed).size).toBe(allowed.length);
    },
  );

  test.prop([fc.string().filter(s => !ALL_STATES.includes(s as any))])(
    'unknown states always throw',
    (unknownState) => {
      for (const target of ALL_STATES) {
        expect(() => validateTransition(unknownState, target)).toThrow();
      }
    },
  );
});

describe('isValidState - Property-Based', () => {
  test.prop([stateGen])(
    'all known states return true',
    (state) => {
      expect(isValidState(state)).toBe(true);
    },
  );

  test.prop([fc.string().filter(s => !ALL_STATES.includes(s as any))])(
    'unknown states return false',
    (state) => {
      expect(isValidState(state)).toBe(false);
    },
  );
});
