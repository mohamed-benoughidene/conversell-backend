interface SessionCheckInput {
  sessionId?: string;
  storeId?: string;
  state?: string;
  createdAt?: number;
  lastSeen?: number;
  productViews?: string[];
  messages?: Array<{ role: string; content?: string; timestamp: number }>;
  orderId?: string;
  probeAlreadyFired?: boolean;
  activeResearch?: boolean;
  signals?: Record<string, { firstFiredAt: number; lastFiredAt: number; count: number; probeTriggered: boolean }>;
}

export function checkFirstVisit(session: SessionCheckInput): { blocked: boolean; reason: string } {
  if (!session.createdAt || !session.lastSeen) {
    return { blocked: true, reason: 'first_visit' };
  }
  return { blocked: false, reason: '' };
}

export function checkReturningCustomer(session: SessionCheckInput): { blocked: boolean; reason: string } {
  const hasOrder = !!session.orderId;
  const hasAgentMessages = (session.messages || []).some(
    (m: { role: string }) => m.role === 'agent'
  );
  if (hasOrder && !hasAgentMessages) {
    return { blocked: true, reason: 'returning_customer_self_sufficient' };
  }
  return { blocked: false, reason: '' };
}

export function checkShortVisit(
  session: SessionCheckInput,
  winningSignal?: { type: string; score: number },
): { blocked: boolean; reason: string } {
  if (winningSignal && winningSignal.score >= 0.9) {
    return { blocked: false, reason: '' };
  }
  if (session.createdAt === undefined || session.lastSeen === undefined) {
    return { blocked: true, reason: 'visit_too_short' };
  }
  const duration = session.lastSeen - session.createdAt;
  if (duration < 15000) {
    return { blocked: true, reason: 'visit_too_short' };
  }
  return { blocked: false, reason: '' };
}

export function checkPowerBrowsing(session: SessionCheckInput): { blocked: boolean; reason: string } {
  const views = session.productViews || [];
  if (views.length <= 1) {
    return { blocked: false, reason: '' };
  }
  const duration = (session.lastSeen ?? 0) - (session.createdAt ?? 0);
  if (duration <= 0) return { blocked: false, reason: '' };
  const ratePerSecond = views.length / (duration / 1000);
  if (ratePerSecond > 1 / 3) {
    return { blocked: true, reason: 'power_browsing' };
  }
  return { blocked: false, reason: '' };
}

export function checkPriorDismissal(session: SessionCheckInput): { blocked: boolean; reason: string } {
  if (session.state === 'dismissed') {
    return { blocked: true, reason: 'prior_dismissal' };
  }
  return { blocked: false, reason: '' };
}

export function checkActiveResearch(session: SessionCheckInput): { blocked: boolean; reason: string } {
  if (session.activeResearch === true) {
    return { blocked: true, reason: 'active_research' };
  }
  return { blocked: false, reason: '' };
}

export function checkPriorProbeRejection(session: SessionCheckInput): { blocked: boolean; reason: string } {
  if (session.probeAlreadyFired === true) {
    const messages = session.messages || [];
    const probeMessage = messages[messages.length - 1];
    if (probeMessage && probeMessage.role === 'agent') {
      const hasReply = messages.some(
        (m: { role: string; timestamp: number }) =>
          m.role === 'visitor' && m.timestamp > probeMessage.timestamp
      );
      if (!hasReply) {
        return { blocked: true, reason: 'prior_probe_rejection' };
      }
    }
  }
  return { blocked: false, reason: '' };
}

export function checkRapidCrossCategory(_session: SessionCheckInput): { blocked: boolean; reason: string } {
  return { blocked: false, reason: '' };
}

export function checkCartNoInteraction(
  session: SessionCheckInput,
  winningSignal?: { type: string; score: number },
): { blocked: boolean; reason: string } {
  if (winningSignal?.type !== 'cartToggle') {
    return { blocked: false, reason: '' };
  }
  const signals = session.signals ?? {};
  const hasCartHistory =
    (signals as any).addThenRemove?.count >= 1 ||
    (signals as any).cartDwell?.count >= 1 ||
    (signals as any).emptyCartBrowse?.count >= 1;
  if (hasCartHistory) {
    return { blocked: false, reason: '' };
  }
  return { blocked: true, reason: 'cart_no_interaction' };
}

type ExclusionRule = (session: SessionCheckInput, winningSignal?: { type: string; score: number }) => { blocked: boolean; reason: string };

const EXCLUSION_RULES: { name: string; fn: ExclusionRule }[] = [
  { name: 'prior_dismissal', fn: checkPriorDismissal },
  { name: 'active_research', fn: checkActiveResearch },
  { name: 'prior_probe_rejection', fn: checkPriorProbeRejection },
  { name: 'first_visit', fn: checkFirstVisit },
  { name: 'returning_customer', fn: checkReturningCustomer },
  { name: 'visit_too_short', fn: checkShortVisit },
  { name: 'power_browsing', fn: checkPowerBrowsing },
  { name: 'rapid_cross_category', fn: checkRapidCrossCategory },
  { name: 'cart_no_interaction', fn: checkCartNoInteraction },
];

export function runExclusions(
  session: SessionCheckInput,
  winningSignal?: { type: string; score: number },
): { blocked: boolean; reason: string } {
  for (const rule of EXCLUSION_RULES) {
    const result = rule.fn(session, winningSignal);
    if (result.blocked) {
      return result;
    }
  }
  return { blocked: false, reason: '' };
}
