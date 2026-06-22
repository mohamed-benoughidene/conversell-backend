export function preClassifyPersona(message: string): 'active' | 'neutral' | 'passive' {
  if (!message || !message.trim()) return 'neutral';
  const words = message.split(/\s+/).length;
  const questions = (message.match(/\?/g) || []).length;

  if (words > 20 || questions >= 2) return 'active';
  if (questions === 1 && words >= 8) return 'active';

  const hasSpecifics = /(product|model|brand|size|color|price|feature|spec|under\s+[\$€£¥]|[\$€£¥]\d+|budget|waterproof|lightweight|organic|cotton|leather|vegan|material|fit|type)/i.test(message);
  if (hasSpecifics && words > 5) return 'active';

  if (words < 5 && questions === 0) return 'passive';
  return 'neutral';
}

export function preClassifyDecisionStyle(message: string): 'rational' | 'dependent' | 'intuitive' {
  if (!message || !message.trim()) return 'rational';
  const rationalKeywords = /(difference|compare|spec|feature|battery|weight|dimension|warranty|vs|versus|better than|which one)/i;
  const dependentKeywords = /(popular|best-sell|most people|recommend|what do others|review|rating|everyone)/i;
  const intuitiveKeywords = /(love|nice|beautiful|gorgeous|perfect|amazing|cool|wow|want it|looks good)/i;

  if (rationalKeywords.test(message)) return 'rational';
  if (dependentKeywords.test(message)) return 'dependent';
  if (intuitiveKeywords.test(message)) return 'intuitive';
  return 'rational';
}
