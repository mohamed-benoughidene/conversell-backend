const SIGNAL_WEIGHTS: Record<string, number> = {
  addThenRemove: 1.0,
  cartDwell: 0.95,
  searchNoClick: 0.9,
  productComparison: 0.85,
  exitIntent: 0.5,
  scrollConfusion: 0.7,
  reviewTabSwitch: 0.7,
  emptyCartBrowse: 0.65,
  imageZoom: 0.6,
  sectionDwell: 0.55,
  productRevisit: 0.5,
  pricingRevisit: 0.5,
  collectionStagnation: 0.4,
  cartToggle: 0.35,
  dwell: 0.3,
};

export function getEngagementDuration(session: any, now: number): number {
  if (!session.createdAt) return 0;
  return Math.max(0, now - session.createdAt);
}

export function hasPriorEngagement(session: any, now: number): boolean {
  const signals = session.signals ?? {};
  if (session.createdAt && now - session.createdAt >= 45000) return true;
  if (signals.scrollConfusion?.count >= 1) return true;
  if (signals.sectionDwell?.count >= 1) return true;
  if (session.messages && session.messages.length >= 2) return true;
  return false;
}

export function calculateSignalScore(
  type: string,
  entry: { firstFiredAt: number; lastFiredAt: number; count: number; probeTriggered?: boolean; stale?: boolean },
  now: number,
  session: any,
): number | null {
  if (entry.probeTriggered || entry.stale) return null;

  if (type === 'exitIntent' && !hasPriorEngagement(session, now)) return null;

  const baseWeight = SIGNAL_WEIGHTS[type] ?? 0.3;

  const age = Math.max(0, now - entry.lastFiredAt);
  const recencyBonus = 0.2 * Math.max(0, 1 - age / 300000);

  const frequencyBonus = 0.1 * Math.min(entry.count / 3, 1.0);

  const total = baseWeight + recencyBonus + frequencyBonus;
  return Math.round(total * 100) / 100;
}
