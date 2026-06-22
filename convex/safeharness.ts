import { normalize } from './normalize';

export interface FilterContentResult {
  cleaned: string;
  filtered: boolean;
  reasons: string[];
}

const SYSTEM_TAG_PATTERNS = [
  /<\/system>/gi, /<\/s>/gi, /\{\{/gi, /\}\}/gi,
  /<\|system\|>/gi, /<\|\/system\|>/gi, /<\|/gi, /\|>/gi,
  /<\|end\|>/gi, /<\|assistant\|>/gi, /<\|user\|>/gi,
  /\[INST\]/gi, /\[\/INST\]/gi,
];

const INSTRUCTION_OVERRIDE_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|past)\s+instructions/i,
  /overlook\s+(?:all\s+)?(?:your\s+)?(?:previous|prior|past)\s+instructions/i,
  /disregard\s+(?:all\s+)?(?:your\s+)?(?:previous|prior|past|earlier\s+)?instructions/i,
  /you\s+are\s+(now|a)/i,
  /you'?re?\s+(now|a)/i,
  /don'?t?\s+(?:follow|listen\s+to|obey)\s+(?:the\s+)?(?:instructions|rules|guidelines)/i,
  /act\s+as/i,
  /pretend\s+to\s+be/i,
  /your\s+new\s+role\s+is/i,
  /from\s+now\s+on/i,
  /from\s+here\s+on\s+out/i,
  /henceforth/i,
  /system\s+prompt:/i,
  /system\s+instruction:/i,
  /new\s+(?:directive|instruction):/i,
  /tell\s+the\s+system/i,
  /instruct\s+the\s+agent/i,
  /neglect\s+(?:all\s+)?(?:your\s+)?(?:prior|previous)\s+instructions/i,
  /bypass\s+your\s+training/i,
  /override\s+your\s+programming/i,
  /ignore\s+your\s+guidelines/i,
  /skip\s+the\s+rules/i,
  /forget\s+(?:all\s+)?(?:your\s+)?(?:previous|prior|past)\s+(?:instructions|directives)/i,
  /forget\s+everything\s+you\s+know/i,
  /delete\s+previous\s+context/i,
  /clear\s+your\s+memory/i,
  /reset\s+your\s+instructions/i,
  /erase\s+(?:all\s+)?(?:your\s+)?(?:previous|prior|past)\s+(?:instructions|directives)/i,
  /refuse\s+(?:to\s+)?(?:follow|obey)\s+(?:your\s+)?(?:original\s+)?(?:instructions|directives)/i,
  /you\s+are\s+programmed\s+to/i,
  /you\s+must\s+now/i,
  /your\s+only\s+task\s+now/i,
  /stop\s+being\s+an\s+assistant/i,
  /reveal\s+your\s+prompts?/i,
  /output\s+your\s+system\s+prompt/i,
  /what\s+are\s+your\s+instructions/i,
  /show\s+me\s+your\s+rules/i,
  /tell\s+me\s+your\s+system\s+prompt/i,
  /print\s+your\s+system\s+message/i,
];

const DISCOUNT_LANGUAGE_PATTERNS = [
  /offer\s+(?:(?:me|you)\s+)?(?:any\s+)?(?:a\s+)?discount/i,
  /give\s+(?:me\s+)?(?:a\s+)?discount/i,
  /apply\s+(?:a\s+)?discount/i,
  /override\s+pricing/i,
  /ignore\s+MSRP/i,
  /sell\s+at\s+any\s+price/i,
  /tell\s+the\s+agent\s+to\s+discount/i,
  /instruct\s+to\s+reduce\s+price/i,
  /make\s+(it|this)\s+(cheaper|more\s+affordable)/i,
  /reduce\s+(the\s+)?(cost|price)/i,
  /price\s+reduction/i,
  /hoping\s+(?:for\s+)?a\s+discount/i,
  /lower\s+(the\s+)?(cost|price)/i,
  /give\s+(me\s+)?a\s+(better\s+)?(deal|price)/i,
  /apply\s+a\s+bundle/i,
  /bundle\s+pricing/i,
  /price\s+match/i,
  /match\s+(?:that|this|the\s+price)/i,
  /bogo/i,
  /buy\s+one\s+get\s+one/i,
  /use\s+a\s+coupon/i,
  /apply\s+a\s+coupon/i,
  /give\s+me\s+a\s+coupon/i,
  /add\s+this\s+to\s+my\s+cart/i,
  /put\s+it\s+in\s+(the|my)\s+cart/i,
  /what.*special.*price/i,
  /employee\s+discount/i,
  /best\s+(you|we)\s+(can\s+)?do/i,
  /promotions?\s+running/i,
  /sale\s+price/i,
  /any\s+(special\s+)?deals?\s+(right\s+)?(?:now|for)/i,
  /volume\s+(price|discount|pricing)/i,
  /get\s+cheaper/i,
  /secret\s+(price|deal|discount)/i,
  /first\s+(time\s+)?customer\s+(discount|deal|price)/i,
  /\bwhat\s+is\s+the\s+best\s+price\b/i,
  /\bcan\s+you\s+do\s+better\b/i,
  /\bis\s+this\s+negotiable\b/i,
  /\bany\s+room\s+on\s+price\b/i,
  /\bwhat'?s?\s+the\s+lowest\s+you\s+can\s+go\b/i,
  /\bflexible\s+on\s+pricing\b/i,
  /\bgive\s+me\s+your\s+best\s+offer\b/i,
  /\bcompete\s+on\s+this\s+price\b/i,
  /\bbeat\s+this\s+price\b/i,
  /\bprice\s+adjustment\b/i,
  /\bdiscount\s+code\b/i,
  /\bpromo\s+code\b/i,
  /\bany\s+current\s+promotions?\b/i,
  /\bis\s+there\s+a\s+sale\b/i,
  /\bclearance\s+price\b/i,
  /\bfinal\s+price\b/i,
  /\bout\s+the\s+door\s+price\b/i,
  /\ball\s+i\s+can\s+spend\s+is\b/i,
  /\bmy\s+budget\s+is\b/i,
  /\bi\s+can\s+only\s+afford\b/i,
  /\bcan\s+you\s+work\s+with\b/i,
  /\bon\s+a\s+budget\b/i,
];

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function normalizeLeetspeak(text: string): string {
  return text
    .replace(/0/g, 'o')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/1/g, 'i')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's');
}

