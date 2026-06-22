import { describe, it, expect } from 'vitest';

function maskEmail(text: string): { masked: string; map: Record<string, string>; found: boolean } {
  const map: Record<string, string> = {};
  const pattern = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const matches = [...text.matchAll(pattern)];
  let masked = text;
  let idx = 0;
  for (const m of matches) {
    const placeholder = `[REDACTED_EMAIL_${idx++}]`;
    map[placeholder] = m[0];
    masked = masked.replace(m[0], placeholder);
  }
  return { masked, map, found: matches.length > 0 };
}

function maskPhone(text: string): { masked: string; map: Record<string, string>; found: boolean } {
  const map: Record<string, string> = {};
  const pattern = /\b(?:\+?1[-.\s]?)?(?:\(?[0-9]{3}\)?[-.\s]?)?[0-9]{3}[-.\s]?[0-9]{4}\b/g;
  const matches = [...text.matchAll(pattern)];
  let masked = text;
  let idx = 0;
  for (const m of matches) {
    const placeholder = `[REDACTED_PHONE_${idx++}]`;
    map[placeholder] = m[0];
    masked = masked.replace(m[0], placeholder);
  }
  return { masked, map, found: matches.length > 0 };
}

function maskCreditCard(text: string): { masked: string; map: Record<string, string>; found: boolean } {
  const map: Record<string, string> = {};
  const pattern = /\b(?:\d{4}[-\s]?){3}\d{4}\b/g;
  const matches = [...text.matchAll(pattern)];
  let masked = text;
  let idx = 0;
  for (const m of matches) {
    const placeholder = `[REDACTED_CREDIT_CARD_${idx++}]`;
    map[placeholder] = m[0];
    masked = masked.replace(m[0], placeholder);
  }
  return { masked, map, found: matches.length > 0 };
}

describe('PII Masking - Regex Detection', () => {
  describe('Email detection', () => {
    it('should detect standard email', () => {
      const result = maskEmail('Contact me at user@example.com');
      expect(result.found).toBe(true);
      expect(result.masked).toBe('Contact me at [REDACTED_EMAIL_0]');
    });

    it('should detect email with subdomain', () => {
      const result = maskEmail('Email: john.doe@mail.company.co.uk');
      expect(result.found).toBe(true);
      expect(result.masked).toContain('[REDACTED_EMAIL_0]');
    });

    it('should detect multiple emails', () => {
      const result = maskEmail('a@b.com and c@d.com');
      expect(result.found).toBe(true);
      expect(result.masked).toContain('[REDACTED_EMAIL_0]');
      expect(result.masked).toContain('[REDACTED_EMAIL_1]');
    });

    it('should return false for text without email', () => {
      const result = maskEmail('This is a normal message with no email');
      expect(result.found).toBe(false);
    });
  });

  describe('Phone detection', () => {
    it('should detect US phone with dashes', () => {
      const result = maskPhone('Call me at 555-123-4567');
      expect(result.found).toBe(true);
      expect(result.masked).toContain('[REDACTED_PHONE_0]');
    });

    it('should detect US phone with parens', () => {
      const result = maskPhone('(555) 123-4567');
      expect(result.found).toBe(true);
    });

    it('should return false for text without phone', () => {
      const result = maskPhone('No phone number here');
      expect(result.found).toBe(false);
    });
  });

  describe('Credit card detection', () => {
    it('should detect standard credit card', () => {
      const result = maskCreditCard('My card is 4111-1111-1111-1111');
      expect(result.found).toBe(true);
      expect(result.masked).toContain('[REDACTED_CREDIT_CARD_0]');
    });

    it('should detect credit card with spaces', () => {
      const result = maskCreditCard('Card: 4111 1111 1111 1111');
      expect(result.found).toBe(true);
    });

    it('should detect continuous digits card', () => {
      const result = maskCreditCard('4111111111111111');
      expect(result.found).toBe(true);
    });

    it('should return false for short number', () => {
      const result = maskCreditCard('My zip code is 12345');
      expect(result.found).toBe(false);
    });
  });
});

describe('PII Mask Integration', () => {
  it('should mask mixed PII in single text', () => {
    const text = 'My email is user@example.com and phone is 555-123-4567';
    const emailResult = maskEmail(text);
    const combined = emailResult.masked;
    const phoneResult = maskPhone(combined);

    expect(phoneResult.found).toBe(true);
    expect(phoneResult.masked).toContain('[REDACTED_EMAIL_0]');
    expect(phoneResult.masked).toContain('[REDACTED_PHONE_0]');
    expect(phoneResult.masked).not.toContain('user@example.com');
    expect(phoneResult.masked).not.toContain('555-123-4567');
  });

  it('should create placeholder map for restoration', () => {
    const text = 'user@example.com';
    const result = maskEmail(text);
    expect(result.map['[REDACTED_EMAIL_0]']).toBe('user@example.com');
  });
});
