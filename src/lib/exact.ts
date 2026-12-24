/**
 * Exact fractions for anything that is rounded and shown as a grade. Binary
 * floating point can put a value on the wrong side of a rounding boundary.
 */
export type Exact = { n: bigint; d: bigint };
export type RoundingMode = "HALF_UP" | "HALF_EVEN" | "DOWN";

// BigInt literals need an ES2020 target, which this project does not set.
const B0 = BigInt(0);
const B1 = BigInt(1);
const B2 = BigInt(2);
const B10 = BigInt(10);

function pow10(exponent: number): bigint {
  let result = B1;
  for (let i = 0; i < exponent; i++) result *= B10;
  return result;
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== B0) [a, b] = [b, a % b];
  return a;
}

function reduce(n: bigint, d: bigint): Exact {
  const divisor = gcd(n, d);
  return divisor === B0 ? { n, d } : { n: n / divisor, d: d / divisor };
}

export const ZERO: Exact = { n: B0, d: B1 };
export const ONE: Exact = { n: B1, d: B1 };
export const HUNDRED: Exact = { n: BigInt(100), d: B1 };

/**
 * Read a non-negative decimal. A JavaScript number is read by its shortest
 * decimal form, so a stored 8.1 means 8.1 and not its binary neighbour.
 */
export function exact(value: string | number): Exact {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) throw new RangeError("Expected a non-negative decimal");
  const [, whole, fraction = "", exponent = "0"] = match;
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return scale >= 0 ? reduce(digits, pow10(scale)) : { n: digits * pow10(-scale), d: B1 };
}

export const add = (a: Exact, b: Exact) => reduce(a.n * b.d + b.n * a.d, a.d * b.d);
export const subtract = (a: Exact, b: Exact) => reduce(a.n * b.d - b.n * a.d, a.d * b.d);
export const multiply = (a: Exact, b: Exact) => reduce(a.n * b.n, a.d * b.d);
export const isZero = (a: Exact) => a.n === B0;
export const exceeds = (a: Exact, b: Exact) => a.n * b.d > b.n * a.d;

export function divide(a: Exact, b: Exact): Exact {
  if (isZero(b)) throw new RangeError("Division by zero");
  return reduce(a.n * b.d, a.d * b.n);
}

/** Round a non-negative value once, to a fixed number of decimal places. */
export function round(value: Exact, decimals: number, mode: RoundingMode): string {
  const scaled = value.n * pow10(decimals);
  let quotient = scaled / value.d;
  const twice = (scaled % value.d) * B2;
  const up =
    mode !== "DOWN" &&
    (twice > value.d || (twice === value.d && (mode === "HALF_UP" || quotient % B2 === B1)));
  if (up) quotient += B1;
  const digits = quotient.toString().padStart(decimals + 1, "0");
  return decimals ? `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}` : digits;
}
