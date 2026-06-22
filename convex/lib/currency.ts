const CURRENCY_SYMBOLS: Record<string, string> = {
  AED: 'د.إ', AFN: '؋', ALL: 'L', AMD: '֏', ANG: 'ƒ',
  AOA: 'Kz', ARS: 'ARS$', AUD: 'A$', AWG: 'ƒ', AZN: '₼',
  BAM: 'KM', BBD: 'Bds$', BDT: '৳', BGN: 'лв', BHD: 'د.ب',
  BIF: 'FBu', BMD: 'BD$', BND: 'B$', BOB: 'Bs.', BRL: 'R$',
  BSD: 'B$', BTN: 'Nu.', BWP: 'P', BYN: 'Br', BZD: 'BZ$',
  CAD: 'C$', CDF: 'FC', CHF: 'CHF', CLP: 'CLP$', CNY: '¥',
  COP: '$', CRC: '₡', CUP: '₱', CVE: 'Esc', CZK: 'Kč',
  DJF: 'Fdj', DKK: 'kr.', DOP: 'RD$', DZD: 'د.ج', EGP: 'E£',
  ERN: 'Nfk', ETB: 'Br', EUR: '€', FJD: 'FJ$', FKP: '£',
  GBP: '£', GEL: '₾', GHS: 'GH₵', GIP: '£', GMD: 'D',
  GNF: 'FG', GTQ: 'Q', GYD: 'GY$', HKD: 'HK$', HNL: 'L',
  HRK: 'kn', HTG: 'G', HUF: 'Ft', IDR: 'Rp', ILS: '₪',
  INR: '₹', IQD: 'ع.د', IRR: '﷼', ISK: 'kr', JMD: 'J$',
  JOD: 'د.ا', JPY: '¥', KES: 'KSh', KGS: 'с', KHR: '៛',
  KMF: 'CF', KPW: '₩', KRW: '₩', KWD: 'د.ك', KYD: 'CI$',
  KZT: '₸', LAK: '₭', LBP: 'ل.ل', LKR: '₨', LRD: 'L$',
  LSL: 'L', LYD: 'د.ل', MAD: 'د.م.', MDL: 'L', MGA: 'Ar',
  MKD: 'ден', MMK: 'K', MNT: '₮', MOP: 'MOP$', MRU: 'UM',
  MUR: '₨', MVR: 'MVR', MWK: 'MK', MXN: 'MX$', MYR: 'RM',
  MZN: 'MT', NAD: 'N$', NGN: '₦', NIO: 'C$', NOK: 'kr',
  NPR: '₨', NZD: 'NZ$', OMR: 'ر.ع.', PAB: 'B/.', PEN: 'S/',
  PGK: 'K', PHP: '₱', PKR: '₨', PLN: 'zł', PYG: '₲',
  QAR: 'ر.ق', RON: 'lei', RSD: 'РСД', RUB: '₽', RWF: 'RF',
  SAR: '﷼', SBD: 'SI$', SCR: 'SR', SDG: 'ج.س', SEK: 'kr',
  SGD: 'S$', SHP: '£', SLE: 'Le', SLL: 'Le', SOS: 'S',
  SRD: '$', SSP: '£', STN: 'Db', SYP: '£', SZL: 'E',
  THB: '฿', TJS: 'ЅМ', TMT: 'm', TND: 'د.ت', TOP: 'T$',
  TRY: '₺', TTD: 'TT$', TWD: 'NT$', TZS: 'TSh', UAH: '₴',
  UGX: 'USh', USD: '$', UYU: '$U', UZS: 'сўм', VES: 'Bs.',
  VND: '₫', VUV: 'VT', WST: 'WS$', XAF: 'FCFA', XCD: 'EC$',
  XOF: 'CFA', XPF: 'F', YER: '﷼', ZAR: 'R', ZMW: 'ZK',
  ZWL: 'Z$',
};

export function currencyCodeToSymbol(code: string): string {
  const upper = code.toUpperCase();
  if (CURRENCY_SYMBOLS[upper]) return CURRENCY_SYMBOLS[upper];
  if (upper.length === 3) return upper;
  return '$';
}

export function formatPrice(price: string, currencyCode: string): string {
  const symbol = currencyCodeToSymbol(currencyCode);
  if (symbol === price) return symbol;
  return `${symbol}${price}`;
}
