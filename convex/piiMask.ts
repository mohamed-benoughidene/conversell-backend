import { v } from 'convex/values';
import { action } from './_generated/server';
import { normalize } from './normalize';

export const maskPII = action({
  args: { text: v.string() },
  handler: async (_ctx, args): Promise<{
    maskedText: string;
    piiMap: Record<string, string>;
    detected: boolean;
    error: string | null;
  }> => {
    const presidioUrl = process.env.PRESIDIO_URL;

    if (presidioUrl) {
      try {
        const response = await fetch(presidioUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: args.text }),
        });
        if (response.ok) {
          const result: { maskedText: string; piiMap: Record<string, string>; detected: boolean } = await response.json();
          return { ...result, error: null };
        }
      } catch {
        console.warn('Presidio unavailable, falling back to regex PII detection');
      }
    }

    return applyRegexFallback(args.text, !!presidioUrl);
  },
});

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const CREDIT_CARD_PATTERN = /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g;
const PHONE_PATTERN = /\b(?:\+?1[-.\s]?)?(?:\(?[0-9]{3}\)?[-.\s]?)?[0-9]{3}[-.\s]?[0-9]{4}\b/g;
const ADDRESS_PATTERN = /\b\d{1,5}\s+[A-Za-z0-9\s,]+(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|way|court|ct|circle|cir)\b/gi;

function applyRegexFallback(text: string, hadPresidio: boolean): {
  maskedText: string;
  piiMap: Record<string, string>;
  detected: boolean;
  error: string | null;
} {
  const normalized = normalize(text);
  const allMatches: Array<{ start: number; end: number; placeholder: string; original: string }> = [];
  const piiMap: Record<string, string> = {};

  let emailIdx = 0;
  for (const m of normalized.matchAll(EMAIL_PATTERN)) {
    const placeholder = `[REDACTED_EMAIL_${emailIdx++}]`;
    piiMap[placeholder] = m[0];
    allMatches.push({ start: m.index!, end: m.index! + m[0].length, placeholder, original: m[0] });
  }

  let ccIdx = 0;
  for (const m of normalized.matchAll(CREDIT_CARD_PATTERN)) {
    const placeholder = `[REDACTED_CREDIT_CARD_${ccIdx++}]`;
    piiMap[placeholder] = m[0];
    allMatches.push({ start: m.index!, end: m.index! + m[0].length, placeholder, original: m[0] });
  }

  let phoneIdx = 0;
  for (const m of normalized.matchAll(PHONE_PATTERN)) {
    const placeholder = `[REDACTED_PHONE_${phoneIdx++}]`;
    piiMap[placeholder] = m[0];
    allMatches.push({ start: m.index!, end: m.index! + m[0].length, placeholder, original: m[0] });
  }

  let addrIdx = 0;
  for (const m of normalized.matchAll(ADDRESS_PATTERN)) {
    const placeholder = `[REDACTED_ADDRESS_${addrIdx++}]`;
    piiMap[placeholder] = m[0];
    allMatches.push({ start: m.index!, end: m.index! + m[0].length, placeholder, original: m[0] });
  }

  allMatches.sort((a, b) => a.start - b.start);

  const nonOverlapping: typeof allMatches = [];
  for (const match of allMatches) {
    if (nonOverlapping.length === 0 || match.start >= nonOverlapping[nonOverlapping.length - 1].end) {
      nonOverlapping.push(match);
    }
  }

  let maskedText = '';
  let lastEnd = 0;
  for (const match of nonOverlapping) {
    maskedText += normalized.slice(lastEnd, match.start);
    maskedText += match.placeholder;
    lastEnd = match.end;
  }
  maskedText += normalized.slice(lastEnd);

  return {
    maskedText,
    piiMap,
    detected: nonOverlapping.length > 0,
    error: hadPresidio ? 'presidio_unavailable: using regex fallback' : null,
  };
}
