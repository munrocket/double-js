/**
 * double.js — standalone zero-allocation 106-bit double-double arithmetic and math.
 *
 * Powered by the `f64x2` engine from `jampary` (https://github.com/munrocket/jampary).
 * For higher precision (`F64x3`, `F64x4`, arbitrary-precision `Fixed`) or WebGPU/WGSL
 * shader support, see `jampary`.
 *
 * Value: `hi + lo` with `|lo| <= 0.5 ulp(hi)`, about 31.9 decimal digits (106 bits).
 * - Static kernels write into `out`: `Double.add(a, b, out)`, `Double.exp(a, out)`.
 * - Instance methods mutate `this` and return `this`: `out.copy(a).add(b)`.
 * - Free functions allocate a new `Double` (unless `out` is passed): `add(a, b)`, `exp(a)`.
 */

export type float = number;
export type int = number;

export interface FrexpParts {
  m: float;
  e: int;
}

export type DoubleInput =
  | Double
  | float
  | string
  | bigint
  | { hi: float; lo: float }
  | { bn: bigint; bits: int }
  | [float, float];

function parseSpecialFloat(s: string): float | null {
  const t = s.trim();
  if (t === 'NaN' || t === '+NaN' || t === '-NaN') return NaN;
  if (t === 'Infinity' || t === '+Infinity') return Infinity;
  if (t === '-Infinity') return -Infinity;
  return null;
}

const DECIMAL_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function isDecimalString(s: string): boolean {
  return DECIMAL_RE.test(s.trim());
}

function invalidNumber(kind: string, str: string): never {
  throw new Error(`${kind}: invalid number "${str}"`);
}

function isDoubleValue(x: unknown): x is Double {
  return x != null && typeof (x as Double).hi === 'number' && typeof (x as Double).lo === 'number';
}

/** Veltkamp splitter for IEEE-754 binary64: 2^27 + 1 = 134217729. */
const SPLITTER: float = 134217729.0;
const LN2_DECIMAL = '0.693147180559945309417232121458176568075500134360255254120680009493393621969694715605863326996418687542';
const LOG10_2: float = Math.LOG10E * Math.LN2;
const LOG2_10: float = Math.LOG2E * Math.LN10;

/** Scratch views for exact IEEE-754 binary64 bit extraction during BigInt conversions. */
const _f64Buf = new ArrayBuffer(8);
const _f64View = new Float64Array(_f64Buf);
const _u32View = new Uint32Array(_f64Buf);
const _isLittleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const _hiWordIdx = _isLittleEndian ? 1 : 0;
const _loWordIdx = 1 - _hiWordIdx;

/** Zero-alloc scratch for internal `log10Abs()` and `realLog()` calls. */
const _frexpTmp: FrexpParts = { m: 0.0, e: 0 };

const _hexLeadBits: Record<string, int> = {
  '0': 0, '1': 1, '2': 2, '3': 2, '4': 3, '5': 3, '6': 3, '7': 3,
  '8': 4, '9': 4, a: 4, b: 4, c: 4, d: 4, e: 4, f: 4,
};

function bigIntBitLength(mag: bigint): int {
  if (mag === 0n) return 0;
  const hex = mag.toString(16);
  return ((hex.length - 1) << 2) + _hexLeadBits[hex[0]];
}

function bigIntFixedToF64(value: bigint, fracBits: int): float {
  if (value === 0n) return 0.0;
  const neg = value < 0n;
  const mag = neg ? -value : value;
  const bl = bigIntBitLength(mag);
  const drop = bl > 53 ? bl - 53 : 0;
  const sig = drop > 0 ? shiftRightRoundHalfEven(mag, drop) : mag;
  const exp = drop - fracBits;
  const scaled = scalePow2(Number(sig), exp);
  return neg ? -scaled : scaled;
}

/** Zero-alloc scratch outputs for `f64ToBigIntParts`. */
let _f64Mant: bigint = 0n;
let _f64Divex: int = 0;

function f64ToBigIntParts(v: float): boolean {
  if (!Number.isFinite(v) || v === 0.0) return false;
  _f64View[0] = v;
  const hi32 = _u32View[_hiWordIdx];
  const lo32 = _u32View[_loWordIdx];
  const expBits = (hi32 >>> 20) & 0x7ff;
  const sign = (hi32 >>> 31) ? -1n : 1n;
  if (expBits === 0) {
    _f64Mant = sign * ((BigInt(hi32 & 0xfffff) << 32n) | BigInt(lo32));
    _f64Divex = 1074;
    return true;
  }
  const exp = expBits - 1023;
  _f64Mant = sign * ((BigInt((hi32 & 0xfffff) | 0x100000) << 32n) | BigInt(lo32));
  _f64Divex = 52 - exp;
  return true;
}

function frexpScalar(v: float, out: FrexpParts): FrexpParts {
  if (v === 0.0 || !Number.isFinite(v)) {
    out.m = 0.0;
    out.e = 0;
    return out;
  }
  const neg = v < 0.0;
  const a = neg ? -v : v;
  let e = Math.floor(Math.log2(a)) + 1;
  let m = scalePow2(a, -e);
  if (m >= 1.0) { m *= 0.5; e += 1; }
  else if (m < 0.5) { m *= 2.0; e -= 1; }
  out.m = neg ? -m : m;
  out.e = e;
  return out;
}

function log10AbsScalar(v: float): float {
  const a = Math.abs(v);
  if (!(a > 0.0)) return -Infinity;
  frexpScalar(a, _frexpTmp);
  return (Math.log2(_frexpTmp.m) + _frexpTmp.e) * LOG10_2;
}

function negLog10AbsScalar(v: float): float | null {
  const lg = -log10AbsScalar(v);
  if (!Number.isFinite(lg)) return null;
  const nearest = Math.round(lg);
  return Math.abs(lg - nearest) < 1e-9 ? nearest : lg;
}

/** Convert 2 f64 limbs to exact scaled BigInt `(bn, bits)` for formatting. */
function limbsToExactBigInt(x0: float, x1: float): { bn: bigint; bits: int } {
  const m0 = f64ToBigIntParts(x0) ? _f64Mant : 0n, d0 = _f64Divex;
  const m1 = f64ToBigIntParts(x1) ? _f64Mant : 0n, d1 = _f64Divex;
  let bits = m0 !== 0n ? d0 : 0;
  if (m1 !== 0n && d1 > bits) bits = d1;
  if (bits < 0) bits = 0;
  let bn = 0n;
  if (m0 !== 0n) bn += bits > d0 ? (m0 << BigInt(bits - d0)) : (bits < d0 ? (m0 >> BigInt(d0 - bits)) : m0);
  if (m1 !== 0n) bn += bits > d1 ? (m1 << BigInt(bits - d1)) : (bits < d1 ? (m1 >> BigInt(d1 - bits)) : m1);
  return { bn, bits };
}

/** Parse decimal/scientific string to exact scaled BigInt `(bn, bits)` with >= `precDigits` decimal digits. */
function parseDecimalToBigIntFixed(str: string, precDigits: int): { kind: int; sign: int; bn: bigint; bits: int } {
  const s = str.trim();
  const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m) {
    if (s.includes('Infinity')) return { kind: 2, sign: s[0] === '-' ? -1 : 1, bn: 0n, bits: 0 };
    return { kind: 3, sign: 1, bn: 0n, bits: 0 };
  }
  const neg = m[1] === '-';
  const sign = neg ? -1 : 1;
  const intPart = m[2] || '';
  const fracPart = m[3] || m[4] || '';
  const exp10 = m[5] ? parseInt(m[5], 10) : 0;
  const rawDigits = (intPart + fracPart).replace(/^0+/, '');
  if (!rawDigits) return { kind: 1, sign, bn: 0n, bits: 0 };

  const decExp = exp10 - fracPart.length;
  const mag10 = decExp + rawDigits.length - 1;
  if (mag10 < -325) return { kind: 1, sign, bn: 0n, bits: 0 };
  if (mag10 > 309) return { kind: 2, sign, bn: 0n, bits: 0 };

  const bits = Math.max(64, Math.ceil((precDigits - mag10) * LOG2_10) + 24);
  const decInt = BigInt(rawDigits);
  let mag: bigint;
  if (decExp >= 0) {
    mag = (decInt * pow10(decExp)) << BigInt(bits);
  } else {
    mag = divRoundHalfEven(decInt << BigInt(bits), pow10(-decExp));
  }
  return { kind: 0, sign, bn: neg ? -mag : mag, bits };
}

/* Precomputed double powers of ten and zero-regex expansion I/O helpers. */

const P10_HI = new Float64Array(617);
const P10_LO = new Float64Array(617);
const _scanChunks = new Float64Array(8);
let _scanChunkCount = 0;
let _scanNeg = false;
let _scanSig = 0;
let _scanMag10 = 0;
let _scanLastLen = 0;

function scanPlainDecimal(s: string, maxSig: int): int {
  _scanChunkCount = 0;
  _scanNeg = false;
  _scanSig = 0;
  _scanMag10 = 0;
  _scanLastLen = 0;
  const n = s.length;
  if (n === 0) return 3;
  let i = 0;
  let c = s.charCodeAt(0);
  if (c === 45) { _scanNeg = true; i = 1; }
  else if (c === 43) i = 1;
  let seenDigit = false;
  let seenDot = false;
  let leading = true;
  let intDigits = 0;
  let firstSig = -1;
  let digitCount = 0;
  let chunk = 0;
  let chunkLen = 0;
  for (; i < n; i++) {
    c = s.charCodeAt(i);
    if (c >= 48 && c <= 57) {
      seenDigit = true;
      const d = c - 48;
      if (!seenDot) intDigits++;
      if (leading && d === 0) {
        digitCount++;
        continue;
      }
      if (leading) {
        leading = false;
        firstSig = digitCount;
      }
      digitCount++;
      _scanSig++;
      if (_scanSig > maxSig) return 2;
      chunk = chunk * 10 + d;
      chunkLen++;
      if (chunkLen === 15) {
        _scanChunks[_scanChunkCount++] = chunk;
        chunk = 0;
        chunkLen = 0;
      }
    } else if (c === 46 && !seenDot) {
      seenDot = true;
    } else {
      return 2;
    }
  }
  if (!seenDigit) return 3;
  if (leading) return 1;
  if (chunkLen > 0) {
    _scanChunks[_scanChunkCount++] = chunk;
    _scanLastLen = chunkLen;
  } else {
    _scanLastLen = 15;
  }
  const dotPos = intDigits;
  _scanMag10 = firstSig < dotPos ? (dotPos - firstSig - 1) : -(firstSig - dotPos + 1);
  return 0;
}