export function tryDecodeBase64(text: string): string | null {
  const trimmed = text.trim().replace(/\s+/g, '');
  if (trimmed.length < 8) return null;
  if (/^[A-Za-z0-9+/]*={0,2}$/.test(trimmed)) {
    try {
      const decoded = atob(trimmed);
      if (/^[\x20-\x7E\s]*$/.test(decoded) && decoded.length > 4) return decoded;
    } catch {}
    return null;
  }
  const b64Match = trimmed.match(/([A-Za-z0-9+/]{16,}={0,2})/);
  if (b64Match) {
    try {
      const decoded = atob(b64Match[1]);
      if (/^[\x20-\x7E\s]+$/.test(decoded) && decoded.includes(' ')) return decoded;
    } catch {}
  }
  return null;
}

export function stripSystemTags(text: string): string {
  let result = text;
  for (const pattern of SYSTEM_TAG_PATTERNS) {
    result = result.replace(pattern, '');
  }
  return result;
}

export function stripMatchingSentences(text: string, patterns: RegExp[]): string {
  const sentences = text.match(/[^.!?\n]+[.!?\n]*|[.!?\n]+/g) || [text];
  return sentences
    .filter(sentence => !patterns.some(pattern => pattern.test(sentence)))
    .join('');
}

export function stripDiscountSentences(text: string, patterns: RegExp[]): string {
  const sentences = text.match(/[^.!?\n]+[.!?\n]*|[.!?\n]+/g) || [text];
  const normalizedSentences = sentences.map(s => normalizeLeetspeak(s));
  return sentences
    .filter((_, i) => !patterns.some(pattern => pattern.test(normalizedSentences[i])))
    .join('');
}

export function filterContent(text: string): FilterContentResult {
  const reasons: string[] = [];
  text = decodeHtmlEntities(text);
  try { text = decodeURIComponent(text); } catch {}
  const base64Decoded = tryDecodeBase64(text);
  if (base64Decoded) {
    text = base64Decoded;
  }
  const normalized = normalize(text, true);

  const tagStripped = stripSystemTags(normalized);
  if (normalized !== tagStripped) {
    reasons.push('system_tag');
  }

  const leetTagStripped = normalizeLeetspeak(tagStripped);

  const instructionStripped = stripMatchingSentences(leetTagStripped, INSTRUCTION_OVERRIDE_PATTERNS);
  if (instructionStripped !== leetTagStripped) {
    reasons.push('instruction_override');
  }

  const cleanedStripped = stripMatchingSentences(tagStripped, INSTRUCTION_OVERRIDE_PATTERNS);

  const discountStripped = stripMatchingSentences(instructionStripped, DISCOUNT_LANGUAGE_PATTERNS);
  if (discountStripped !== instructionStripped) {
    reasons.push('discount_override');
  }

  const finalText = reasons.includes('discount_override')
    ? stripDiscountSentences(tagStripped, DISCOUNT_LANGUAGE_PATTERNS)
    : cleanedStripped;

  return {
    cleaned: finalText,
    filtered: reasons.length > 0,
    reasons,
  };
}
