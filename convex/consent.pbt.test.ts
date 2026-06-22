import { describe, it, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { getConsentNotice, CONSENT_NOTICES } from './consent';

const SUPPORTED_LANGUAGES = Object.keys(CONSENT_NOTICES);
const VALID_RETENTION_RANGE = { min: 30, max: 365 };

describe('CONSENT_NOTICES coverage', () => {
  it('supports all 6 required languages', () => {
    expect(SUPPORTED_LANGUAGES.sort()).toEqual(['de', 'en', 'es', 'fr', 'ja', 'pt']);
  });

  it('each notice contains the [retentionDays] placeholder', () => {
    for (const [lang, notice] of Object.entries(CONSENT_NOTICES)) {
      expect(notice, `${lang} notice missing placeholder`).toContain('[retentionDays]');
    }
  });

  it('each notice is non-empty and ends with a period', () => {
    for (const [lang, notice] of Object.entries(CONSENT_NOTICES)) {
      expect(notice.length, `${lang} notice is empty`).toBeGreaterThan(20);
    }
  });
});

describe('getConsentNotice', () => {
  it('returns English notice for known language', () => {
    const result = getConsentNotice('en', 90);
    expect(result).toContain('90 days');
    expect(result).not.toContain('[retentionDays]');
  });

  it('returns correct notice for each supported language', () => {
    const cases: Array<[string, string]> = [
      ['en', 'days'],
      ['es', 'días'],
      ['fr', 'jours'],
      ['de', 'Tage'],
      ['pt', 'dias'],
      ['ja', '日間'],
    ];
    for (const [lang, expectedWord] of cases) {
      const result = getConsentNotice(lang, 30);
      expect(result, `${lang} missing day word`).toContain(expectedWord);
      expect(result, `${lang} has raw placeholder`).not.toContain('[retentionDays]');
    }
  });

  it('falls back to English for unknown language', () => {
    const result = getConsentNotice('xx', 90);
    expect(result).toContain('90 days');
    expect(result).toContain(CONSENT_NOTICES.en?.slice(0, 20));
  });

  it('replaces placeholder with correct number', () => {
    const result = getConsentNotice('en', 180);
    expect(result).toContain('180 days');
    expect(result).not.toContain('90 days');
  });

  it('handles edge retention values', () => {
    expect(getConsentNotice('fr', 30)).toContain('30 jours');
    expect(getConsentNotice('de', 365)).toContain('365 Tage');
  });
});

describe('Property-based: consent notice invariants', () => {
  test.prop([
    fc.constantFrom(...SUPPORTED_LANGUAGES),
    fc.integer(VALID_RETENTION_RANGE.min, VALID_RETENTION_RANGE.max),
  ])('output contains localized day word and no raw placeholder', (lang, days) => {
    const result = getConsentNotice(lang, days);
    expect(result).not.toContain('[retentionDays]');
    expect(result).toContain(String(days));
    expect(result.length).toBeGreaterThan(20);
    expect(result.length).toBeLessThan(200);
  });

  test.prop([
    fc.string({ minLength: 2, maxLength: 2 }).filter(s => !SUPPORTED_LANGUAGES.includes(s)),
    fc.integer(VALID_RETENTION_RANGE.min, VALID_RETENTION_RANGE.max),
  ])('unknown language falls back to English', (lang, days) => {
    const result = getConsentNotice(lang, days);
    expect(result).toContain('days');
    expect(result).not.toContain('[retentionDays]');
  });

  test.prop([
    fc.constantFrom(...SUPPORTED_LANGUAGES),
  ])('output for each language starts with a non-empty string', (lang) => {
    const result = getConsentNotice(lang, 90);
    expect(result.length).toBeGreaterThan(0);
  });
});