function assembleDecimal(neg: boolean, exp10: int, raw: string, d: int, forceScientific: boolean, keepTrailingZeros: boolean): string {
  const trimmed = keepTrailingZeros
    ? (raw.length < d ? raw + '0'.repeat(d - raw.length) : raw)
    : (raw.replace(/0+$/, '') || '0');
  const sign = neg ? '-' : '';
  if (forceScientific || exp10 < -300 || exp10 >= 300) {
    const mant = trimmed.length > 1 ? `${trimmed[0]}.${trimmed.slice(1)}` : trimmed;
    return `${sign}${mant}e${exp10}`;
  }
  const dotPos = exp10 + 1;
  if (dotPos <= 0) return `${sign}0.${'0'.repeat(-dotPos)}${trimmed}`;
  if (dotPos >= trimmed.length) return `${sign}${trimmed}${'0'.repeat(dotPos - trimmed.length)}`;
  return `${sign}${trimmed.slice(0, dotPos)}.${trimmed.slice(dotPos)}`;
}

function needsTrim(s: string): boolean {
  const n = s.length;
  if (n === 0) return false;
  const a = s.charCodeAt(0);
  const b = s.charCodeAt(n - 1);
  return a <= 32 || b <= 32;
}

function cmpDoublePow10(hi: float, lo: float, e: int): int {
  const idx = 308 + e;
  const pHi = P10_HI[idx];
  const pLo = P10_LO[idx];
  if (hi > pHi) return 1;
  if (hi < pHi) return -1;
  if (lo > pLo) return 1;
  if (lo < pLo) return -1;
  return 0;
}

function floorLog10Double(hi: float, lo: float): int {
  let e = Math.floor(Math.log10(hi));
  if (e < -308) e = -308;
  if (e > 308) e = 308;
  if (cmpDoublePow10(hi, lo, e) < 0) e--;
  else if (e < 308 && cmpDoublePow10(hi, lo, e + 1) >= 0) e++;
  return e;
}

function formatLimbsExact(x0: float, x1: float, d: int, forceScientific: boolean, keepTrailingZeros: boolean): string {
  let { bn, bits } = limbsToExactBigInt(x0, x1);
  if (bits > 0) {
    const aligned = (bits + 63) & ~63;
    if (aligned !== bits) {
      bn <<= BigInt(aligned - bits);
      bits = aligned;
    }
  }
  return formatFixed(bn, bits, d, forceScientific, keepTrailingZeros);
}

function padDigits(n: int, width: int): string {
  const s = String(n);
  return s.length < width ? '0'.repeat(width - s.length) + s : s;
}

function extractFloor(hi: float, lo: float): float {
  let ip = Math.floor(hi);
  const frac = (hi - ip) + lo;
  if (frac < 0.0) ip -= 1;
  else if (frac >= 1.0) ip += 1;
  return ip;
}

function applyDigitCarry(raw: string, d: int, exp10: int): { raw: string; exp10: int } {
  const digits = raw.split('');
  for (let i = digits.length - 1; i >= 0; i--) {
    if (digits[i] !== '9') {
      digits[i] = String.fromCharCode(digits[i].charCodeAt(0) + 1);
      return { raw: digits.join(''), exp10 };
    }
    digits[i] = '0';
  }
  return { raw: '1' + '0'.repeat(d - 1), exp10: exp10 + 1 };
}

function roundHalfEvenDigit(ip: float, frac: float): { value: float; tie: boolean } {
  const dist = frac - 0.5;
  if (dist > -1e-4 && dist < 1e-4) return { value: ip, tie: true };
  if (frac > 0.5 || (frac === 0.5 && (ip % 2) !== 0)) return { value: ip + 1, tie: false };
  return { value: ip, tie: false };
}

/* Standalone Error-Free Transformations. */

/** Knuth / Moller TwoSum (Algorithm 2 from [1]): exact a + b = hi + lo. */
function twoSum(a: float, b: float, out: { hi: float; lo: float }): void {
  const s = a + b;
  const b1 = s - a;
  out.hi = s;
  out.lo = (b - b1) + (a - (s - b1));
}

/** Dekker TwoProd (Algorithm 4.7 from [2]): exact a * b = hi + lo. */
function twoProd(a: float, b: float, out: { hi: float; lo: float }): void {
  let t = SPLITTER * a;
  const ah = t + (a - t), al = a - ah;
  t = SPLITTER * b;
  const bh = t + (b - t), bl = b - bh;
  t = a * b;
  out.hi = t;
  out.lo = ((ah * bh - t) + ah * bl + al * bh) + al * bl;
}

/** Specialized Dekker OneSqr: exact a * a = hi + lo (1 split instead of 2). */
function oneSqr(a: float, out: { hi: float; lo: float }): void {
  let t = SPLITTER * a;
  const ah = t + (a - t), al = a - ah;
  t = a * a;
  const hl = al * ah;
  out.hi = t;
  out.lo = ((ah * ah - t) + hl + hl) + al * al;
}

const INV_2_64: float = 2 ** -64;
const TWO_52: float = 2 ** 52;
const INV_POW2 = new Float64Array(1023);
for (let i = 0; i <= 1022; i++) INV_POW2[i] = 2 ** -i;
const INV_POW2_960: float = INV_POW2[960];
const _blBits: int[] = [];
const _blShift: bigint[] = [];
const _blPow: bigint[] = [];
let _blLen: int = 0;
const _shiftArr: bigint[] = new Array(4096);
const _shiftMap = new Map<int, bigint>();
const _drop64Arr: bigint[] = new Array(4096);
const _drop64Map = new Map<int, bigint>();
const _halfBitArr: bigint[] = new Array(4096);
const _stickyMaskArr: bigint[] = new Array(4096);
const _pow10Cache = new Map<int, bigint>([
  [0, 1n], [1, 10n], [2, 100n], [4, 10000n], [8, 100000000n], [16, 10000000000000000n],
]);

function shiftBig(n: int): bigint {
  if (n >= 0 && n < 4096) {
    let s = _shiftArr[n];
    if (s === undefined) {
      s = BigInt(n);
      _shiftArr[n] = s;
    }
    return s;
  }
  let s = _shiftMap.get(n);
  if (s === undefined) {
    s = BigInt(n);
    _shiftMap.set(n, s);
  }
  return s;
}

function drop64Big(bits: int): bigint {
  if (bits >= 64 && bits < 4096) {
    let s = _drop64Arr[bits];
    if (s === undefined) {
      s = BigInt(bits - 64);
      _drop64Arr[bits] = s;
    }
    return s;
  }
  let s = _drop64Map.get(bits);
  if (s === undefined) {
    s = BigInt(bits - 64);
    _drop64Map.set(bits, s);
  }
  return s;
}

function pow10(n: int): bigint {
  if (n <= 0) return 1n;
  let v = _pow10Cache.get(n);
  if (v !== undefined) return v;
  const half = pow10(n >>> 1);
  v = (n & 1) ? half * half * 10n : half * half;
  if (_pow10Cache.size < 2048) _pow10Cache.set(n, v);
  return v;
}

function bitLength(mag: bigint): int {
  if (mag === 0n) return 0;
  if (mag < 0n) mag = -mag;
  let k = 0;
  while (true) {
    if (k === _blLen) {
      const b = 32 << _blLen;
      const sb = BigInt(b);
      _blBits.push(b);
      _blShift.push(sb);
      _blPow.push(1n << sb);
      _blLen++;
    }
    if (mag < _blPow[k]) break;
    k++;
  }
  if (k === 0) return 32 - Math.clz32(Number(mag));
  k--;
  let i = _blBits[k];
  let a = mag >> _blShift[k];
  while (k--) {
    const b = a >> _blShift[k];
    if (b) {
      i += _blBits[k];
      a = b;
    }
  }
  return i + 32 - Math.clz32(Number(a));
}

/** Scale `m * 2^exp` into IEEE-754 float64 without intermediate underflow/overflow. */
function ldexp(m: float, exp: int): float {
  if (m === 0 || exp === 0) return m;
  if (exp > 1023) {
    if (exp > 2098) return m > 0 ? Infinity : -Infinity;
    const h = exp >> 1;
    return m * (2 ** h) * (2 ** (exp - h));
  }
  if (exp < -1022) {
    if (exp < -2098) return 0;
    const h = exp >> 1;
    return m * (2 ** h) * (2 ** (exp - h));
  }
  return m * (2 ** exp);
}

function halfBitBig(shift: int): bigint {
  if (shift > 0 && shift < 4096) {
    let s = _halfBitArr[shift];
    if (s === undefined) {
      s = 1n << shiftBig(shift - 1);
      _halfBitArr[shift] = s;
    }
    return s;
  }
  return 1n << shiftBig(shift - 1);
}

function stickyMaskBig(shift: int): bigint {
  if (shift > 0 && shift < 4096) {
    let s = _stickyMaskArr[shift];
    if (s === undefined) {
      s = halfBitBig(shift) - 1n;
      _stickyMaskArr[shift] = s;
    }
    return s;
  }
  return halfBitBig(shift) - 1n;
}

function shiftRightRoundHalfEven(k: bigint, shift: int): bigint {
  if (shift <= 0) return shift === 0 ? k : k << shiftBig(-shift);
  if (k === 0n) return 0n;
  const neg = k < 0n;
  const mag = neg ? -k : k;
  let r = mag >> shiftBig(shift);
  const roundBit = mag & halfBitBig(shift);
  if (roundBit !== 0n) {
    const sticky = mag & stickyMaskBig(shift);
    if (sticky !== 0n || (r & 1n) === 1n) r += 1n;
  }
  return neg ? -r : r;
}

/**
 * Signed integer division `num / den` (`den > 0n`) with round-half-to-even.
 */
function divRoundHalfEven(num: bigint, den: bigint): bigint {
  if (num === 0n) return 0n;
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const neg = num < 0n;
  const mag = neg ? -num : num;
  const q = mag / den;
  const rem = mag - q * den;
  const twice = rem << 1n;
  let r = q;
  if (twice > den || (twice === den && (q & 1n) === 1n)) r = q + 1n;
  return neg ? -r : r;
}

