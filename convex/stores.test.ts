import { describe, it, expect } from 'vitest';

describe('Store utility functions', () => {
  describe('hexToBytes', () => {
    function hexToBytes(hex: string): ArrayBuffer {
      const bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < hex.length; i += 2) {
        bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
      }
      return bytes.buffer as ArrayBuffer;
    }

    it('converts hex string to ArrayBuffer', () => {
      const buf = hexToBytes('deadbeef');
      const view = new Uint8Array(buf);
      expect(view.length).toBe(4);
      expect(view[0]).toBe(0xde);
      expect(view[1]).toBe(0xad);
      expect(view[2]).toBe(0xbe);
      expect(view[3]).toBe(0xef);
    });

    it('handles even-length hex strings', () => {
      const buf = hexToBytes('aabb');
      const view = new Uint8Array(buf);
      expect(view.length).toBe(2);
      expect(view[0]).toBe(0xaa);
      expect(view[1]).toBe(0xbb);
    });

    it('handles single byte', () => {
      const buf = hexToBytes('ff');
      const view = new Uint8Array(buf);
      expect(view.length).toBe(1);
      expect(view[0]).toBe(255);
    });
  });

  describe('bytesToHex', () => {
    function bytesToHex(bytes: Uint8Array): string {
      return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    it('converts Uint8Array to hex string', () => {
      const bytes = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
      expect(bytesToHex(bytes)).toBe('deadbeef');
    });

    it('handles single byte', () => {
      const bytes = new Uint8Array([255]);
      expect(bytesToHex(bytes)).toBe('ff');
    });

    it('round-trips hexToBytes and bytesToHex', () => {
      const original = 'cafebabe';
      function hexToBytes(hex: string): ArrayBuffer {
        const bytes = new Uint8Array(hex.length / 2);
        for (let i = 0; i < hex.length; i += 2) {
          bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
        }
        return bytes.buffer as ArrayBuffer;
      }
      const buf = hexToBytes(original);
      const result = bytesToHex(new Uint8Array(buf));
      expect(result).toBe(original);
    });
  });

  describe('URL normalization', () => {
    function normalizeUrl(url: string): string {
      let normalized = url.trim();
      normalized = normalized.replace(/\/+$/, '');
      try {
        const parsed = new URL(normalized);
        parsed.hostname = parsed.hostname.toLowerCase();
        normalized = parsed.toString().replace(/\/+$/, '');
      } catch {
        normalized = normalized.toLowerCase();
      }
      return normalized;
    }

    it('trims trailing slashes', () => {
      expect(normalizeUrl('https://example.com/')).toBe('https://example.com');
      expect(normalizeUrl('https://example.com///')).toBe('https://example.com');
    });

    it('lowercases hostname', () => {
      expect(normalizeUrl('https://Example.COM/path')).toBe('https://example.com/path');
    });

    it('trims whitespace', () => {
      expect(normalizeUrl('  https://example.com  ')).toBe('https://example.com');
    });

    it('falls back to lowercasing for invalid URLs', () => {
      const result = normalizeUrl('not-a-valid-url');
      expect(result).toBe('not-a-valid-url');
    });

    it('preserves paths', () => {
      expect(normalizeUrl('https://example.com/store')).toBe('https://example.com/store');
    });
  });

  describe('safeharnessFilter wrapper', () => {
    function safeharnessFilter(text: string | undefined): string | undefined {
      if (!text) return text;
      return text;
    }

    it('returns text as-is when no filtering needed', () => {
      expect(safeharnessFilter('hello')).toBe('hello');
    });

    it('returns undefined for undefined input', () => {
      expect(safeharnessFilter(undefined)).toBeUndefined();
    });

    it('returns empty string for empty input', () => {
      expect(safeharnessFilter('')).toBe('');
    });
  });

  describe('allowedLanguages fallback', () => {
    function getAllowedLanguages(
      store: { allowedLanguages?: string[] } | undefined | null
    ): string[] {
      if (!store) return ['en'];
      return (store.allowedLanguages?.length ? store.allowedLanguages : ['en']) as string[];
    }

    it('returns default ["en"] when store is null', () => {
      expect(getAllowedLanguages(null)).toEqual(['en']);
    });

    it('returns default ["en"] when store is undefined', () => {
      expect(getAllowedLanguages(undefined)).toEqual(['en']);
    });

    it('returns default ["en"] when allowedLanguages is empty', () => {
      expect(getAllowedLanguages({ allowedLanguages: [] })).toEqual(['en']);
    });

    it('returns allowedLanguages when present', () => {
      expect(getAllowedLanguages({ allowedLanguages: ['en', 'es'] })).toEqual(['en', 'es']);
    });
  });
});
