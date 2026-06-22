const SECRET_PATTERN = /(sk[_-][a-zA-Z0-9_-]+|api_key=[a-zA-Z0-9]+|secret=[a-zA-Z0-9]+)/gi;
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+\d{1,3}[\s.-]?)?\(?\d{2,4}\)?[\s.-]?\d{2,4}[\s.-]?\d{4,6}/g;
const CC_PATTERN = /\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}/g;
const BEARER_PATTERN = /\bbearer [a-zA-Z0-9_-]+/gi;

export function sanitize(value: string): string {
  return value
    .replace(SECRET_PATTERN, '[REDACTED]')
    .replace(EMAIL_PATTERN, '[PII_REDACTED]')
    .replace(PHONE_PATTERN, '[PII_REDACTED]')
    .replace(CC_PATTERN, '[PII_REDACTED]')
    .replace(BEARER_PATTERN, 'bearer [REDACTED]');
}

export function sanitizeObject(obj: Record<string, unknown>): void {
  const SENSITIVE_KEYS = ['apiKey', 'secret', 'token', 'password', 'authorization'];
  for (const key of Object.keys(obj)) {
    if (SENSITIVE_KEYS.some(sk => key.toLowerCase().includes(sk))) {
      obj[key] = '[REDACTED]';
    } else if (typeof obj[key] === 'string') {
      obj[key] = sanitize(obj[key] as string);
    } else if (obj[key] && typeof obj[key] === 'object') {
      sanitizeObject(obj[key] as Record<string, unknown>);
    }
  }
}