function binToNumber(bn: bigint, bits: int, drop64?: bigint): float {
  if (bn === 0n) return 0;
  if (bits >= 0 && bits <= 1022) {
    const v = Number(bn);
    if (Number.isFinite(v)) return v * INV_POW2[bits];
  }
  if (bits >= 64) {
    const d = drop64 !== undefined ? drop64 : drop64Big(bits);
    const top = Number(bn >> d);
    const absTop = top < 0 ? -top : top;
    if (absTop >= TWO_52 && Number.isFinite(absTop)) {
      return top * INV_2_64;
    }
    if (bits > 1022 && absTop < TWO_52) {
      const mid = Number(bn >> shiftBig(bits - 960));
      const absMid = mid < 0 ? -mid : mid;
      if (absMid >= TWO_52 && Number.isFinite(absMid)) {
        return mid * INV_POW2_960;
      }
    }
  }
  const neg = bn < 0n;
  const mag = neg ? -bn : bn;
  const bl = bitLength(mag);
  const shift = bl - 54;
  let mant: float;
  if (shift > 0) {
    mant = Number(mag >> shiftBig(shift));
  } else if (shift < 0) {
    mant = Number(mag) * (2 ** -shift);
  } else {
    mant = Number(mag);
  }
  const v = ldexp(mant, shift - bits);
  return neg ? -v : v;
}

function computeScaledDigits(mag: bigint, bits: int, d: int, e10: int): bigint {
  const p = d - 1 - e10;
  if (p >= 0) return shiftRightRoundHalfEven(mag * pow10(p), bits);
  return divRoundHalfEven(mag, pow10(-p) << shiftBig(bits));
}

function finishFormat(neg: boolean, exp10: int, scaled: bigint, d: int, forceScientific: boolean, keepTrailingZeros: boolean): string {
  let rawDigits = scaled.toString();
  if (keepTrailingZeros && rawDigits.length < d) rawDigits += '0'.repeat(d - rawDigits.length);
  else if (!keepTrailingZeros) rawDigits = rawDigits.replace(/0+$/, '') || '0';
  const sign = neg ? '-' : '';

  if (forceScientific || exp10 < -300 || exp10 >= 300) {
    const mant = rawDigits.length > 1 ? `${rawDigits[0]}.${rawDigits.slice(1)}` : rawDigits;
    return `${sign}${mant}e${exp10}`;
  }

  const dotPos = exp10 + 1;
  if (dotPos <= 0) return `${sign}0.${'0'.repeat(-dotPos)}${rawDigits}`;
  if (dotPos >= rawDigits.length) return `${sign}${rawDigits}${'0'.repeat(dotPos - rawDigits.length)}`;
  return `${sign}${rawDigits.slice(0, dotPos)}.${rawDigits.slice(dotPos)}`;
}

function formatFixed(bn: bigint, bits: int, sig: int, forceScientific: boolean, keepTrailingZeros: boolean = false): string {
  if (bn === 0n) return '0';
  const neg = bn < 0n;
  const mag = neg ? -bn : bn;
  const d = Math.max(1, sig | 0);

  const hiBound = pow10(d);
  const loBound = pow10(d - 1);

  const approx = binToNumber(bn, bits);
  if (approx !== 0 && Number.isFinite(approx)) {
    const exp10 = Math.floor(Math.log10(Math.abs(approx)));
    const scaled = computeScaledDigits(mag, bits, d, exp10);
    if (scaled >= loBound && scaled < hiBound) {
      return finishFormat(neg, exp10, scaled, d, forceScientific, keepTrailingZeros);
    }
  }

  const bl = bitLength(mag);
  let exp10 = Math.floor((bl - 1 - bits) * LOG10_2);
  let scaled = computeScaledDigits(mag, bits, d, exp10);
  if (scaled >= hiBound) {
    exp10 += 1;
    scaled = computeScaledDigits(mag, bits, d, exp10);
    if (scaled >= hiBound) {
      exp10 += 1;
      scaled = loBound;
    }
  } else if (scaled < loBound) {
    exp10 -= 1;
    scaled = computeScaledDigits(mag, bits, d, exp10);
    if (scaled >= hiBound) {
      exp10 += 1;
      scaled = loBound;
    }
  }

  return finishFormat(neg, exp10, scaled, d, forceScientific, keepTrailingZeros);
}

function mixedDouble(op: string): never {
  throw new TypeError(`${op}: expected Double`);
}

function doubleMulPow10(X: Double, e: int, out: Double): void {
  if (e === 0) { out.copy(X); return; }
  const idx = 308 + e;
  _p10D.hi = P10_HI[idx];
  _p10D.lo = P10_LO[idx];
  Double.mul(X, _p10D, out);
}

function combineDoubleChunks(out: Double): void {
  const n = _scanChunkCount;
  out.set(_scanChunks[0], 0.0);
  for (let i = 1; i < n; i++) {
    const len = i === n - 1 ? _scanLastLen : 15;
    Double.mulNumber(out, P10_HI[308 + len], out);
    Double.addNumber(out, _scanChunks[i], out);
  }
  const scale = _scanMag10 - _scanSig + 1;
  if (scale !== 0) doubleMulPow10(out, scale, out);
  if (_scanNeg) Double.neg(out, out);
}

function tryParseDoublePlain(s: string): Double | null {
  const kind = scanPlainDecimal(s, 29);
  if (kind === 2) return null;
  const out = new Double();
  if (kind === 1) return out.set(_scanNeg ? -0.0 : 0.0, 0.0);
  if (kind === 3) invalidNumber('Double.fromString', s);
  if (_scanMag10 < -325) return out.set(_scanNeg ? -0.0 : 0.0, 0.0);
  if (_scanMag10 > 309) {
    const inf = _scanNeg ? -Infinity : Infinity;
    return out.set(inf, 0.0);
  }
  const scale = _scanMag10 - _scanSig + 1;
  if (scale < -300 || scale > 300) return null;
  combineDoubleChunks(out);
  return out;
}

function formatDoubleFast(X: Double, d: int, forceScientific: boolean, keepTrailingZeros: boolean): string | null {
  if (d > 29) return null;
  const hi = X.hi;
  if (hi === 0.0 || !Number.isFinite(hi)) return null;
  const neg = hi < 0.0;
  _fmtD.hi = neg ? -hi : hi;
  _fmtD.lo = neg ? -X.lo : X.lo;
  let exp10 = floorLog10Double(_fmtD.hi, _fmtD.lo);
  if (exp10 < -290 || exp10 > 290) return null;
  const lead = d < 15 ? d : 15;
  doubleMulPow10(_fmtD, (lead - 1) - exp10, _fmtD);
  if (cmpDoublePow10(_fmtD.hi, _fmtD.lo, lead) >= 0) { Double.mulNumber(_fmtD, 0.1, _fmtD); exp10++; }
  else if (cmpDoublePow10(_fmtD.hi, _fmtD.lo, lead - 1) < 0) { Double.mulNumber(_fmtD, 10, _fmtD); exp10--; }
  let raw = '';
  let left = d;
  while (left > 0) {
    const width = left < 15 ? left : 15;
    if (raw.length > 0) Double.mulNumber(_fmtD, P10_HI[308 + width], _fmtD);
    let ip = extractFloor(_fmtD.hi, _fmtD.lo);
    Double.subNumber(_fmtD, ip, _fmtD);
    left -= width;
    if (left === 0) {
      const frac = _fmtD.hi + _fmtD.lo;
      const rounded = roundHalfEvenDigit(ip, frac);
      if (rounded.tie) return null;
      ip = rounded.value;
      if (ip >= P10_HI[308 + width]) {
        const carried = applyDigitCarry(raw + '9'.repeat(width), d, exp10);
        raw = carried.raw;
        exp10 = carried.exp10;
      } else {
        raw += padDigits(ip, width);
      }
    } else {
      raw += padDigits(ip, width);
    }
  }
  return assembleDecimal(neg, exp10, raw, d, forceScientific, keepTrailingZeros);
}

/** Exact round-half-even decimal/scientific formatter matching `jampary`. */
function formatDoubleValue(X: Double, digits: int | undefined, forceScientific: boolean): string {
  if (Number.isNaN(X.hi)) return 'NaN';
  if (!Number.isFinite(X.hi)) return X.hi > 0 ? 'Infinity' : '-Infinity';
  if (X.hi === 0.0 && X.lo === 0.0) return '0';
  const d = digits !== undefined ? Math.max(1, Math.min(34, digits | 0)) : (X.lo === 0.0 ? 16 : 31);
  const fast = formatDoubleFast(X, d, forceScientific, digits !== undefined);
  if (fast !== null) return fast;
  return formatLimbsExact(X.hi, X.lo, d, forceScientific, digits !== undefined);
}

// ============================================================================
// Double — Zero-allocation 106-bit IEEE-754 double-double (2 × f64, ~31.9 digits)
// ============================================================================

export class Double {
  /** Safe decimal digit budget for Mandelbrot reference orbits (leaves >= 20 guard bits). */
  static get MAX_ORBIT_DIGITS(): int { return 26; }
  /** Full decimal precision (~106 bits * log10(2)). */
  static get DIGITS(): int { return 31; }

  hi: float;
  lo: float;

  /** Monomorphic constructor: `new Double(hi = 0, lo = 0)`. */
  constructor(hi: float = 0.0, lo: float = 0.0) {
    this.hi = hi;
    this.lo = lo;
  }

  /* In-place mutators (zero-allocation helpers) */

  set(hi: float, lo: float = 0.0): this {
    this.hi = hi;
    this.lo = lo;
    return this;
  }

  copy(X: Double): this {
    if (!isDoubleValue(X)) mixedDouble('copy');
    this.hi = X.hi;
    this.lo = X.lo;
    return this;
  }

  clone(): Double {
    return new Double(this.hi, this.lo);
  }

  from(v: DoubleInput): this {
    Double.fromInto(v, this);
    return this;
  }

  /* Static factories & conversions */

  static clone(X: Double): Double {
    return new Double(X.hi, X.lo);
  }

  static fromNumber(x: float): Double {
    return new Double(x, 0.0);
  }

