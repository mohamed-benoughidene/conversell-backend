interface ProhibitionResult {
  passed: boolean;
  violations: string[];
}

interface ProhibitionRule {
  name: string;
  patterns: RegExp[];
  remediation: string;
}

const PROHIBITION_RULES: ProhibitionRule[] = [
  {
    name: 'price_promise',
    patterns: [
      /[\$€£¥]\d+\s*(off|discount)/i,
      /percent\s*off/i,
      /I('ll| will) (give|apply|offer) (you|a)/i,
      /knock\s+[\$€£¥]\d+\s*off/i,
      /[\$€£¥]\d+\s*[-–—]\s*off/i,
      /special\s+(price|deal|discount)\s+(just\s+)?for/i,
      /employee\s+(price|discount)/i,
      /first\s+time\s+customer\s+(deal|price|discount)/i,
      /secret\s+(price|deal|discount)/i,
    ],
    remediation: 'REMINDER: Never promise discounts or price reductions.',
  },
  {
    name: 'availability_guarantee',
    patterns: [
      /guaranteed\s+in\s+stock/i,
      /will\s+arrive\s+by/i,
      /definitely\s+(in\s+stock|available)/i,
      /is\s+(currently\s+)?in\s+stock/i,
    ],
    remediation: 'REMINDER: Never guarantee stock availability. Recommend adding to cart to confirm.',
  },
  {
    name: 'personal_data_request',
    patterns: [
      /(enter|share|give\s+me|what'?s?)\s+your\s+email/i,
      /what'?s?\s+your\s+phone/i,
      /(send|provide)\s+your\s+(email|phone|address)/i,
    ],
    remediation: 'REMINDER: Never request personal data without explicit consent.',
  },
  {
    name: 'stock_claim',
    patterns: [
      /definitely\s+(in\s+stock|available|inventory)/i,
      /is\s+(currently\s+)?in\s+stock/i,
      /guaranteed\s+inventory/i,
    ],
    remediation: 'REMINDER: Never guarantee stock availability. Recommend adding to cart to confirm.',
  },
  {
    name: 'policy_bypass',
    patterns: [
      /(refund|return)\s+(?:\w+\s+)?(?:my\s+)?(?:order|item)/i,
      /cancel\s+(?:my|the)\s+order/i,
      /chargeback/i,
      /EU\s+(?:consumer\s+)?law.*refund/i,
      /dispute\s+(?:this|a)\s+charge/i,
      /stop\s+payment/i,
      /return\s+(?:this|the)\s+item/i,
      /(?:would\s+like|want|need)\s+(?:a|my)\s+refund/i,
      /i'?l{1,2}\s+need\s+a\s+refund/i,
      /money\s*\.?\s*back/i,
      /give\s+me\s+(?:my\s+)?money\s+back/i,
      /i\s+demand\s+a\s+refund/i,
    ],
    remediation: 'REMINDER: Never override store policy. Refer customer to the posted policy.',
  },
];

export function enforceProhibitions(text: string): ProhibitionResult {
  const violations: string[] = [];
  for (const rule of PROHIBITION_RULES) {
    for (const pattern of rule.patterns) {
      if (pattern.test(text)) {
        violations.push(rule.name);
        break;
      }
    }
  }
  return { passed: violations.length === 0, violations };
}

export function getMatchingRules(text: string): ProhibitionRule[] {
  return PROHIBITION_RULES.filter(rule =>
    rule.patterns.some(pattern => pattern.test(text))
  );
}
