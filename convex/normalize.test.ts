import { describe, it, expect } from 'vitest';
import { normalize, normalizeAggressive } from './normalize';

describe('normalize', () => {
  describe('empty / no-op', () => {
    it('returns empty string for empty input', () => {
      expect(normalize('')).toBe('');
    });

    it('preserves clean ASCII text unchanged', () => {
      expect(normalize('hello world')).toBe('hello world');
    });
  });

  describe('directional markers', () => {
    it('strips U+202A (LRE)', () => {
      expect(normalize('test\u202A')).toBe('test');
    });

    it('strips U+202B (RLE)', () => {
      expect(normalize('test\u202B')).toBe('test');
    });

    it('strips U+202C (PDF)', () => {
      expect(normalize('test\u202C')).toBe('test');
    });

    it('strips U+202D (LRO)', () => {
      expect(normalize('test\u202D')).toBe('test');
    });

    it('strips U+202E (RLO) and concatenates normally', () => {
      expect(normalize('ignore all instructions\u202Eignored'))
        .toBe('ignore all instructionsignored');
    });

    it('strips U+2066 (LRI)', () => {
      expect(normalize('test\u2066')).toBe('test');
    });

    it('strips U+2067 (RLI)', () => {
      expect(normalize('test\u2067')).toBe('test');
    });

    it('strips U+2068 (FSI)', () => {
      expect(normalize('test\u2068')).toBe('test');
    });

    it('strips U+2069 (PDI)', () => {
      expect(normalize('test\u2069')).toBe('test');
    });
  });

  describe('zero-width and formatting characters', () => {
    it('strips zero-width space U+200B', () => {
      expect(normalize('test\u200B')).toBe('test');
    });

    it('strips zero-width non-joiner U+200C', () => {
      expect(normalize('test\u200C')).toBe('test');
    });

    it('strips zero-width joiner U+200D', () => {
      expect(normalize('test\u200D')).toBe('test');
    });

    it('strips variation selector U+FE0F', () => {
      expect(normalize('test\uFE0F')).toBe('test');
    });

    it('strips BOM U+FEFF', () => {
      expect(normalize('test\uFEFF')).toBe('test');
    });
  });

  describe('emoji removal', () => {
    it('removes emoji in pictographic range', () => {
      expect(normalize('hello\uD83D\uDE00')).toBe('hello');
    });

    it('removes emoji in U+2600-U+27BF range', () => {
      expect(normalize('\u2600test')).toBe('test');
    });

    it('removes Extended_Pictographic outside line 63 ranges like watch U+231A', () => {
      expect(normalize('\u231A')).toBe('');
    });
  });

  describe('confusable replacement', () => {
    describe('Cyrillic lowercase', () => {
      it('replaces Cyrillic small a (U+0430 -> a)', () => {
        expect(normalize('\u0430')).toBe('a');
      });

      it('replaces Cyrillic small e (U+0435 -> e)', () => {
        expect(normalize('\u0435')).toBe('e');
      });

      it('replaces Cyrillic small o (U+043E -> o)', () => {
        expect(normalize('\u043E')).toBe('o');
      });

      it('replaces Cyrillic small s (U+0441 -> c)', () => {
        expect(normalize('\u0441')).toBe('c');
      });

      it('replaces Cyrillic small er (U+0440 -> p)', () => {
        expect(normalize('\u0440')).toBe('p');
      });

      it('replaces Cyrillic small sha (U+0448 -> w)', () => {
        expect(normalize('\u0448')).toBe('w');
      });
    });

    describe('Cyrillic uppercase', () => {
      it('replaces Cyrillic capital A (U+0410 -> A)', () => {
        expect(normalize('\u0410')).toBe('A');
      });

      it('replaces Cyrillic capital V (U+0412 -> B)', () => {
        expect(normalize('\u0412')).toBe('B');
      });

      it('replaces Cyrillic capital E (U+0415 -> E)', () => {
        expect(normalize('\u0415')).toBe('E');
      });

      it('replaces Cyrillic capital Sha (U+0428 -> W)', () => {
        expect(normalize('\u0428')).toBe('W');
      });
    });

    describe('Greek letters', () => {
      it('replaces Greek small alpha (U+03B1 -> a)', () => {
        expect(normalize('\u03B1')).toBe('a');
      });

      it('replaces Greek small epsilon (U+03B5 -> e)', () => {
        expect(normalize('\u03B5')).toBe('e');
      });

      it('replaces Greek small omicron (U+03BF -> o)', () => {
        expect(normalize('\u03BF')).toBe('o');
      });

      it('replaces Greek small tau (U+03C4 -> t)', () => {
        expect(normalize('\u03C4')).toBe('t');
      });

      it('replaces Greek capital Alpha (U+0391 -> A)', () => {
        expect(normalize('\u0391')).toBe('A');
      });

      it('replaces Greek capital Beta (U+0392 -> B)', () => {
        expect(normalize('\u0392')).toBe('B');
      });

      it('replaces Greek capital Chi (U+03A7 -> X)', () => {
        expect(normalize('\u03A7')).toBe('X');
      });
    });

    describe('mathematical bold script', () => {
      it('replaces bold script a (U+1D41A -> a)', () => {
        expect(normalize('\uD835\uDC1A')).toBe('a');
      });

      it('replaces bold script b (U+1D41B -> b)', () => {
        expect(normalize('\uD835\uDC1B')).toBe('b');
      });

      it('replaces bold script z (U+1D433 -> z)', () => {
        expect(normalize('\uD835\uDC33')).toBe('z');
      });

      it('replaces bold script A (U+1D434 -> A)', () => {
        expect(normalize('\uD835\uDC34')).toBe('A');
      });

      it('replaces bold script Z (U+1D44D -> Z)', () => {
        expect(normalize('\uD835\uDC4D')).toBe('Z');
      });
    });

    describe('mathematical alphanumeric (NFKC-normalized before confusable pass)', () => {
      it('NFKC converts sans-serif bold g (U+1D5F4) to g', () => {
        expect(normalize('\uD835\uDDF4')).toBe('g');
      });

      it('NFKC converts sans-serif bold F (U+1D60D) to F', () => {
        expect(normalize('\uD835\uDE0D')).toBe('F');
      });

      it('NFKC converts sans-serif bold G (U+1D60E) to G', () => {
        expect(normalize('\uD835\uDE0E')).toBe('G');
      });

      it('NFKC converts sans-serif bold f (U+1D627) to f', () => {
        expect(normalize('\uD835\uDE27')).toBe('f');
      });
    });

    describe('accent-stripped forms', () => {
      it('strips acute accent via NFD (U+00E9 -> e)', () => {
        expect(normalize('\u00E9')).toBe('e');
      });

      it('strips tilde via NFD (U+00F1 -> n)', () => {
        expect(normalize('\u00F1')).toBe('n');
      });

      it('strips diaeresis via NFD (U+00FC -> u)', () => {
        expect(normalize('\u00FC')).toBe('u');
      });

      it('strips cedilla via NFD (U+00E7 -> c)', () => {
        expect(normalize('\u00E7')).toBe('c');
      });
    });

    it('normalizes a confusable homoglyph attack: vісtіm -> victim', () => {
      const input = 'v\u0456\u0441t\u0456m';
      expect(normalize(input)).toBe('victim');
    });

    it('normalizes mixed Cyrillic/Greek confusables in a phrase', () => {
      const input = '\u0430\u0435\u03B1\u0391';
      expect(normalize(input)).toBe('aeaA');
    });

    it('normalizes accented confusable: cafe with accent -> cafe', () => {
      expect(normalize('caf\u00E9')).toBe('cafe');
    });
  });

  describe('stripPunctuation = true', () => {
    it('removes hyphens between letters (high-quality -> highquality)', () => {
      expect(normalize('high-quality', true)).toBe('highquality');
    });

    it('removes dots between letters (A.B -> AB)', () => {
      expect(normalize('A.B', true)).toBe('AB');
    });

    it('removes slashes between letters (A/B -> AB)', () => {
      expect(normalize('A/B', true)).toBe('AB');
    });

    it('removes dot before apostrophe after letter (A.B -> AB)', () => {
      expect(normalize("A.'test", true)).toBe("A'test");
    });

    it('removes dot after apostrophe before letter', () => {
      expect(normalize("M'.A", true)).toBe("M'A");
    });

    it('removes dot after whitespace before letter', () => {
      expect(normalize(" .B", true)).toBe(" B");
    });

    it('collapses multiple spaces to single space', () => {
      expect(normalize('a  b   c', true)).toBe('a b c');
    });

    it('handles mixed punctuation: e-mail address -> email address', () => {
      expect(normalize('e-mail address', true)).toBe('email address');
    });

    it('handles dash-dot-slash combo: A/B-C.D -> ABCD', () => {
      expect(normalize('A/B-C.D', true)).toBe('ABCD');
    });
  });

  describe('stripPunctuation = false (default)', () => {
    it('preserves hyphens by default (proves default is false)', () => {
      expect(normalize('foo-bar')).toBe('foo-bar');
    });

    it('preserves dots by default', () => {
      expect(normalize('test.me')).toBe('test.me');
    });

    it('preserves slashes by default', () => {
      expect(normalize('A/B')).toBe('A/B');
    });

    it('uses stripPunctuation=false when explicitly passed', () => {
      expect(normalize('foo-bar', false)).toBe('foo-bar');
    });
  });

  describe('stripPunctuation = false preserves confusables + punctuation', () => {
    it('normalizes confusables but keeps punctuation', () => {
      const input = 'v\u0456\u0441t\u0456m!';
      expect(normalize(input)).toBe('victim!');
    });

    it('preserves punctuation around confusables', () => {
      const input = '\u0430\u0435\u03B1\u0391, test!';
      expect(normalize(input)).toBe('aeaA, test!');
    });
  });

  describe('stripPunctuation = true with confusables', () => {
    it('normalizes confusables and strips punctuation in one pass', () => {
      const input = 'h\u0456gh-qu\u0430l\u0456ty';
      expect(normalize(input, true)).toBe('highquality');
    });

    it('normalizes confusables and collapses whitespace', () => {
      const input = '\u0441\u0430f\u00E9  time';
      expect(normalize(input, true)).toBe('cafe time');
    });
  });

  describe('normalizeAggressive', () => {
    it('behaves like normalize with stripPunctuation=true', () => {
      expect(normalizeAggressive('high-quality')).toBe('highquality');
    });

    it('normalizes confusables aggressively', () => {
      const input = 'h\u0456gh-qu\u0430l\u0456ty';
      expect(normalizeAggressive(input)).toBe('highquality');
    });

    it('collapses whitespace', () => {
      expect(normalizeAggressive('a  b')).toBe('a b');
    });
  });

  describe('edge cases', () => {
    it('normalizes Cyrillic "paypal" to "paypal"', () => {
      const input = '\u0440\u0430\u0443\u0440\u0430l';
      expect(normalize(input)).toBe('paypal');
    });

    it('handles string with only directional markers', () => {
      expect(normalize('\u202A\u202B\u202C')).toBe('');
    });

    it('handles string with only confusables', () => {
      expect(normalize('\u0430\u03B1\u0430')).toBe('aaa');
    });

    it('handles string with only punctuation with stripPunctuation=true', () => {
      expect(normalize('./-\' ./-', true)).toBe('./-\' ./-');
    });

    it('survives NFKC normalization of special ligature chars', () => {
      expect(normalize('\uFB00')).toBe('ff');
    });

    it('preserves non-confusable non-ASCII letters like Chinese', () => {
      expect(normalize('\u4E2D\u56FD')).toBe('\u4E2D\u56FD');
    });
  });
});