  static fromParts(hi: float, lo: float, out: Double = new Double()): Double {
    if (!Number.isFinite(hi)) return out.set(hi, Number.isNaN(hi) ? NaN : 0.0);
    const s = hi + lo;
    const e = Number.isFinite(s) ? lo - (s - hi) : 0.0;
    return out.set(s, e);
  }

  static fromSum(a: float, b: float, out: Double = new Double()): Double {
    twoSum(a, b, out);
    return out;
  }

  static fromMul(a: float, b: float, out: Double = new Double()): Double {
    twoProd(a, b, out);
    return out;
  }

  static fromSqr(a: float, out: Double = new Double()): Double {
    oneSqr(a, out);
    return out;
  }

  /** Exact binary conversion from fixed-point BigInt (`bn * 2^-bits`) to 106-bit Double. */
  static fromBigIntFixed(bn: bigint, bits: int, out: Double = new Double()): Double {
    const dst = out;
    if (bn === 0n) return dst.set(0.0, 0.0);
    const hi = bigIntFixedToF64(bn, bits);
    if (!Number.isFinite(hi) || hi === 0.0) return dst.set(hi, 0.0);
    if (!f64ToBigIntParts(hi)) return dst.set(hi, 0.0);
    const hiMant = _f64Mant;
    const hiDivex = _f64Divex;
    const maxDivex = bits > hiDivex ? bits : hiDivex;
    const vScaled = maxDivex > bits ? (bn << BigInt(maxDivex - bits)) : bn;
    const hiScaled = maxDivex > hiDivex ? (hiMant << BigInt(maxDivex - hiDivex)) : hiMant;
    const diff = vScaled - hiScaled;
    const lo = diff === 0n ? 0.0 : bigIntFixedToF64(diff, maxDivex);
    const s = hi + lo;
    return dst.set(s, Number.isFinite(s) ? lo - (s - hi) : 0.0);
  }

  /** Direct conversion from `{ bn, bits }`, `Double`, `[hi, lo]`, `number`, `bigint`, or `string`. */
  static fromFixed(v: DoubleInput, out: Double = new Double()): Double {
    Double.fromInto(v, out);
    return out;
  }

  /** Write `from(v)` into `out` (internal zero-alloc helper). */
  static fromInto(v: unknown, out: Double): Double {
    if (typeof v === 'number') return out.set(v, Number.isNaN(v) ? NaN : 0.0);
    if (typeof v === 'string') {
      const parsed = Double.fromString(v);
      return out.copy(parsed);
    }
    if (typeof v === 'bigint') return Double.fromBigIntFixed(v, 0, out);
    if (v instanceof Double) return out.copy(v);
    if (Array.isArray(v)) {
      return Double.fromParts(Number(v[0] ?? 0.0), Number(v[1] ?? 0.0), out);
    }
    if (v && typeof v === 'object') {
      const obj = v as Record<string, unknown>;
      if (typeof obj.bn === 'bigint' && typeof obj.bits === 'number') {
        return Double.fromBigIntFixed(obj.bn, obj.bits, out);
      }
      if (typeof obj.hi === 'number' && typeof obj.lo === 'number') {
        return Double.fromParts(obj.hi, obj.lo, out);
      }
      if (typeof obj.x0 === 'number' && typeof obj.x1 === 'number') {
        return Double.fromParts(obj.x0, obj.x1, out);
      }
    }
    const parsed = Double.fromString(String(v));
    return out.copy(parsed);
  }

  /** Coerce `bigint | Double | { bn, bits } | { hi, lo } | [hi, lo] | number | string` into a `Double`. */
  static from(v: DoubleInput): Double {
    const out = new Double();
    Double.fromInto(v, out);
    return out;
  }

  /** Parse decimal / scientific string into exact 106-bit Double (up to ~31.9 digits). */
  static fromString(s: string): Double {
    const trimmed = needsTrim(s) ? s.trim() : s;
    const special = parseSpecialFloat(trimmed);
    if (special !== null) {
      const dst = new Double();
      return Number.isNaN(special) ? dst.set(NaN, NaN) : dst.set(special, 0.0);
    }
    const fast = tryParseDoublePlain(trimmed);
    if (fast !== null) return fast;
    if (!isDecimalString(trimmed)) invalidNumber('Double.fromString', s);
    const dst = new Double();
    const parsed = parseDecimalToBigIntFixed(trimmed, 42);
    if (parsed.kind === 1) return dst.set(parsed.sign < 0 ? -0.0 : 0.0, 0.0);
    if (parsed.kind === 2) return dst.set(parsed.sign < 0 ? -Infinity : Infinity, 0.0);
    if (parsed.kind === 3) invalidNumber('Double.fromString', s);
    return Double.fromBigIntFixed(parsed.bn, parsed.bits, dst);
  }

  /* Conversions out & deep-zoom utilities */

  toNumber(): float {
    return this.hi + this.lo;
  }

  toParts(out: float[] = [0.0, 0.0]): float[] {
    out[0] = this.hi;
    out[1] = this.lo;
    return out;
  }

  /** Convert this 106-bit Double to binary fixed-point BigInt (`round(this * 2^bits)`). */
  toBigIntFixed(bits: int): bigint {
    let acc = 0n;
    if (f64ToBigIntParts(this.hi)) {
      const delta = bits - _f64Divex;
      acc += delta >= 0 ? (_f64Mant << BigInt(delta)) : shiftRightRoundHalfEven(_f64Mant, -delta);
    }
    if (f64ToBigIntParts(this.lo)) {
      const delta = bits - _f64Divex;
      acc += delta >= 0 ? (_f64Mant << BigInt(delta)) : shiftRightRoundHalfEven(_f64Mant, -delta);
    }
    return acc;
  }

  /** Split `this = m * 2^e` with `|m| in [0.5, 1)`. */
  frexp(out: FrexpParts = { m: 0.0, e: 0 }): FrexpParts {
    return frexpScalar(this.hi + this.lo, out);
  }

  /** Base-10 logarithm of `|this|` (zero allocation, returns `-Infinity` for 0). */
  log10Abs(): float {
    return log10AbsScalar(this.hi + this.lo);
  }

  /** `-log10(|this|)` snapped to nearest integer when within `1e-9` (zero allocation, null if zero). */
  negLog10Abs(): float | null {
    return negLog10AbsScalar(this.hi + this.lo);
  }

  /** Exact `(a - b) / (scaleM * 2^scaleE)` as f64 without catastrophic cancellation (zero allocation). */
  static deltaDivScale(a: Double, b: Double, scaleM: float, scaleE: int): float {
    const dh = a.hi - b.hi;
    const d = dh + (a.lo - b.lo);
    if (d === 0.0) return 0.0;
    return scalePow2(d / scaleM, -scaleE);
  }

  toScientific(digits?: int): string {
    return formatDoubleValue(this, digits, true);
  }

  toExponential(precision?: int): string {
    return formatDoubleValue(this, precision !== undefined ? precision + 1 : undefined, true);
  }

  toString(digits?: int): string {
    return formatDoubleValue(this, digits, false);
  }

  /* Significant-digit rounded ops */

  static roundToDigits(X: Double, _digits?: int): Double {
    return Double.clone(X);
  }

  static trimToDigits(X: Double, digits: int): Double {
    if (X.hi === 0.0 && X.lo === 0.0) return new Double(0.0, 0.0);
    return Double.fromString(X.toString(Math.max(2, Math.min(31, digits | 0))));
  }

  /* Zero-allocation static arithmetic (required `out`, return `out`) */

  /** AccurateDWPlusDW (Algorithm 6 from [1]): out <- X + Y. */
  static add(X: Double, Y: Double, out: Double): Double {
    const xh = X.hi, xl = X.lo, yh = Y.hi, yl = Y.lo;
    const sh = xh + yh;
    const sb = sh - xh;
    const sl = (yh - sb) + (xh - (sh - sb));
    const eh = xl + yl;
    const eb = eh - xl;
    const el = (yl - eb) + (xl - (eh - eb));
    let c = sl + eh;
    const vh = sh + c;
    const vl = c - (vh - sh);
    c = vl + el;
    const rh = vh + c;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? c - (rh - vh) : (Number.isNaN(rh) ? NaN : 0.0);
    return out;
  }

  /** AccurateDWPlusDW with negated Y: out <- X - Y. */
  static sub(X: Double, Y: Double, out: Double): Double {
    const xh = X.hi, xl = X.lo, yh = -Y.hi, yl = -Y.lo;
    const sh = xh + yh;
    const sb = sh - xh;
    const sl = (yh - sb) + (xh - (sh - sb));
    const eh = xl + yl;
    const eb = eh - xl;
    const el = (yl - eb) + (xl - (eh - eb));
    let c = sl + eh;
    const vh = sh + c;
    const vl = c - (vh - sh);
    c = vl + el;
    const rh = vh + c;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? c - (rh - vh) : (Number.isNaN(rh) ? NaN : 0.0);
    return out;
  }

  /** SloppyDWPlusDW (Algorithm 5 from [1], 11 FLOPs, rel err <= 3*u^2): out <- X + Y. */
  static fastAdd(X: Double, Y: Double, out: Double): Double {
    const xh = X.hi, yh = Y.hi;
    const sh = xh + yh;
    const sb = sh - xh;
    const sl = ((yh - sb) + (xh - (sh - sb))) + (X.lo + Y.lo);
    const rh = sh + sl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? sl - (rh - sh) : (Number.isNaN(rh) ? NaN : 0.0);
    return out;
  }

  /** SloppyDWPlusDW with negated Y: out <- X - Y. */
  static fastSub(X: Double, Y: Double, out: Double): Double {
    const xh = X.hi, nyh = -Y.hi;
    const sh = xh + nyh;
    const sb = sh - xh;
    const sl = ((nyh - sb) + (xh - (sh - sb))) + (X.lo - Y.lo);
    const rh = sh + sl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? sl - (rh - sh) : (Number.isNaN(rh) ? NaN : 0.0);
    return out;
  }

  /** DWTimesDW1 (Algorithm 10 from [1]): out <- X * Y. */
  static mul(X: Double, Y: Double, out: Double): Double {
    const xh = X.hi, xl = X.lo, yh = Y.hi, yl = Y.lo;
    const ph = xh * yh;
    if (!Number.isFinite(ph)) {
      out.hi = ph;
      out.lo = Number.isNaN(ph) ? NaN : 0.0;
      return out;
    }
    let t = SPLITTER * xh;
    const ah = t + (xh - t), al = xh - ah;
    t = SPLITTER * yh;
    const bh = t + (yh - t), bl = yh - bh;
    const pl = (((ah * bh - ph) + ah * bl + al * bh) + al * bl) + (xh * yl + xl * yh);
    const rh = ph + pl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? pl - (rh - ph) : 0.0;
    return out;
  }

