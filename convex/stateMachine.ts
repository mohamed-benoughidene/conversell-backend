export const VALID_TRANSITIONS: Record<string, string[]> = {
  idle: ['probing', 'active', 'paused', 'dismissed', 'resolved'],
  probing: ['active', 'paused', 'dismissed', 'resolved'],
  active: ['paused', 'dismissed', 'resolved'],
  paused: ['active', 'dismissed', 'resolved'],
  dismissed: ['active', 'resolved'],
  resolved: ['active'],
};

export const EXCLUSION_SIGNALS = [
  'first_visit',
  'returning_no_help_needed',
  'visit_under_15s',
  'power_browsing',
  'prior_dismissal',
  'rapid_cross_category',
  'prior_probe_rejection',
  'active_research',
];

export function validateTransition(current: string, next: string): void {
  const allowed = VALID_TRANSITIONS[current];
  if (!allowed || !allowed.includes(next)) {
    throw new Error(`Invalid state transition: ${current} → ${next}`);
  }
}

const SESSION_STATES = ['idle', 'probing', 'active', 'paused', 'dismissed', 'resolved'] as const;
export type SessionState = typeof SESSION_STATES[number];

export function isValidState(state: string): state is SessionState {
  return SESSION_STATES.includes(state as SessionState);
}
