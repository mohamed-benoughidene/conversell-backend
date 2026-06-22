import type { DialogueAction } from '../stageMachine';

export interface VisitorState {
  persona: 'active' | 'neutral' | 'passive';
  decisionStyle: 'rational' | 'dependent' | 'intuitive';
  isPriceSensitive: boolean;
  isComparing: boolean;
  isUncertainQuality: boolean;
  needsToThink: boolean;
  isDisqualified: boolean;
  occupation: string | null;
}

export interface ProductRef {
  id: string;
  name: string;
}

export interface ParsedTurn {
  thought: string | null;
  intent: 'buying_signal' | 'neutral_browse' | 'disqualifier' | null;
  occupation: string | null;
  action: DialogueAction | null;
  response: string;
  productRefs?: ProductRef[] | null;
}

export interface SessionMessage {
  role: 'visitor' | 'agent';
  content: string;
  thought?: string | null;
  intent?: string | null;
  language?: string | null;
  timestamp: number;
}