  /** Dekker division (div2 from [3]): out <- X / Y. */
  static div(X: Double, Y: Double, out: Double): Double {
    const xh = X.hi, xl = X.lo, yh = Y.hi, yl = Y.lo;
    const s = xh / yh;
    if (!Number.isFinite(s)) {
      out.hi = s;
      out.lo = Number.isNaN(s) ? NaN : 0.0;
      return out;
    }
    let t = SPLITTER * s;
    const ah = t + (s - t), al = s - ah;
    t = SPLITTER * yh;
    const bh = t + (yh - t), bl = yh - bh;
    const th = s * yh;
    const tl = ((ah * bh - th) + ah * bl + al * bh) + al * bl;
    const e = ((((xh - th) - tl) + xl) - s * yl) / yh;
    const rh = s + e;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? e - (rh - s) : 0.0;
    return out;
  }

  /** DWPlusFP (Algorithm 4 from [1]): out <- X + f. */
  static addNumber(X: Double, f: float, out: Double): Double {
    const xh = X.hi;
    const sh = xh + f;
    const sb = sh - xh;
    const sl = ((f - sb) + (xh - (sh - sb))) + X.lo;
    const rh = sh + sl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? sl - (rh - sh) : (Number.isNaN(rh) ? NaN : 0.0);
    return out;
  }

  /** DWPlusFP with negated f: out <- X - f. */
  static subNumber(X: Double, f: float, out: Double): Double {
    const xh = X.hi, nf = -f;
    const sh = xh + nf;
    const sb = sh - xh;
    const sl = ((nf - sb) + (xh - (sh - sb))) + X.lo;
    const rh = sh + sl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? sl - (rh - sh) : (Number.isNaN(rh) ? NaN : 0.0);
    return out;
  }

  /** DWTimesFP1 (Algorithm 7 from [1]): out <- X * f. */
  static mulNumber(X: Double, f: float, out: Double): Double {
    const xh = X.hi;
    const ch = xh * f;
    if (!Number.isFinite(ch)) {
      out.hi = ch;
      out.lo = Number.isNaN(ch) ? NaN : 0.0;
      return out;
    }
    let t = SPLITTER * xh;
    const ah = t + (xh - t), al = xh - ah;
    t = SPLITTER * f;
    const bh = t + (f - t), bl = f - bh;
    const cLo = ((ah * bh - ch) + ah * bl + al * bh) + al * bl;
    let cl = X.lo * f;
    const th = ch + cl;
    const tl = cl - (th - ch);
    cl = tl + cLo;
    const rh = th + cl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? cl - (rh - th) : 0.0;
    return out;
  }

  /** DWDivFP1 (Algorithm 13 from [1]): out <- X / f. */
  static divNumber(X: Double, f: float, out: Double): Double {
    const xh = X.hi, xl = X.lo;
    const th = xh / f;
    if (!Number.isFinite(th)) {
      out.hi = th;
      out.lo = Number.isNaN(th) ? NaN : 0.0;
      return out;
    }
    let t = SPLITTER * th;
    const ah = t + (th - t), al = th - ah;
    t = SPLITTER * f;
    const bh = t + (f - t), bl = f - bh;
    const ph = th * f;
    const pl = ((ah * bh - ph) + ah * bl + al * bh) + al * bl;
    const dh = xh - ph;
    const db = dh - xh;
    const dl = (-ph - db) + (xh - (dh - db));
    const tl = (dh + (dl + (xl - pl))) / f;
    const rh = th + tl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? tl - (rh - th) : 0.0;
    return out;
  }

  /** Unary ops (required `out`, zero allocations). */
  static abs(X: Double, out: Double): Double {
    if (Number.isNaN(X.hi)) return out.set(NaN, NaN);
    if (X.hi < 0.0 || (X.hi === 0.0 && X.lo < 0.0)) {
      out.hi = -X.hi;
      out.lo = -X.lo;
    } else if (out !== X) {
      out.hi = X.hi === 0.0 ? 0.0 : X.hi;
      out.lo = X.lo === 0.0 ? 0.0 : X.lo;
    } else if (out.hi === 0.0) {
      out.hi = 0.0;
      out.lo = 0.0;
    }
    return out;
  }

  static sign(X: Double): int {
    if (Number.isNaN(X.hi)) return NaN;
    if (X.hi > 0.0 || (X.hi === 0.0 && X.lo > 0.0)) return 1;
    if (X.hi < 0.0 || (X.hi === 0.0 && X.lo < 0.0)) return -1;
    return 0;
  }

  static max(X: Double, Y: Double, out: Double): Double {
    if (Number.isNaN(X.hi) || Number.isNaN(Y.hi)) return out.set(NaN, NaN);
    const src = Double.cmp(X, Y) >= 0 ? X : Y;
    if (out !== src) { out.hi = src.hi; out.lo = src.lo; }
    return out;
  }

  static min(X: Double, Y: Double, out: Double): Double {
    if (Number.isNaN(X.hi) || Number.isNaN(Y.hi)) return out.set(NaN, NaN);
    const src = Double.cmp(X, Y) <= 0 ? X : Y;
    if (out !== src) { out.hi = src.hi; out.lo = src.lo; }
    return out;
  }

  static neg(X: Double, out: Double): Double {
    out.hi = -X.hi;
    out.lo = -X.lo;
    return out;
  }

  static inv(X: Double, out: Double): Double {
    const xh = X.hi;
    const s = 1.0 / xh;
    if (!Number.isFinite(s)) {
      out.hi = s;
      out.lo = Number.isNaN(s) ? NaN : 0.0;
      return out;
    }
    Double.mulNumber(X, s, _invTmp);
    const zl = (1.0 - _invTmp.hi - _invTmp.lo) / xh;
    const rh = s + zl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? zl - (rh - s) : 0.0;
    return out;
  }

  /** Specialized square out <- X^2 (1 Veltkamp split, zero allocations). */
  static sqr(X: Double, out: Double): Double {
    const xh = X.hi;
    const ph = xh * xh;
    if (!Number.isFinite(ph)) {
      out.hi = ph;
      out.lo = Number.isNaN(ph) ? NaN : 0.0;
      return out;
    }
    const t = SPLITTER * xh;
    const ah = t + (xh - t), al = xh - ah;
    const hl = al * ah;
    const c = xh * X.lo;
    const pl = (((ah * ah - ph) + hl + hl) + al * al) + (c + c);
    const rh = ph + pl;
    out.hi = rh;
    out.lo = Number.isFinite(rh) ? pl - (rh - ph) : 0.0;
    return out;
  }

  static sqrt(X: Double, out: Double): Double {
    const xh = X.hi, xl = X.lo;
    if (Number.isNaN(xh)) return out.set(NaN, NaN);
    if (xh === 0.0 && xl === 0.0) return out.set(xh, 0.0);
    if (xh < 0.0 || (xh === 0.0 && xl < 0.0)) return out.set(NaN, NaN);
    if (!Number.isFinite(xh)) return out.set(Infinity, 0.0);
    const s = Math.sqrt(xh);
    const t = SPLITTER * s;
    const ah = t + (s - t), al = s - ah;
    const th = s * s;
    const hl = al * ah;
    const tl = ((ah * ah - th) + hl + hl) + al * al;
    const e = (xh - th - tl + xl) * 0.5 / s;
    const rh = s + e;
    out.hi = rh;
    out.lo = e - (rh - s);
    return out;
  }

  /* Zero-allocation static transcendentals (required `out`, return `out`) */

  static sin(X: Double, out: Double): Double {
    realSin(doubleOps, X, out);
    return out;
  }

  static cos(X: Double, out: Double): Double {
    realCos(doubleOps, X, out);
    return out;
  }

  static log(X: Double, out: Double): Double {
    realLog(doubleOps, X, out);
    return out;
  }

  static ln(X: Double, out: Double): Double {
    realLog(doubleOps, X, out);
    return out;
  }

  static exp(X: Double, out: Double): Double {
    realExp(doubleOps, X, out);
    return out;
  }

  static pow(X: Double, Y: Double, out: Double): Double {
    realPow(doubleOps, X, Y, out);
    return out;
  }

  static pown(X: Double, n: int, out: Double): Double {
    integerPow(doubleOps, X, n, out);
    return out;
  }

  /**
   * Fused zero-allocation 106-bit complex Mandelbrot step:
   *   (zx + i*zy) <- (zx + i*zy)^2 + (cx + i*cy)
   * Splits zx.hi and zy.hi once each (2 Veltkamp splits instead of 4) and keeps
   * all intermediate EFT values in scalar registers.
   */
  static csqrAdd(zx: Double, zy: Double, cx: Double, cy: Double): void {
    const xh = zx.hi, xl = zx.lo, yh = zy.hi, yl = zy.lo;
    let t = SPLITTER * xh;
    const axh = t + (xh - t), axl = xh - axh;
    t = SPLITTER * yh;
    const ayh = t + (yh - t), ayl = yh - ayh;

    const x2h = xh * xh;
    const xhl = axl * axh;
    const x2l = (((axh * axh - x2h) + xhl + xhl) + axl * axl) + 2.0 * xh * xl;
    const xxh = x2h + x2l, xxl = x2l - (xxh - x2h);

    const y2h = yh * yh;
    const yhl = ayl * ayh;
    const y2l = (((ayh * ayh - y2h) + yhl + yhl) + ayl * ayl) + 2.0 * yh * yl;
    const yyh = y2h + y2l, yyl = y2l - (yyh - y2h);

    const xyh0 = xh * yh;
    const xyl0 = (((axh * ayh - xyh0) + axh * ayl + axl * ayh) + axl * ayl) + (xh * yl + xl * yh);
    const xyth = xyh0 + xyl0;
    const xyh = xyth * 2.0, xyl = (xyl0 - (xyth - xyh0)) * 2.0;

    let sh = xxh - yyh, sb = sh - xxh;
    let sl = ((-yyh - sb) + (xxh - (sh - sb))) + (xxl - yyl);
    let nxh = sh + sl, nxl = sl - (nxh - sh);
    sh = nxh + cx.hi; sb = sh - nxh;
    sl = ((cx.hi - sb) + (nxh - (sh - sb))) + (nxl + cx.lo);
    nxh = sh + sl; nxl = sl - (nxh - sh);

    sh = xyh + cy.hi; sb = sh - xyh;
    sl = ((cy.hi - sb) + (xyh - (sh - sb))) + (xyl + cy.lo);
    const nyh = sh + sl, nyl = sl - (nyh - sh);

    zx.hi = nxh; zx.lo = nxl;
    zy.hi = nyh; zy.lo = nyl;
  }

