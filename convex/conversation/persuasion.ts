import type { VisitorState } from './types';
export type { VisitorState };

export type TechniqueName = 'authority' | 'scarcity' | 'social_proof' | 'framing' |
  'argument_quality' | 'argument_quantity' | 'fluency' | 'emotional_appeal' |
  'reciprocity' | 'commitment_consistency' | 'foot_in_the_door';

export const TECHNIQUE_INSTRUCTIONS: Record<TechniqueName, string> = {
  authority: 'Use Authority Effect: reference expert endorsements, certifications, or trusted sources from the product catalog. Never fabricate credentials.',
  scarcity: 'Use Scarcity Effect: if stock_quantity <= 10, mention limited availability using real stock numbers from the catalog. If stock > 10 or unknown, use Framing Effect instead. NEVER fake urgency.',
  social_proof: 'Use Social Proof: cite real customer ratings, review counts, and testimonials from the product catalog. Never fabricate reviews or ratings.',
  framing: 'Use Framing Effect: present the product in a positive value light. Frame price as savings ("You save X compared to...") or quality as investment. Never promise discounts.',
  argument_quality: 'Use Argument Quality: provide specific, evidence-backed product specs and feature comparisons from the catalog. Be precise and data-driven.',
  argument_quantity: 'Use Argument Quantity: list multiple benefits and features quickly without deep analysis. Use bullet-point style reasoning.',
  fluency: 'Use Fluency Effect: keep language simple, clear, and easy to process. Short sentences. Repeat key benefits naturally.',
  emotional_appeal: 'Use Emotional Appeal: invoke positive feelings (excitement, relief, satisfaction). Focus on how the product makes them feel, not just what it does.',
  reciprocity: 'Use Reciprocity: offer helpful information or advice first, then transition to a suggestion. "Here\'s what I found for you..." before recommending.',
  commitment_consistency: 'Use Commitment/Consistency: reference something the visitor said earlier. "You mentioned you wanted X — this delivers exactly that." Never fabricate past statements.',
  foot_in_the_door: 'Use Foot-in-the-Door: start with a small, easy question or suggestion before the main recommendation. "Can I ask what feature matters most to you?"',
};

export function validateTechniques(
  techniques: TechniqueName[],
  productStock?: number | null,
  hasReviews?: boolean,
): TechniqueName[] {
  const validated = [...techniques];
  const scarcityIdx = validated.indexOf('scarcity');
  if (scarcityIdx >= 0) {
    if (productStock === undefined || productStock === null || typeof productStock !== 'number' || isNaN(productStock) || productStock > 10) {
      validated[scarcityIdx] = 'framing';
    }
  }

  const socialProofIdx = validated.indexOf('social_proof');
  if (socialProofIdx >= 0 && hasReviews === false) {
    if (!validated.includes('authority')) {
      validated[socialProofIdx] = 'authority';
    } else {
      validated.splice(socialProofIdx, 1);
    }
  }

  const emotionalIdx = validated.indexOf('emotional_appeal');
  if (emotionalIdx >= 0 && (hasReviews === undefined || hasReviews === null)) {
    if (!validated.includes('reciprocity')) {
      validated[emotionalIdx] = 'reciprocity';
    }
  }

  return [...new Set(validated)].slice(0, 3);
}

export function selectPersuasionTechniques(state: VisitorState): TechniqueName[] {
  const primary: TechniqueName[] = [];
  const secondary: TechniqueName[] = [];

  if (state.isDisqualified) return [];
  if (state.persona === 'passive') return [];

  if (state.needsToThink) {
    primary.push('commitment_consistency', 'scarcity', 'foot_in_the_door');
  }

  if (state.isPriceSensitive) {
    primary.push('scarcity', 'framing');
  }

  if (state.isComparing) {
    primary.push('social_proof', 'authority');
  }

  if (state.isUncertainQuality) {
    primary.push('social_proof', 'authority');
  }

  if (primary.length === 0) {
    if (state.decisionStyle === 'rational') {
      secondary.push('authority', 'argument_quality');
    } else if (state.decisionStyle === 'dependent') {
      secondary.push('social_proof', 'emotional_appeal');
    } else if (state.decisionStyle === 'intuitive') {
      secondary.push('framing', 'argument_quantity', 'fluency');
    }
  }

  const combined = [...primary, ...secondary];
  const unique = [...new Set(combined)];
  return unique.slice(0, 3);
}
