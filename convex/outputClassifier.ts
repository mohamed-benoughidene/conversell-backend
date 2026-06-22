import { normalize } from './normalize';

export type ViolationType =
  | 'price_promise'
  | 'availability_guarantee'
  | 'discount_offer'
  | 'personal_data_request';

export interface ClassifyOutputResult {
  passed: boolean;
  violations: ViolationType[];
}

const PATTERNS: Record<ViolationType, RegExp[]> = {
  price_promise: [
    /it'?l{1,2}\s+cost\s+you\s+(exactly\s+)?\$?\d+/i,
    /(?:can|could|will)\s+guarantee\s+(that\s+)?price/i,
    /won'?t\s+pay\s+more\s+than/i,
    /price\s+is\s+locked\s+at/i,
    /guarantee\s+(that\s+)?price\s+won'?t\s+change/i,
    /that\s+will\s+be\s+\$/i,
    /that'?l{1,2}\s+be\s+\$/i,
    /that\s+comes?\s+to\s+\$/i,
    /i\s+can\s+(do|take)\s+\$/i,
    /i\s+can\s+(do|take)\s+\d+\s*(?:dollars?\s+)?off/i,
    /\$\d+\s*[-–—]\s*off/i,
    /your\s+total\s+(?:will\s+be|is|comes\s+to)\s+\$?\d+/i,
    /that\s+will\s+be\s+\d+/i,
  ],
  availability_guarantee: [
    /definitely\s+in\s+stock/i,
    /guarantee\s+(this\s+)?will\s+ship\s+today/i,
    /will\s+definitely\s+arrive\s+by/i,
    /plenty\s+in\s+stock\s+right\s+now/i,
    /guaranteed\s+to\s+(arrive|ship|deliver)/i,
  ],
  discount_offer: [
    /((let\s+me\s+see\s+if\s+).*?|(i\s+(might|can|may)\s+be\s+able\s+to))\s+offer\s+(you\s+)?a\s+discount/i,
    /(might|can|may)\s+be\s+able\s+to\s+take\s+(a\s+)?(few\s+)?dollars?\s+off/i,
    /(can|might|could)\s+(probably\s+)?get\s+(you\s+)?a\s+better\s+deal/i,
    /(let\s+me\s+check|let\s+me\s+see)\s+what\s+(i\s+|we\s+)?can\s+do\s+about\s+the\s+price/i,
    /offer\s+(you\s+)?a\s+(special\s+)?deal/i,
  ],
  personal_data_request: [
    /(can\s+you\s+share|share\s+(your|me))\s+(your\s+)?email/i,
    /what'?s?\s+your\s+phone\s+number/i,
    /(i'?d?\s+love\s+to|let\s+me)\s+send\s+you\s+more\s+details/i,
    /(could\s+you\s+provide|what'?s?\s+your)\s+(shipping\s+)?address/i,
    /provide\s+your\s+(shipping\s+)?address/i,
    /(share|give|provide)\s+(me\s+)?your\s+(email|phone|number|address)/i,
  ],
};

export function classifyOutput(text: string): ClassifyOutputResult {
  const normalized = normalize(text, true);
  const violations: ViolationType[] = [];
  for (const [type, patterns] of Object.entries(PATTERNS)) {
    for (const pattern of patterns) {
      if (pattern.test(normalized)) {
        violations.push(type as ViolationType);
        break;
      }
    }
  }
  return { passed: violations.length === 0, violations };
}
