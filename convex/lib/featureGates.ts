export type TierId = 'free' | 'starter' | 'growth' | 'pro';

export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'cancelled';

export type TechniqueName =
  | 'authority' | 'scarcity' | 'social_proof' | 'framing'
  | 'argument_quality' | 'argument_quantity' | 'fluency'
  | 'emotional_appeal' | 'reciprocity' | 'commitment_consistency'
  | 'foot_in_the_door';

export type SignalType = string;

export interface FeatureSet {
  conversationLimit: number;
  activeSignals: SignalType[];
  persuasionTechniques: TechniqueName[];
  whiteLabel: boolean;
}

const ALL_SIGNALS: SignalType[] = [
  'dwell', 'exitIntent', 'scrollConfusion', 'productComparison',
  'addThenRemove', 'pricingRevisit', 'reviewTabSwitch',
  'emptyCartBrowse', 'cartDwell', 'searchNoClick', 'imageZoom',
  'collectionStagnation', 'pageNoActivity', 'cartToggle',
  'sectionDwell', 'productRevisit', 'contentDwell',
  'scrollSmoothness', 'mouseIdleBurst', 'rageClick',
  'deviceFingerprint',
];

const ALL_TECHNIQUES: TechniqueName[] = [
  'authority', 'scarcity', 'social_proof', 'framing',
  'argument_quality', 'argument_quantity', 'fluency',
  'emotional_appeal', 'reciprocity', 'commitment_consistency',
  'foot_in_the_door',
];

export const FEATURE_GATES: Record<TierId, FeatureSet> = {
  free: {
    conversationLimit: 50,
    activeSignals: [
      'dwell',
      'exitIntent',
      'scrollConfusion',
    ],
    persuasionTechniques: [],
    whiteLabel: false,
  },
  starter: {
    conversationLimit: 500,
    activeSignals: ALL_SIGNALS,
    persuasionTechniques: ['framing', 'fluency', 'reciprocity'],
    whiteLabel: false,
  },
  growth: {
    conversationLimit: 2000,
    activeSignals: ALL_SIGNALS,
    persuasionTechniques: ALL_TECHNIQUES,
    whiteLabel: true,
  },
  pro: {
    conversationLimit: Infinity,
    activeSignals: ALL_SIGNALS,
    persuasionTechniques: ALL_TECHNIQUES,
    whiteLabel: true,
  },
};

export function resolveFeatures(
  tier: TierId,
  status: SubscriptionStatus,
  periodEnd?: number,
  trialEnd?: number,
): FeatureSet {
  if (status === 'trialing' && trialEnd && trialEnd > Date.now()) {
    return FEATURE_GATES['starter'];
  }
  if (status === 'cancelled' && periodEnd && periodEnd > Date.now()) {
    return FEATURE_GATES[tier];
  }
  return FEATURE_GATES[tier];
}


