export const SPEC_TRANSITIONS: Record<string, string[]> = {
  idle: ['probing', 'active', 'paused', 'dismissed', 'resolved'],
  probing: ['active', 'paused', 'dismissed', 'resolved'],
  active: ['paused', 'dismissed', 'resolved'],
  paused: ['active', 'dismissed', 'resolved'],
  dismissed: ['active', 'resolved'],
  resolved: ['active'],
};
