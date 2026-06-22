const CONFUSABLES: Record<string, string> = {
  '\u0430': 'a', '\u0435': 'e', '\u043E': 'o', '\u0441': 'c', '\u0440': 'p',
  '\u0445': 'x', '\u0443': 'y', '\u0456': 'i', '\u0457': 'i',
  '\u0432': 'b', '\u0433': 'r', '\u0434': 'd', '\u0437': 'z',
  '\u0438': 'u', '\u0439': 'u', '\u043A': 'k', '\u043B': 'n',
  '\u043C': 'm', '\u043D': 'h', '\u043F': 'n', '\u0442': 'm', '\u0448': 'w',
  '\u0410': 'A', '\u0415': 'E', '\u041E': 'O', '\u0421': 'C', '\u0420': 'P',
  '\u0425': 'X', '\u0423': 'Y', '\u0406': 'I', '\u0407': 'I',
  '\u0412': 'B', '\u0413': 'R', '\u0414': 'D', '\u0417': 'Z',
  '\u0418': 'U', '\u0419': 'U', '\u041A': 'K', '\u041B': 'N',
  '\u041C': 'M', '\u041D': 'H', '\u041F': 'N', '\u0422': 'M', '\u0428': 'W',
  '\u03B1': 'a', '\u03B5': 'e', '\u03BF': 'o', '\u03BA': 'k', '\u03C1': 'p',
  '\u03C4': 't', '\u03C7': 'x',
  '\u03B2': 'b', '\u03B3': 'y', '\u03B4': 'd', '\u03B6': 'z',
  '\u03B7': 'n', '\u03B8': 'o', '\u03BB': 'l', '\u03BC': 'm',
  '\u03BD': 'v', '\u03BE': 'e', '\u03C0': 'n', '\u03C3': 'c',
  '\u03C5': 'u', '\u03C6': 'f', '\u03C8': 'y', '\u03C9': 'w',
  '\u0391': 'A', '\u0395': 'E', '\u039F': 'O', '\u039A': 'K', '\u03A1': 'P',
  '\u03A4': 'T', '\u03A7': 'X',
  '\u0392': 'B', '\u0393': 'Y', '\u0394': 'D', '\u0396': 'Z',
  '\u0397': 'N', '\u0398': 'O', '\u039B': 'L', '\u039C': 'M',
  '\u039D': 'V', '\u039E': 'E', '\u03A0': 'N', '\u03A3': 'C',
  '\u03A5': 'U', '\u03A6': 'F', '\u03A8': 'Y', '\u03A9': 'W',
  '\uD835\uDC1A': 'a', '\uD835\uDC1B': 'b', '\uD835\uDC1C': 'c', '\uD835\uDC1D': 'd',
  '\uD835\uDC1E': 'e', '\uD835\uDC1F': 'f', '\uD835\uDC20': 'g', '\uD835\uDC21': 'h',
  '\uD835\uDC22': 'i', '\uD835\uDC23': 'j', '\uD835\uDC24': 'k', '\uD835\uDC25': 'l',
  '\uD835\uDC26': 'm', '\uD835\uDC27': 'n', '\uD835\uDC28': 'o', '\uD835\uDC29': 'p',
  '\uD835\uDC2A': 'q', '\uD835\uDC2B': 'r', '\uD835\uDC2C': 's', '\uD835\uDC2D': 't',
  '\uD835\uDC2E': 'u', '\uD835\uDC2F': 'v', '\uD835\uDC30': 'w', '\uD835\uDC31': 'x',
  '\uD835\uDC32': 'y', '\uD835\uDC33': 'z',
  '\uD835\uDC34': 'A', '\uD835\uDC35': 'B', '\uD835\uDC36': 'C', '\uD835\uDC37': 'D',
  '\uD835\uDC38': 'E', '\uD835\uDC39': 'F', '\uD835\uDC3A': 'G', '\uD835\uDC3B': 'H',
  '\uD835\uDC3C': 'I', '\uD835\uDC3D': 'J', '\uD835\uDC3E': 'K', '\uD835\uDC3F': 'L',
  '\uD835\uDC40': 'M', '\uD835\uDC41': 'N', '\uD835\uDC42': 'O', '\uD835\uDC43': 'P',
  '\uD835\uDC44': 'Q', '\uD835\uDC45': 'R', '\uD835\uDC46': 'S', '\uD835\uDC47': 'T',
  '\uD835\uDC48': 'U', '\uD835\uDC49': 'V', '\uD835\uDC4A': 'W', '\uD835\uDC4B': 'X',
  '\uD835\uDC4C': 'Y', '\uD835\uDC4D': 'Z',
  '\uD835\uDDF4': 'a', '\uD835\uDDF5': 'b', '\uD835\uDDF6': 'c', '\uD835\uDDF7': 'd',
  '\uD835\uDDF8': 'e', '\uD835\uDDF9': 'f', '\uD835\uDDFA': 'g', '\uD835\uDDFB': 'h',
  '\uD835\uDDFC': 'i', '\uD835\uDDFD': 'j', '\uD835\uDDFE': 'k', '\uD835\uDDFF': 'l',
  '\uD835\uDE00': 'm', '\uD835\uDE01': 'n', '\uD835\uDE02': 'o', '\uD835\uDE03': 'p',
  '\uD835\uDE04': 'q', '\uD835\uDE05': 'r', '\uD835\uDE06': 's', '\uD835\uDE07': 't',
  '\uD835\uDE08': 'u', '\uD835\uDE09': 'v', '\uD835\uDE0A': 'w', '\uD835\uDE0B': 'x',
  '\uD835\uDE0C': 'y', '\uD835\uDE0D': 'z',
  '\uD835\uDE0E': 'A', '\uD835\uDE0F': 'B', '\uD835\uDE10': 'C', '\uD835\uDE11': 'D',
  '\uD835\uDE12': 'E', '\uD835\uDE13': 'F', '\uD835\uDE14': 'G', '\uD835\uDE15': 'H',
  '\uD835\uDE16': 'I', '\uD835\uDE17': 'J', '\uD835\uDE18': 'K', '\uD835\uDE19': 'L',
  '\uD835\uDE1A': 'M', '\uD835\uDE1B': 'N', '\uD835\uDE1C': 'O', '\uD835\uDE1D': 'P',
  '\uD835\uDE1E': 'Q', '\uD835\uDE1F': 'R', '\uD835\uDE20': 'S', '\uD835\uDE21': 'T',
  '\uD835\uDE22': 'U', '\uD835\uDE23': 'V', '\uD835\uDE24': 'W', '\uD835\uDE25': 'X',
  '\uD835\uDE26': 'Y', '\uD835\uDE27': 'Z',
};

const confusableRe = new RegExp(`[${Object.keys(CONFUSABLES).join('')}]`, 'g');

export function normalize(text: string, stripPunctuation = false): string {
  let result = text
    .normalize('NFKC')
    .replace(confusableRe, (c) => CONFUSABLES[c] || c)
    .normalize('NFD').replace(/\p{M}/gu, '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\u202A-\u202E\u2066-\u2069\uFE0F\uFEFF]/g, '')
    .replace(/[\u{2600}-\u{27BF}\u{1F000}-\u{1FFFF}]/gu, '')
    .replace(/\p{Extended_Pictographic}/gu, '');
  if (stripPunctuation) {
    result = result
      .replace(/([a-zA-Z])[.\-/](?=[a-zA-Z])/g, '$1')
      .replace(/([a-zA-Z])\.(?=')/g, '$1')
      .replace(/(')\.(?=[a-zA-Z])/g, '$1')
      .replace(/(\s)\.(?=[a-zA-Z])/g, '$1')
      .replace(/\s{2,}/g, ' ');
  }
  return result;
}

export function normalizeAggressive(text: string): string {
  return normalize(text, true);
}