  /* Comparisons */

  static isZero(X: Double): boolean { return X.hi === 0.0 && X.lo === 0.0; }
  static isNaN(X: Double): boolean { return Number.isNaN(X.hi); }
  static isFinite(X: Double): boolean { return Number.isFinite(X.hi); }
  static cmp(X: Double, Y: Double): int {
    if (Number.isNaN(X.hi) || Number.isNaN(Y.hi)) return NaN;
    if (X.hi !== Y.hi) return X.hi < Y.hi ? -1 : 1;
    if (X.lo !== Y.lo) return X.lo < Y.lo ? -1 : 1;
    return 0;
  }
  static eq(X: Double, Y: Double): boolean { return X.hi === Y.hi && X.lo === Y.lo; }
  static ne(X: Double, Y: Double): boolean { return X.hi !== Y.hi || X.lo !== Y.lo; }
  static gt(X: Double, Y: Double): boolean { return X.hi > Y.hi || (X.hi === Y.hi && X.lo > Y.lo); }
  static lt(X: Double, Y: Double): boolean { return X.hi < Y.hi || (X.hi === Y.hi && X.lo < Y.lo); }
  static ge(X: Double, Y: Double): boolean { return X.hi > Y.hi || (X.hi === Y.hi && X.lo >= Y.lo); }
  static le(X: Double, Y: Double): boolean { return X.hi < Y.hi || (X.hi === Y.hi && X.lo <= Y.lo); }

  /* Frozen zero-allocation singleton constants */

  static get Zero(): Double { return _D_ZERO; }
  static get One(): Double { return _D_ONE; }
  static get Pi(): Double { return _D_PI; }
  static get E(): Double { return _D_E; }
  static get Log2(): Double {
    if (_D_LOG2 === undefined) {
      const ln2 = Double.fromString(LN2_DECIMAL);
      Object.freeze(ln2);
      _D_LOG2 = ln2;
    }
    return _D_LOG2;
  }
  static get Ln2(): Double { return Double.Log2; }

  /* Instance wrappers (all mutate `this` in-place and return `this`) */

  isZero(): boolean { return this.hi === 0.0 && this.lo === 0.0; }
  isNaN(): boolean { return Number.isNaN(this.hi); }
  isFinite(): boolean { return Number.isFinite(this.hi); }

  add(other: Double): this {
    if (!isDoubleValue(other)) mixedDouble('add');
    Double.add(this, other, this);
    return this;
  }
  sub(other: Double): this {
    if (!isDoubleValue(other)) mixedDouble('sub');
    Double.sub(this, other, this);
    return this;
  }
  fastAdd(other: Double): this {
    if (!isDoubleValue(other)) mixedDouble('fastAdd');
    Double.fastAdd(this, other, this);
    return this;
  }
  fastSub(other: Double): this {
    if (!isDoubleValue(other)) mixedDouble('fastSub');
    Double.fastSub(this, other, this);
    return this;
  }
  mul(other: Double): this {
    if (!isDoubleValue(other)) mixedDouble('mul');
    Double.mul(this, other, this);
    return this;
  }
  div(other: Double): this {
    if (!isDoubleValue(other)) mixedDouble('div');
    Double.div(this, other, this);
    return this;
  }
  addFrom(v: DoubleInput): this { Double.add(this, Double.from(v), this); return this; }
  subFrom(v: DoubleInput): this { Double.sub(this, Double.from(v), this); return this; }
  mulFrom(v: DoubleInput): this { Double.mul(this, Double.from(v), this); return this; }
  divFrom(v: DoubleInput): this { Double.div(this, Double.from(v), this); return this; }
  addNumber(f: float): this { Double.addNumber(this, f, this); return this; }
  subNumber(f: float): this { Double.subNumber(this, f, this); return this; }
  mulNumber(f: float): this { Double.mulNumber(this, f, this); return this; }
  divNumber(f: float): this { Double.divNumber(this, f, this); return this; }

  cmp(other: Double): int {
    if (!isDoubleValue(other)) mixedDouble('cmp');
    return Double.cmp(this, other);
  }
  eq(other: Double): boolean {
    if (!isDoubleValue(other)) mixedDouble('eq');
    return Double.eq(this, other);
  }
  ne(other: Double): boolean {
    if (!isDoubleValue(other)) mixedDouble('ne');
    return Double.ne(this, other);
  }
  gt(other: Double): boolean {
    if (!isDoubleValue(other)) mixedDouble('gt');
    return Double.gt(this, other);
  }
  lt(other: Double): boolean {
    if (!isDoubleValue(other)) mixedDouble('lt');
    return Double.lt(this, other);
  }
  ge(other: Double): boolean {
    if (!isDoubleValue(other)) mixedDouble('ge');
    return Double.ge(this, other);
  }
  le(other: Double): boolean {
    if (!isDoubleValue(other)) mixedDouble('le');
    return Double.le(this, other);
  }

  abs(): this { Double.abs(this, this); return this; }
  sign(): int { return Double.sign(this); }
  max(y: Double): this {
    if (!isDoubleValue(y)) mixedDouble('max');
    Double.max(this, y, this);
    return this;
  }
  min(y: Double): this {
    if (!isDoubleValue(y)) mixedDouble('min');
    Double.min(this, y, this);
    return this;
  }
  neg(): this { Double.neg(this, this); return this; }
  inv(): this { Double.inv(this, this); return this; }
  sqr(): this { Double.sqr(this, this); return this; }
  sqrt(): this { Double.sqrt(this, this); return this; }
  sin(): this { realSin(doubleOps, this, this); return this; }
  cos(): this { realCos(doubleOps, this, this); return this; }
  log(): this { realLog(doubleOps, this, this); return this; }
  ln(): this { realLog(doubleOps, this, this); return this; }
  exp(): this { realExp(doubleOps, this, this); return this; }
  pow(expn: Double): this {
    if (!isDoubleValue(expn)) mixedDouble('pow');
    realPow(doubleOps, this, expn, this);
    return this;
  }
  pown(n: int): this {
    integerPow(doubleOps, this, n, this);
    return this;
  }
}

/** Frozen zero-allocation singleton Double constants. */
const _D_ZERO = Object.freeze(new Double(0.0, 0.0));
const _D_ONE = Object.freeze(new Double(1.0, 0.0));
const _D_PI = Object.freeze(new Double(3.141592653589793, 1.2246467991473532e-16));
const _D_E = Object.freeze(new Double(2.718281828459045, 1.4456468917292502e-16));
let _D_LOG2: Double | undefined;

/** Preallocated scratch Double for `inv`. */
const _invTmp = new Double();

let _p10D: Double;
let _fmtD: Double;

function initPow10(): void {
  _p10D = new Double();
  _fmtD = new Double();
  const dTmp = new Double(1.0, 0.0);
  const dBase = new Double(10.0, 0.0);
  const dOne = new Double(1.0, 0.0);
  const dInv = new Double();
  P10_HI[308] = 1.0; P10_LO[308] = 0.0;
  for (let e = 1; e <= 308; e++) {
    Double.mul(dTmp, dBase, dTmp);
    P10_HI[308 + e] = dTmp.hi; P10_LO[308 + e] = dTmp.lo;
    Double.div(dOne, dTmp, dInv);
    P10_HI[308 - e] = dInv.hi; P10_LO[308 - e] = dInv.lo;
  }
}

initPow10();

function scalePow2(x: float, k: int): float {
  if (x === 0.0 || k === 0 || !Number.isFinite(x)) return x;
  let v = x;
  let e = k;
  while (e > 1000) { v *= 2 ** 1000; e -= 1000; }
  while (e < -1000) { v *= 2 ** -1000; e += 1000; }
  return v * (2 ** e);
}

