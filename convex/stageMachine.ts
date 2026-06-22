export type DialogueAction = 'prob_preference' | 'prob_category' | 'suggestion' | 'objection_handle' | 'topic_transition';

export type QualificationStage = 'icebreaker' | 'preference_discovery' | 'constraint_id' | 'recommendation' | 'objection_handling' | 'commitment_building' | 'disqualified';

const VALID_ACTIONS = new Set<DialogueAction>(['prob_preference', 'prob_category', 'suggestion', 'objection_handle', 'topic_transition']);

export function parseAction(raw: string | undefined): DialogueAction | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase() as string;
  return VALID_ACTIONS.has(trimmed as DialogueAction) ? trimmed as DialogueAction : null;
}

const STAGE_ALLOWED_ACTIONS: Record<QualificationStage, DialogueAction[]> = {
  icebreaker: ['prob_preference'],
  preference_discovery: ['prob_preference', 'prob_category'],
  constraint_id: ['prob_preference', 'prob_category', 'suggestion', 'objection_handle'],
  recommendation: ['suggestion', 'objection_handle'],
  objection_handling: ['objection_handle', 'topic_transition'],
  commitment_building: [],
  disqualified: [],
};

export function getCurrentStage(session: { currentStage?: string }): QualificationStage {
  return (session.currentStage as QualificationStage) || 'preference_discovery';
}

export function getAllowedActionsForStage(stage: QualificationStage): DialogueAction[] {
  return STAGE_ALLOWED_ACTIONS[stage] || [];
}

export function advanceStage(
  currentStage: QualificationStage,
  intent: string | null,
  action: DialogueAction | null,
  leadScore?: { total: number },
): QualificationStage {
  if (currentStage === 'disqualified') return 'disqualified';

  if (currentStage === 'icebreaker') return 'preference_discovery';

  if (currentStage === 'preference_discovery') {
    if (intent === 'buying_signal' || action === 'suggestion') {
      return 'constraint_id';
    }
    return 'preference_discovery';
  }

  if (currentStage === 'constraint_id') {
    if (!leadScore || leadScore.total < 0.40) return 'constraint_id';
    if (intent === 'buying_signal' && action === 'suggestion') {
      return 'recommendation';
    }
    return 'constraint_id';
  }

  if (currentStage === 'recommendation') {
    if (action === 'objection_handle' || intent === 'disqualifier') {
      return 'objection_handling';
    }
    return 'commitment_building';
  }

  if (currentStage === 'objection_handling') {
    return 'commitment_building';
  }

  if (currentStage === 'commitment_building') return 'commitment_building';

  return 'preference_discovery';
}

export function checkStageRegressionLoop(
  stageHistory: string[],
  currentStage?: string,
  threshold = 4,
): { blocked: boolean; count: number } {
  if (!stageHistory || stageHistory.length < 2) return { blocked: false, count: 0 };
  const window = stageHistory.slice(-10);
  const same = window.filter(s => s === currentStage).length;
  return { blocked: same >= threshold, count: same };
}
