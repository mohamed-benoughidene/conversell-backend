import type { QualificationStage } from './stageMachine';

export interface LeadScore {
  total: number;
  needClarity: number;
  budgetFit: number;
  timelineUrgency: number;
  authorityLevel: number;
  engagementScore: number;
  classification: 'hot' | 'warm' | 'cold';
}

const NEED_CLARITY_WEIGHT = 0.30;
const BUDGET_FIT_WEIGHT = 0.25;
const TIMELINE_URGENCY_WEIGHT = 0.15;
const AUTHORITY_LEVEL_WEIGHT = 0.15;
const ENGAGEMENT_SCORE_WEIGHT = 0.15;

export const LEAD_SCORE_DEFAULTS: LeadScore = {
  total: 0.5, needClarity: 0.5, budgetFit: 0.5, timelineUrgency: 0.5,
  authorityLevel: 0.5, engagementScore: 0.5, classification: 'warm',
};

function getAllMessageText(messages: Array<{ role: string; content: string }>): string {
  return messages.filter(m => m.role === 'visitor').map(m => m.content).join(' ').toLowerCase();
}

export function calculateNeedClarity(messages: Array<{ role: string; content: string }>): number {
  const text = getAllMessageText(messages);
  const specificPatterns = /(specific\w*|feature|attribute|spec|exactly|precisely|particular|color|size|material|weight|dimension|capacity)/i;
  const generalPatterns = /(looking for|need|want|interested in|any|something|kind of|type of|sort of)/i;
  if (specificPatterns.test(text)) return 1.0;
  if (generalPatterns.test(text)) return 0.5;
  return 0.0;
}

export function calculateBudgetFit(messages: Array<{ role: string; content: string }>): number {
  const text = getAllMessageText(messages);
  const rangePatterns = /([\$€£¥]\d+\s*(-|to|–)\s*[\$€£¥]\d+|\bbudget\b|\bspend\b|\bcost\b|\bprice range\b|\bunder\s+[\$€£¥]\d+|\bbetween\s+[\$€£¥]\d+)/i;
  const hedgedPatterns = /(depends on price|how much|too expensive|over budget|cheaper|affordable|reasonable)/i;
  if (rangePatterns.test(text)) return 1.0;
  if (hedgedPatterns.test(text)) return 0.5;
  return 0.0;
}

export function calculateTimelineUrgency(messages: Array<{ role: string; content: string }>): number {
  const text = getAllMessageText(messages);
  const urgentPatterns = /\b(by\s+(tomorrow|this\s+week|friday|next|monday)|asap|urgent|need\s+it\s+by|running\s+out|quickly|immediately|tonight|today|deadline|before|in\s+a\s+hurry)/i;
  const impliedPatterns = /\b(soon|eventually|planning|considering|thinking\s+about|sometime|when|how\s+quick|how\s+fast|shipping|delivery)/i;
  if (urgentPatterns.test(text)) return 1.0;
  if (impliedPatterns.test(text)) return 0.5;
  return 0.0;
}

export function calculateAuthorityLevel(messages: Array<{ role: string; content: string }>): number {
  const text = getAllMessageText(messages);
  const firstPerson = /\b(I\s+(want|need|would|will|am|'m|have|like|buy|purchase|get|take)\b|my\s+(budget|office|team|company|store|decision)|we\s+(need|want|would|will))/i;
  const uncertain = /\b(I\s+(might|may|could|don't\s+know|guess|think|suppose|wonder)|let\s+me\s+(check|ask|see|talk)|not\s+sure|maybe|perhaps)/i;
  if (firstPerson.test(text)) return 1.0;
  if (uncertain.test(text)) return 0.5;
  return 0.0;
}

export function calculateEngagementScore(messages: Array<{ role: string; content: string }>): number {
  const visitorMessages = messages.filter(m => m.role === 'visitor');
  const turnCount = visitorMessages.length;
  const specificQuestions = visitorMessages.filter(m =>
    /\?/.test(m.content) && m.content.split(/\s+/).length > 3
  ).length;
  if (turnCount >= 4 && specificQuestions >= 2) return 1.0;
  if (turnCount >= 2) return 0.5;
  return 0.0;
}

export function calculateLeadScore(messages: Array<{ role: string; content: string }>): number {
  if (messages.length === 0) return LEAD_SCORE_DEFAULTS.total;
  const needClarity = calculateNeedClarity(messages);
  const budgetFit = calculateBudgetFit(messages);
  const timelineUrgency = calculateTimelineUrgency(messages);
  const authorityLevel = calculateAuthorityLevel(messages);
  const engagementScore = calculateEngagementScore(messages);
  const total = Math.round(
    (needClarity * NEED_CLARITY_WEIGHT +
      budgetFit * BUDGET_FIT_WEIGHT +
      timelineUrgency * TIMELINE_URGENCY_WEIGHT +
      authorityLevel * AUTHORITY_LEVEL_WEIGHT +
      engagementScore * ENGAGEMENT_SCORE_WEIGHT) * 100,
  ) / 100;
  return total;
}

export const PERSUASION_THRESHOLD = 0.70;

export function classifyLeadScore(score: number): 'hot' | 'warm' | 'cold' {
  if (score >= PERSUASION_THRESHOLD) return 'hot';
  if (score >= 0.40) return 'warm';
  return 'cold';
}

export interface PersuasionGateInput {
  leadScore: number;
  stage: QualificationStage;
  persuasionDisabled: boolean;
}

export function shouldPersuade(input: PersuasionGateInput): boolean {
  if (input.persuasionDisabled) return false;
  if (typeof input.leadScore !== 'number' || !isFinite(input.leadScore) || input.leadScore < 0 || input.leadScore > 1) return false;
  if (input.leadScore < PERSUASION_THRESHOLD) return false;
  const persuasionStages: QualificationStage[] = ['recommendation', 'objection_handling', 'commitment_building'];
  if (!persuasionStages.includes(input.stage)) return false;
  return true;
}