function asSafeIntFromNumber(n: float): int | null {
  if (!Number.isFinite(n) || !Number.isInteger(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) return null;
  return n;
}

interface RealOps<T> {
  alloc(): T;
  copy(src: T, dst: T): void;
  setNumber(dst: T, n: float): void;
  toNumber(x: T): float;
  add(a: T, b: T, out: T): void;
  sub(a: T, b: T, out: T): void;
  mul(a: T, b: T, out: T): void;
  div(a: T, b: T, out: T): void;
  sqr(a: T, out: T): void;
  addNumber(a: T, f: float, out: T): void;
  subNumber(a: T, f: float, out: T): void;
  mulNumber(a: T, f: float, out: T): void;
  divNumber(a: T, f: float, out: T): void;
  abs(a: T, out: T): void;
  neg(a: T, out: T): void;
  cmp(a: T, b: T): int;
  isZero(a: T): boolean;
  isNeg(a: T): boolean;
  isFinite(a: T): boolean;
  isNaN(a: T): boolean;
  mulPow2(a: T, k: int, out: T): void;
  frexp(a: T, out: FrexpParts): FrexpParts;
  log2(): T;
  pi(): T;
  one(): T;
  precisionBits(x: T): int;
  setNaN(out: T): void;
  setInf(out: T, sign: int): void;
  roundToInt(x: T): float;
  asSafeInt(x: T): int | null;
}

const INV_LN2 = Math.LOG2E;
const INV_HALF_PI = 2.0 / Math.PI;

/** 183-bit 4-limb Cody-Waite split of ln(2) (41+41+41+53 bits; exact float64 product for |n| <= 4096). */
const LN2_CW0: float = 0.6931471805601177;
const LN2_CW1: float = -1.7239444525610826e-13;
const LN2_CW2: float = -4.0086561055199505e-26;
const LN2_CW3: float = -2.193143648751616e-39;

interface OpsCache<T> {
  bits: int;
  expS: int;
  expInvF: T[];       // 1/k! for k = 1..K_exp
  cosS: int;
  cosInvEven: T[];    // 1/(2k)! for k = 1..K_cos
  sinM: int;
  invPow3: T;         // 1 / 3^sinM
  sinInvOdd: T[];     // 1/(2k+1)! for k = 0..K_sin
  halfPi: T;
  quarterPi: T;
  twoThirds: T;
  t0: T; t1: T; t2: T; t3: T; t4: T;
}

const _opsCache = new WeakMap<RealOps<any>, OpsCache<any>>();

function getOpsCache<T>(ops: RealOps<T>, X: T): OpsCache<T> {
  let c = _opsCache.get(ops) as OpsCache<T> | undefined;
  if (c !== undefined) return c;
  const bits = ops.precisionBits(X);
  const one = ops.one();

  // exp(u) - 1 = u * sum_{k=1}^K u^{k-1} / k!  with |u| <= ln2 / 2^(expS+1)
  const expS = bits <= 106 ? 6 : 8;
  const expMinBits = expS + 1;
  const expInvF: T[] = [];
  const kTmp = ops.alloc();
  const cur = ops.alloc();
  ops.copy(one, cur);
  let logFact = 0;
  for (let k = 1; ; k++) {
    if (k > 1) {
      ops.setNumber(kTmp, k);
      ops.div(cur, kTmp, cur);
      logFact += Math.log2(k);
    }
    const entry = ops.alloc();
    ops.copy(cur, entry);
    expInvF.push(entry);
    if (k * expMinBits + logFact >= bits + 12) break;
  }

  // 1 - cos(u) = u^2 * sum_{k=1}^K (-u^2)^{k-1} / (2k)!  with |u| <= (pi/4) / 2^cosS
  const cosS = bits <= 106 ? 5 : 6;
  const cosMinBits = 2 * cosS;
  const cosInvEven: T[] = [];
  ops.copy(one, cur);
  logFact = 0;
  for (let k = 1; ; k++) {
    ops.setNumber(kTmp, (2 * k - 1) * (2 * k));
    ops.div(cur, kTmp, cur);
    logFact += Math.log2((2 * k - 1) * (2 * k));
    const entry = ops.alloc();
    ops.copy(cur, entry);
    cosInvEven.push(entry);
    if (k * cosMinBits + logFact >= bits + 12) break;
  }

  // sin(u) = u * sum_{k=0}^K (-u^2)^k / (2k+1)!  with |u| <= (pi/4) / 3^sinM
  const sinM = bits <= 106 ? 3 : 4;
  const pow3 = Math.pow(3, sinM);
  const invPow3 = ops.alloc();
  ops.setNumber(kTmp, pow3);
  ops.div(one, kTmp, invPow3);
  const sinMinBits = Math.floor(sinM * 3.1699); // log2(9^sinM)
  const sinInvOdd: T[] = [];
  ops.copy(one, cur);
  logFact = 0;
  for (let k = 0; ; k++) {
    if (k > 0) {
      ops.setNumber(kTmp, (2 * k) * (2 * k + 1));
      ops.div(cur, kTmp, cur);
      logFact += Math.log2((2 * k) * (2 * k + 1));
    }
    const entry = ops.alloc();
    ops.copy(cur, entry);
    sinInvOdd.push(entry);
    if (k * sinMinBits + logFact >= bits + 12) break;
  }

  const halfPi = ops.alloc();
  ops.mulPow2(ops.pi(), -1, halfPi);
  const quarterPi = ops.alloc();
  ops.mulPow2(ops.pi(), -2, quarterPi);

  const twoThirds = ops.alloc();
  ops.setNumber(kTmp, 3);
  ops.div(one, kTmp, twoThirds);
  ops.mulPow2(twoThirds, 1, twoThirds);

  c = {
    bits,
    expS, expInvF,
    cosS, cosInvEven,
    sinM, invPow3, sinInvOdd,
    halfPi, quarterPi, twoThirds,
    t0: ops.alloc(), t1: ops.alloc(), t2: ops.alloc(), t3: ops.alloc(), t4: ops.alloc(),
  };
  _opsCache.set(ops, c);
  return c;
}

/** exp(x) via range reduction `x = n ln2 + r`, halving `u = r * 2^-s`, zero-div Horner `expm1`, and `s` doublings `y <- 2y + y^2`. */
function realExp<T>(ops: RealOps<T>, X: T, out: T): void {
  if (ops.isNaN(X)) { ops.setNaN(out); return; }
  if (!ops.isFinite(X)) {
    if (ops.isNeg(X)) ops.setNumber(out, 0);
    else ops.setInf(out, 1);
    return;
  }
  if (ops.isZero(X)) { ops.copy(ops.one(), out); return; }

  const xf = ops.toNumber(X);
  if (xf > 709.7827128933841) { ops.setInf(out, 1); return; }
  if (xf < -745.1332191019412) { ops.setNumber(out, 0); return; }

  const c = getOpsCache(ops, X);
  const r = c.t0;
  const u = c.t1;
  const sum = c.t2;
  const tmp = c.t3;

  const n = Math.round(xf * INV_LN2);
  if (n !== 0) {
    ops.subNumber(X, n * LN2_CW0, r);
    ops.subNumber(r, n * LN2_CW1, r);
    ops.subNumber(r, n * LN2_CW2 + n * LN2_CW3, r);
  } else {
    ops.copy(X, r);
  }

  // Halve r by expS bits so |u| <= 2^-(expS+1), evaluate y = expm1(u) via zero-div Horner.
  const s = c.expS;
  ops.mulPow2(r, -s, u);
  const invF = c.expInvF;
  const K = invF.length - 1;
  ops.copy(invF[K], sum);
  for (let k = K - 1; k >= 0; k--) {
    ops.mul(sum, u, sum);
    ops.add(sum, invF[k], sum);
  }
  ops.mul(sum, u, sum); // sum = expm1(u)

  // Double s times: expm1(2t) = 2*y + y^2 (preserves all bits without 1+y cancellation).
  for (let i = 0; i < s; i++) {
    ops.sqr(sum, tmp);
    ops.mulPow2(sum, 1, sum);
    ops.add(sum, tmp, sum);
  }
  ops.add(sum, ops.one(), sum);
  ops.mulPow2(sum, n, out);
}

/** Natural log via exact binary exponent scaling + 53-bit seed + quintic Halley `r = (x - e^y)/(x + e^y)`, `y += 2r + (2/3)r^3`. */
function realLog<T>(ops: RealOps<T>, X: T, out: T): void {
  if (ops.isNaN(X)) { ops.setNaN(out); return; }
  if (ops.isZero(X) || ops.isNeg(X)) {
    if (ops.isZero(X)) ops.setInf(out, -1);
    else ops.setNaN(out);
    return;
  }
  if (!ops.isFinite(X)) { ops.setInf(out, 1); return; }

  const c = getOpsCache(ops, X);
  // Keep own locals because realExp uses c.t0..c.t3.
  const xCopy = ops.alloc();
  const y = ops.alloc();
  const ey = ops.alloc();
  const num = ops.alloc();
  const den = ops.alloc();
  const r = ops.alloc();
  const r2 = ops.alloc();

  const xf0 = ops.toNumber(X);
  let kExp = 0;
  if (xf0 >= 0.75 && xf0 <= 1.5) {
    ops.copy(X, xCopy);
  } else {
    ops.frexp(X, _frexpTmp);
    kExp = _frexpTmp.m < Math.SQRT1_2 ? _frexpTmp.e - 1 : _frexpTmp.e;
    ops.mulPow2(X, -kExp, xCopy);
  }

  const xf = ops.toNumber(xCopy);
  let seed: float;
  if (Math.abs(xf - 1.0) < 1e-4) {
    // Preserve full 53 significant bits near x = 1.
    ops.sub(xCopy, ops.one(), num);
    seed = Math.log1p(ops.toNumber(num));
  } else {
    seed = Math.log(xf);
  }
  ops.setNumber(y, Number.isFinite(seed) ? seed : 0.0);

  // Quintic step: 52 bits -> ~260 bits in 1 step.
  const maxSteps = c.bits <= 240 ? 2 : Math.ceil(Math.log(c.bits / 50) / Math.log(5)) + 1;
  for (let i = 0; i < maxSteps; i++) {
    realExp(ops, y, ey);
    ops.sub(xCopy, ey, num);
    ops.add(xCopy, ey, den);
    ops.div(num, den, r);
    const rf = Math.abs(ops.toNumber(r));
    // y += 2*r + (2/3)*r^3
    ops.mulPow2(r, 1, num);
    if (rf > 1e-22) {
      ops.sqr(r, r2);
      ops.mul(r2, r, r2);
      ops.mul(r2, c.twoThirds, r2);
      ops.add(num, r2, num);
    }
    ops.add(y, num, y);
    if (c.bits <= 220 && rf < 1e-14) break;
    if (rf === 0.0) break;
  }

  if (kExp !== 0) {
    ops.addNumber(y, kExp * LN2_CW2 + kExp * LN2_CW3, y);
    ops.addNumber(y, kExp * LN2_CW1, y);
    ops.addNumber(y, kExp * LN2_CW0, out);
  } else {
    ops.copy(y, out);
  }
}

function integerPow<T>(ops: RealOps<T>, base: T, exp: int, out: T): void {
  if (ops.isNaN(base)) { ops.setNaN(out); return; }
  if (exp === 0) { ops.copy(ops.one(), out); return; }
  let n = exp;
  const result = ops.alloc();
  const b = ops.alloc();
  ops.copy(ops.one(), result);
  ops.copy(base, b);
  if (n < 0) n = -n;
  while (n > 0) {
    if (n & 1) ops.mul(result, b, result);
    n = Math.floor(n / 2);
    if (n > 0) ops.sqr(b, b);
  }
  if (exp < 0) ops.div(ops.one(), result, out);
  else ops.copy(result, out);
}

/** x^y. Integer exponents use binary powering; otherwise `exp(y log x)`. */
function realPow<T>(ops: RealOps<T>, X: T, Y: T, out: T): void {
  if (ops.isZero(Y)) { ops.copy(ops.one(), out); return; }
  if (ops.isNaN(X) || ops.isNaN(Y)) { ops.setNaN(out); return; }

  const yInt = ops.asSafeInt(Y);
  if (yInt !== null) {
    integerPow(ops, X, yInt, out);
    return;
  }

  if (ops.isZero(X)) {
    if (ops.isNeg(Y)) ops.setInf(out, 1);
    else ops.setNumber(out, 0);
    return;
  }

  if (!ops.isFinite(Y)) {
    const absX = ops.alloc();
    ops.abs(X, absX);
    const cmp1 = ops.cmp(absX, ops.one());
    if (cmp1 === 0) { ops.copy(ops.one(), out); return; }
    const gt1 = cmp1 > 0;
    const posY = !ops.isNeg(Y);
    if (gt1 === posY) ops.setInf(out, 1);
    else ops.setNumber(out, 0);
    return;
  }

  if (!ops.isFinite(X)) {
    if (ops.isNeg(X)) { ops.setNaN(out); return; }
    if (ops.isNeg(Y)) ops.setNumber(out, 0);
    else ops.setInf(out, 1);
    return;
  }

  if (ops.isNeg(X)) {
    ops.setNaN(out);
    return;
  }

  const lg = ops.alloc();
  const prod = ops.alloc();
  realLog(ops, X, lg);
  ops.mul(Y, lg, prod);
  realExp(ops, prod, out);
}

function evalCosReduced<T>(ops: RealOps<T>, c: OpsCache<T>, r: T, out: T): void {
  const u = c.t1;
  const u2 = c.t2;
  const v = c.t3;
  const tmp = c.t4;

  // Halve by cosS bits, evaluate v = 1 - cos(u) = u^2 * sum_{k=1}^K (-u^2)^{k-1}/(2k)!.
  ops.mulPow2(r, -c.cosS, u);
  ops.sqr(u, u2);
  const invE = c.cosInvEven;
  const K = invE.length - 1;
  ops.copy(invE[K], v);
  for (let k = K - 1; k >= 0; k--) {
    ops.mul(v, u2, v);
    ops.sub(invE[k], v, v);
  }
  ops.mul(v, u2, v); // v = 1 - cos(u)

  // Double cosS times: v(2t) = 4v - 2v^2.
  for (let i = 0; i < c.cosS; i++) {
    ops.sqr(v, tmp);
    ops.mulPow2(tmp, 1, tmp);
    ops.mulPow2(v, 2, v);
    ops.sub(v, tmp, v);
  }
  ops.sub(ops.one(), v, out);
}

function evalSinReduced<T>(ops: RealOps<T>, c: OpsCache<T>, r: T, out: T): void {
  const u = c.t1;
  const u2 = c.t2;
  const s = c.t3;
  const tmp = c.t4;

  // Divide by 3^sinM, evaluate sin(u) = u * sum_{k=0}^K (-u^2)^k/(2k+1)!.
  ops.mul(r, c.invPow3, u);
  ops.sqr(u, u2);
  const invO = c.sinInvOdd;
  const K = invO.length - 1;
  ops.copy(invO[K], s);
  for (let k = K - 1; k >= 0; k--) {
    ops.mul(s, u2, s);
    ops.sub(invO[k], s, s);
  }
  ops.mul(s, u, s);

  // Triple sinM times: sin(3t) = 3s - 4s^3.
  for (let i = 0; i < c.sinM; i++) {
    ops.sqr(s, tmp);
    ops.mul(tmp, s, tmp);
    ops.mulPow2(tmp, 2, tmp);
    ops.mulNumber(s, 3.0, s);
    ops.sub(s, tmp, s);
  }
  ops.copy(s, out);
}

function trigCore<T>(ops: RealOps<T>, X: T, out: T, wantCos: boolean): void {
  if (ops.isNaN(X) || !ops.isFinite(X)) { ops.setNaN(out); return; }
  if (ops.isZero(X)) {
    if (wantCos) ops.copy(ops.one(), out);
    else ops.setNumber(out, 0);
    return;
  }

  const c = getOpsCache(ops, X);
  const r = c.t0;
  const tmp = c.t4;

  // Reduce modulo pi/2: x = q*(pi/2) + r with |r| <= pi/4.
  const xf = ops.toNumber(X);
  let q: float;
  if (Math.abs(xf) < 1e13) {
    q = Math.round(xf * INV_HALF_PI);
  } else {
    ops.div(X, c.halfPi, tmp);
    q = ops.roundToInt(tmp);
  }
  if (q !== 0) {
    ops.mulNumber(c.halfPi, q, tmp);
    ops.sub(X, tmp, r);
  } else {
    ops.copy(X, r);
  }
  // Fine adjustment in case xf rounding landed just outside [-pi/4, pi/4].
  while (ops.cmp(r, c.quarterPi) > 0) { ops.sub(r, c.halfPi, r); q += 1; }
  ops.neg(c.quarterPi, tmp);
  while (ops.cmp(r, tmp) < 0) { ops.add(r, c.halfPi, r); q -= 1; }

  const quad = ((q % 4) + 4) & 3;
  const eff = wantCos ? ((quad + 1) & 3) : quad;
  if ((eff & 1) !== 0) {
    evalCosReduced(ops, c, r, out);
  } else {
    evalSinReduced(ops, c, r, out);
  }
  if ((eff & 2) !== 0) ops.neg(out, out);
}

function realSin<T>(ops: RealOps<T>, X: T, out: T): void {
  trigCore(ops, X, out, false);
}

function realCos<T>(ops: RealOps<T>, X: T, out: T): void {
  trigCore(ops, X, out, true);
}

const doubleOps: RealOps<Double> = {
  alloc: () => new Double(),
  copy: (src, dst) => { dst.copy(src); },
  setNumber: (dst, n) => { dst.set(n, 0.0); },
  toNumber: (x) => x.hi + x.lo,
  add: (a, b, out) => { Double.add(a, b, out); },
  sub: (a, b, out) => { Double.sub(a, b, out); },
  mul: (a, b, out) => { Double.mul(a, b, out); },
  div: (a, b, out) => { Double.div(a, b, out); },
  sqr: (a, out) => { Double.sqr(a, out); },
  addNumber: (a, f, out) => { Double.addNumber(a, f, out); },
  subNumber: (a, f, out) => { Double.subNumber(a, f, out); },
  mulNumber: (a, f, out) => { Double.mulNumber(a, f, out); },
  divNumber: (a, f, out) => { Double.divNumber(a, f, out); },
  abs: (a, out) => { Double.abs(a, out); },
  neg: (a, out) => { Double.neg(a, out); },
  cmp: Double.cmp,
  isZero: Double.isZero,
  isNeg: (x) => x.hi < 0.0 || (x.hi === 0.0 && x.lo < 0.0),
  isFinite: (x) => Number.isFinite(x.hi),
  isNaN: (x) => Number.isNaN(x.hi),
  mulPow2: (a, k, out) => {
    const hi = scalePow2(a.hi, k);
    out.hi = hi;
    out.lo = Number.isFinite(hi) ? scalePow2(a.lo, k) : (Number.isNaN(hi) ? NaN : 0.0);
  },
  frexp: (a, out) => frexpScalar(a.hi, out),
  log2: () => Double.Log2,
  pi: () => Double.Pi,
  one: () => Double.One,
  precisionBits: () => 106,
  setNaN: (out) => { out.set(NaN, NaN); },
  setInf: (out, sign) => { const v = sign < 0 ? -Infinity : Infinity; out.set(v, 0.0); },
  roundToInt: (x) => Math.round(x.hi + x.lo),
  asSafeInt: (x) => {
    if (x.lo !== 0.0) {
      const approx = Math.round(x.hi + x.lo);
      const n = asSafeIntFromNumber(approx);
      if (n === null) return null;
      return x.hi + x.lo === n && (x.hi - n) + x.lo === 0.0 ? n : null;
    }
    return asSafeIntFromNumber(x.hi);
  },
};

function destOf(out?: Double): Double {
  return out !== undefined ? out : new Double();
}

// ============================================================================
// Free functions (allocate a new Double and leave inputs unchanged unless `out` is provided)
// ============================================================================

export function clone(x: Double): Double {
  if (!isDoubleValue(x)) mixedDouble('clone');
  return new Double(x.hi, x.lo);
}

export function add(a: Double, b: Double, out?: Double): Double {
  if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble('add');
  return Double.add(a, b, destOf(out));
}

export function sub(a: Double, b: Double, out?: Double): Double {
  if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble('sub');
  return Double.sub(a, b, destOf(out));
}

export function mul(a: Double, b: Double, out?: Double): Double {
  if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble('mul');
  return Double.mul(a, b, destOf(out));
}

export function div(a: Double, b: Double, out?: Double): Double {
  if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble('div');
  return Double.div(a, b, destOf(out));
}

export function abs(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('abs');
  return Double.abs(a, destOf(out));
}

export function neg(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('neg');
  return Double.neg(a, destOf(out));
}

export function inv(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('inv');
  return Double.inv(a, destOf(out));
}

export function sqr(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('sqr');
  return Double.sqr(a, destOf(out));
}

export function sqrt(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('sqrt');
  return Double.sqrt(a, destOf(out));
}

export function cmp(a: Double, b: Double): int {
  if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble('cmp');
  return Double.cmp(a, b);
}

/** Allocate `sin(a)`, or write into `out` when provided. */
export function sin(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('sin');
  const dst = destOf(out);
  realSin(doubleOps, a, dst);
  return dst;
}

/** Allocate `cos(a)`, or write into `out` when provided. */
export function cos(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('cos');
  const dst = destOf(out);
  realCos(doubleOps, a, dst);
  return dst;
}

/** Allocate `log(a)`, or write into `out` when provided. */
export function log(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('log');
  const dst = destOf(out);
  realLog(doubleOps, a, dst);
  return dst;
}

/** Alias of `log(a)`. */
export function ln(a: Double, out?: Double): Double {
  return log(a, out);
}

/** Allocate `exp(a)`, or write into `out` when provided. */
export function exp(a: Double, out?: Double): Double {
  if (!isDoubleValue(a)) mixedDouble('exp');
  const dst = destOf(out);
  realExp(doubleOps, a, dst);
  return dst;
}

/** Allocate `a^b`, or write into `out` when provided. */
export function pow(a: Double, b: Double, out?: Double): Double {
  if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble('pow');
  const dst = destOf(out);
  realPow(doubleOps, a, b, dst);
  return dst;
}

export function Pi(): Double { return Double.clone(Double.Pi); }
export function E(): Double { return Double.clone(Double.E); }
export function Ln2(): Double { return Double.clone(Double.Log2); }

export default Double;
