export interface ZTestResult {
  zScore: number;
  pValue: number;
  significant: boolean;
  lift: number;
}

function normalCDF(z: number): number {
  if (z < -6) return 0;
  if (z > 6) return 1;
  const b1 = 0.31938153;
  const b2 = -0.356563782;
  const b3 = 1.781477937;
  const b4 = -1.821255978;
  const b5 = 1.330274429;
  const p = 0.2316419;
  const c = 0.39894228;
  const t = 1 / (1 + p * Math.abs(z));
  const phi = c * Math.exp(-z * z / 2);
  const cdf = 1 - phi * (b1 * t + b2 * t * t + b3 * Math.pow(t, 3) + b4 * Math.pow(t, 4) + b5 * Math.pow(t, 5));
  return z >= 0 ? cdf : 1 - cdf;
}

export function twoProportionZTest(
  x1: number, n1: number,
  x2: number, n2: number,
): ZTestResult {
  if (n1 === 0 || n2 === 0) {
    return { zScore: 0, pValue: 1, significant: false, lift: 0 };
  }

  const p1 = x1 / n1;
  const p2 = x2 / n2;
  const pPooled = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pPooled * (1 - pPooled) * (1 / n1 + 1 / n2));

  if (se === 0) {
    return { zScore: 0, pValue: 1, significant: false, lift: 0 };
  }

  const z = (p1 - p2) / se;
  const pValue = 2 * (1 - normalCDF(Math.abs(z)));
  const lift = p2 !== 0 ? (p1 - p2) / p2 : 0;

  return {
    zScore: z,
    pValue,
    significant: pValue < 0.05,
    lift,
  };
}
