"use strict";
var DoubleJS = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/double.ts
  var double_exports = {};
  __export(double_exports, {
    Double: () => Double,
    E: () => E,
    Ln2: () => Ln2,
    Pi: () => Pi,
    abs: () => abs,
    add: () => add,
    clone: () => clone,
    cmp: () => cmp,
    cos: () => cos,
    default: () => double_default,
    div: () => div,
    exp: () => exp,
    inv: () => inv,
    ln: () => ln,
    log: () => log,
    mul: () => mul,
    neg: () => neg,
    pow: () => pow,
    sin: () => sin,
    sqr: () => sqr,
    sqrt: () => sqrt,
    sub: () => sub
  });
  function parseSpecialFloat(s) {
    const t = s.trim();
    if (t === "NaN" || t === "+NaN" || t === "-NaN") return NaN;
    if (t === "Infinity" || t === "+Infinity") return Infinity;
    if (t === "-Infinity") return -Infinity;
    return null;
  }
  var DECIMAL_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
  function isDecimalString(s) {
    return DECIMAL_RE.test(s.trim());
  }
  function invalidNumber(kind, str) {
    throw new Error(`${kind}: invalid number "${str}"`);
  }
  function isDoubleValue(x) {
    return x != null && typeof x.hi === "number" && typeof x.lo === "number";
  }
  var SPLITTER = 134217729;
  var LN2_DECIMAL = "0.693147180559945309417232121458176568075500134360255254120680009493393621969694715605863326996418687542";
  var LOG10_2 = Math.LOG10E * Math.LN2;
  var LOG2_10 = Math.LOG2E * Math.LN10;
  var _f64Buf = new ArrayBuffer(8);
  var _f64View = new Float64Array(_f64Buf);
  var _u32View = new Uint32Array(_f64Buf);
  var _isLittleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  var _hiWordIdx = _isLittleEndian ? 1 : 0;
  var _loWordIdx = 1 - _hiWordIdx;
  var _frexpTmp = { m: 0, e: 0 };
  var _hexLeadBits = {
    "0": 0,
    "1": 1,
    "2": 2,
    "3": 2,
    "4": 3,
    "5": 3,
    "6": 3,
    "7": 3,
    "8": 4,
    "9": 4,
    a: 4,
    b: 4,
    c: 4,
    d: 4,
    e: 4,
    f: 4
  };
  function bigIntBitLength(mag) {
    if (mag === 0n) return 0;
    const hex = mag.toString(16);
    return (hex.length - 1 << 2) + _hexLeadBits[hex[0]];
  }
  function bigIntFixedToF64(value, fracBits) {
    if (value === 0n) return 0;
    const neg2 = value < 0n;
    const mag = neg2 ? -value : value;
    const bl = bigIntBitLength(mag);
    const drop = bl > 53 ? bl - 53 : 0;
    const sig = drop > 0 ? shiftRightRoundHalfEven(mag, drop) : mag;
    const exp2 = drop - fracBits;
    const scaled = scalePow2(Number(sig), exp2);
    return neg2 ? -scaled : scaled;
  }
  var _f64Mant = 0n;
  var _f64Divex = 0;
  function f64ToBigIntParts(v) {
    if (!Number.isFinite(v) || v === 0) return false;
    _f64View[0] = v;
    const hi32 = _u32View[_hiWordIdx];
    const lo32 = _u32View[_loWordIdx];
    const expBits = hi32 >>> 20 & 2047;
    const sign = hi32 >>> 31 ? -1n : 1n;
    if (expBits === 0) {
      _f64Mant = sign * (BigInt(hi32 & 1048575) << 32n | BigInt(lo32));
      _f64Divex = 1074;
      return true;
    }
    const exp2 = expBits - 1023;
    _f64Mant = sign * (BigInt(hi32 & 1048575 | 1048576) << 32n | BigInt(lo32));
    _f64Divex = 52 - exp2;
    return true;
  }
  function frexpScalar(v, out) {
    if (v === 0 || !Number.isFinite(v)) {
      out.m = 0;
      out.e = 0;
      return out;
    }
    const neg2 = v < 0;
    const a = neg2 ? -v : v;
    let e = Math.floor(Math.log2(a)) + 1;
    let m = scalePow2(a, -e);
    if (m >= 1) {
      m *= 0.5;
      e += 1;
    } else if (m < 0.5) {
      m *= 2;
      e -= 1;
    }
    out.m = neg2 ? -m : m;
    out.e = e;
    return out;
  }
  function log10AbsScalar(v) {
    const a = Math.abs(v);
    if (!(a > 0)) return -Infinity;
    frexpScalar(a, _frexpTmp);
    return (Math.log2(_frexpTmp.m) + _frexpTmp.e) * LOG10_2;
  }
  function negLog10AbsScalar(v) {
    const lg = -log10AbsScalar(v);
    if (!Number.isFinite(lg)) return null;
    const nearest = Math.round(lg);
    return Math.abs(lg - nearest) < 1e-9 ? nearest : lg;
  }
  function limbsToExactBigInt(x0, x1) {
    const m0 = f64ToBigIntParts(x0) ? _f64Mant : 0n, d0 = _f64Divex;
    const m1 = f64ToBigIntParts(x1) ? _f64Mant : 0n, d1 = _f64Divex;
    let bits = m0 !== 0n ? d0 : 0;
    if (m1 !== 0n && d1 > bits) bits = d1;
    if (bits < 0) bits = 0;
    let bn = 0n;
    if (m0 !== 0n) bn += bits > d0 ? m0 << BigInt(bits - d0) : bits < d0 ? m0 >> BigInt(d0 - bits) : m0;
    if (m1 !== 0n) bn += bits > d1 ? m1 << BigInt(bits - d1) : bits < d1 ? m1 >> BigInt(d1 - bits) : m1;
    return { bn, bits };
  }
  function parseDecimalToBigIntFixed(str, precDigits) {
    const s = str.trim();
    const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(s);
    if (!m) {
      if (s.includes("Infinity")) return { kind: 2, sign: s[0] === "-" ? -1 : 1, bn: 0n, bits: 0 };
      return { kind: 3, sign: 1, bn: 0n, bits: 0 };
    }
    const neg2 = m[1] === "-";
    const sign = neg2 ? -1 : 1;
    const intPart = m[2] || "";
    const fracPart = m[3] || m[4] || "";
    const exp10 = m[5] ? parseInt(m[5], 10) : 0;
    const rawDigits = (intPart + fracPart).replace(/^0+/, "");
    if (!rawDigits) return { kind: 1, sign, bn: 0n, bits: 0 };
    const decExp = exp10 - fracPart.length;
    const mag10 = decExp + rawDigits.length - 1;
    if (mag10 < -325) return { kind: 1, sign, bn: 0n, bits: 0 };
    if (mag10 > 309) return { kind: 2, sign, bn: 0n, bits: 0 };
    const bits = Math.max(64, Math.ceil((precDigits - mag10) * LOG2_10) + 24);
    const decInt = BigInt(rawDigits);
    let mag;
    if (decExp >= 0) {
      mag = decInt * pow10(decExp) << BigInt(bits);
    } else {
      mag = divRoundHalfEven(decInt << BigInt(bits), pow10(-decExp));
    }
    return { kind: 0, sign, bn: neg2 ? -mag : mag, bits };
  }
  var P10_HI = new Float64Array(617);
  var P10_LO = new Float64Array(617);
  var _scanChunks = new Float64Array(8);
  var _scanChunkCount = 0;
  var _scanNeg = false;
  var _scanSig = 0;
  var _scanMag10 = 0;
  var _scanLastLen = 0;
  function scanPlainDecimal(s, maxSig) {
    _scanChunkCount = 0;
    _scanNeg = false;
    _scanSig = 0;
    _scanMag10 = 0;
    _scanLastLen = 0;
    const n = s.length;
    if (n === 0) return 3;
    let i = 0;
    let c = s.charCodeAt(0);
    if (c === 45) {
      _scanNeg = true;
      i = 1;
    } else if (c === 43) i = 1;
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
    _scanMag10 = firstSig < dotPos ? dotPos - firstSig - 1 : -(firstSig - dotPos + 1);
    return 0;
  }
  function assembleDecimal(neg2, exp10, raw, d, forceScientific, keepTrailingZeros) {
    const trimmed = keepTrailingZeros ? raw.length < d ? raw + "0".repeat(d - raw.length) : raw : raw.replace(/0+$/, "") || "0";
    const sign = neg2 ? "-" : "";
    if (forceScientific || exp10 < -300 || exp10 >= 300) {
      const mant = trimmed.length > 1 ? `${trimmed[0]}.${trimmed.slice(1)}` : trimmed;
      return `${sign}${mant}e${exp10}`;
    }
    const dotPos = exp10 + 1;
    if (dotPos <= 0) return `${sign}0.${"0".repeat(-dotPos)}${trimmed}`;
    if (dotPos >= trimmed.length) return `${sign}${trimmed}${"0".repeat(dotPos - trimmed.length)}`;
    return `${sign}${trimmed.slice(0, dotPos)}.${trimmed.slice(dotPos)}`;
  }
  function needsTrim(s) {
    const n = s.length;
    if (n === 0) return false;
    const a = s.charCodeAt(0);
    const b = s.charCodeAt(n - 1);
    return a <= 32 || b <= 32;
  }
  function cmpDoublePow10(hi, lo, e) {
    const idx = 308 + e;
    const pHi = P10_HI[idx];
    const pLo = P10_LO[idx];
    if (hi > pHi) return 1;
    if (hi < pHi) return -1;
    if (lo > pLo) return 1;
    if (lo < pLo) return -1;
    return 0;
  }
  function floorLog10Double(hi, lo) {
    let e = Math.floor(Math.log10(hi));
    if (e < -308) e = -308;
    if (e > 308) e = 308;
    if (cmpDoublePow10(hi, lo, e) < 0) e--;
    else if (e < 308 && cmpDoublePow10(hi, lo, e + 1) >= 0) e++;
    return e;
  }
  function formatLimbsExact(x0, x1, d, forceScientific, keepTrailingZeros) {
    let { bn, bits } = limbsToExactBigInt(x0, x1);
    if (bits > 0) {
      const aligned = bits + 63 & ~63;
      if (aligned !== bits) {
        bn <<= BigInt(aligned - bits);
        bits = aligned;
      }
    }
    return formatFixed(bn, bits, d, forceScientific, keepTrailingZeros);
  }
  function padDigits(n, width) {
    const s = String(n);
    return s.length < width ? "0".repeat(width - s.length) + s : s;
  }
  function extractFloor(hi, lo) {
    let ip = Math.floor(hi);
    const frac = hi - ip + lo;
    if (frac < 0) ip -= 1;
    else if (frac >= 1) ip += 1;
    return ip;
  }
  function applyDigitCarry(raw, d, exp10) {
    const digits = raw.split("");
    for (let i = digits.length - 1; i >= 0; i--) {
      if (digits[i] !== "9") {
        digits[i] = String.fromCharCode(digits[i].charCodeAt(0) + 1);
        return { raw: digits.join(""), exp10 };
      }
      digits[i] = "0";
    }
    return { raw: "1" + "0".repeat(d - 1), exp10: exp10 + 1 };
  }
  function roundHalfEvenDigit(ip, frac) {
    const dist = frac - 0.5;
    if (dist > -1e-4 && dist < 1e-4) return { value: ip, tie: true };
    if (frac > 0.5 || frac === 0.5 && ip % 2 !== 0) return { value: ip + 1, tie: false };
    return { value: ip, tie: false };
  }
  function twoSum(a, b, out) {
    const s = a + b;
    const b1 = s - a;
    out.hi = s;
    out.lo = b - b1 + (a - (s - b1));
  }
  function twoProd(a, b, out) {
    let t = SPLITTER * a;
    const ah = t + (a - t), al = a - ah;
    t = SPLITTER * b;
    const bh = t + (b - t), bl = b - bh;
    t = a * b;
    out.hi = t;
    out.lo = ah * bh - t + ah * bl + al * bh + al * bl;
  }
  function oneSqr(a, out) {
    let t = SPLITTER * a;
    const ah = t + (a - t), al = a - ah;
    t = a * a;
    const hl = al * ah;
    out.hi = t;
    out.lo = ah * ah - t + hl + hl + al * al;
  }
  var INV_2_64 = 2 ** -64;
  var TWO_52 = 2 ** 52;
  var INV_POW2 = new Float64Array(1023);
  for (let i = 0; i <= 1022; i++) INV_POW2[i] = 2 ** -i;
  var INV_POW2_960 = INV_POW2[960];
  var _blBits = [];
  var _blShift = [];
  var _blPow = [];
  var _blLen = 0;
  var _shiftArr = new Array(4096);
  var _shiftMap = /* @__PURE__ */ new Map();
  var _drop64Arr = new Array(4096);
  var _drop64Map = /* @__PURE__ */ new Map();
  var _halfBitArr = new Array(4096);
  var _stickyMaskArr = new Array(4096);
  var _pow10Cache = /* @__PURE__ */ new Map([
    [0, 1n],
    [1, 10n],
    [2, 100n],
    [4, 10000n],
    [8, 100000000n],
    [16, 10000000000000000n]
  ]);
  function shiftBig(n) {
    if (n >= 0 && n < 4096) {
      let s2 = _shiftArr[n];
      if (s2 === void 0) {
        s2 = BigInt(n);
        _shiftArr[n] = s2;
      }
      return s2;
    }
    let s = _shiftMap.get(n);
    if (s === void 0) {
      s = BigInt(n);
      _shiftMap.set(n, s);
    }
    return s;
  }
  function drop64Big(bits) {
    if (bits >= 64 && bits < 4096) {
      let s2 = _drop64Arr[bits];
      if (s2 === void 0) {
        s2 = BigInt(bits - 64);
        _drop64Arr[bits] = s2;
      }
      return s2;
    }
    let s = _drop64Map.get(bits);
    if (s === void 0) {
      s = BigInt(bits - 64);
      _drop64Map.set(bits, s);
    }
    return s;
  }
  function pow10(n) {
    if (n <= 0) return 1n;
    let v = _pow10Cache.get(n);
    if (v !== void 0) return v;
    const half = pow10(n >>> 1);
    v = n & 1 ? half * half * 10n : half * half;
    if (_pow10Cache.size < 2048) _pow10Cache.set(n, v);
    return v;
  }
  function bitLength(mag) {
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
  function ldexp(m, exp2) {
    if (m === 0 || exp2 === 0) return m;
    if (exp2 > 1023) {
      if (exp2 > 2098) return m > 0 ? Infinity : -Infinity;
      const h = exp2 >> 1;
      return m * 2 ** h * 2 ** (exp2 - h);
    }
    if (exp2 < -1022) {
      if (exp2 < -2098) return 0;
      const h = exp2 >> 1;
      return m * 2 ** h * 2 ** (exp2 - h);
    }
    return m * 2 ** exp2;
  }
  function halfBitBig(shift) {
    if (shift > 0 && shift < 4096) {
      let s = _halfBitArr[shift];
      if (s === void 0) {
        s = 1n << shiftBig(shift - 1);
        _halfBitArr[shift] = s;
      }
      return s;
    }
    return 1n << shiftBig(shift - 1);
  }
  function stickyMaskBig(shift) {
    if (shift > 0 && shift < 4096) {
      let s = _stickyMaskArr[shift];
      if (s === void 0) {
        s = halfBitBig(shift) - 1n;
        _stickyMaskArr[shift] = s;
      }
      return s;
    }
    return halfBitBig(shift) - 1n;
  }
  function shiftRightRoundHalfEven(k, shift) {
    if (shift <= 0) return shift === 0 ? k : k << shiftBig(-shift);
    if (k === 0n) return 0n;
    const neg2 = k < 0n;
    const mag = neg2 ? -k : k;
    let r = mag >> shiftBig(shift);
    const roundBit = mag & halfBitBig(shift);
    if (roundBit !== 0n) {
      const sticky = mag & stickyMaskBig(shift);
      if (sticky !== 0n || (r & 1n) === 1n) r += 1n;
    }
    return neg2 ? -r : r;
  }
  function divRoundHalfEven(num, den) {
    if (num === 0n) return 0n;
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const neg2 = num < 0n;
    const mag = neg2 ? -num : num;
    const q = mag / den;
    const rem = mag - q * den;
    const twice = rem << 1n;
    let r = q;
    if (twice > den || twice === den && (q & 1n) === 1n) r = q + 1n;
    return neg2 ? -r : r;
  }
  function binToNumber(bn, bits, drop64) {
    if (bn === 0n) return 0;
    if (bits >= 0 && bits <= 1022) {
      const v2 = Number(bn);
      if (Number.isFinite(v2)) return v2 * INV_POW2[bits];
    }
    if (bits >= 64) {
      const d = drop64 !== void 0 ? drop64 : drop64Big(bits);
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
    const neg2 = bn < 0n;
    const mag = neg2 ? -bn : bn;
    const bl = bitLength(mag);
    const shift = bl - 54;
    let mant;
    if (shift > 0) {
      mant = Number(mag >> shiftBig(shift));
    } else if (shift < 0) {
      mant = Number(mag) * 2 ** -shift;
    } else {
      mant = Number(mag);
    }
    const v = ldexp(mant, shift - bits);
    return neg2 ? -v : v;
  }
  function computeScaledDigits(mag, bits, d, e10) {
    const p = d - 1 - e10;
    if (p >= 0) return shiftRightRoundHalfEven(mag * pow10(p), bits);
    return divRoundHalfEven(mag, pow10(-p) << shiftBig(bits));
  }
  function finishFormat(neg2, exp10, scaled, d, forceScientific, keepTrailingZeros) {
    let rawDigits = scaled.toString();
    if (keepTrailingZeros && rawDigits.length < d) rawDigits += "0".repeat(d - rawDigits.length);
    else if (!keepTrailingZeros) rawDigits = rawDigits.replace(/0+$/, "") || "0";
    const sign = neg2 ? "-" : "";
    if (forceScientific || exp10 < -300 || exp10 >= 300) {
      const mant = rawDigits.length > 1 ? `${rawDigits[0]}.${rawDigits.slice(1)}` : rawDigits;
      return `${sign}${mant}e${exp10}`;
    }
    const dotPos = exp10 + 1;
    if (dotPos <= 0) return `${sign}0.${"0".repeat(-dotPos)}${rawDigits}`;
    if (dotPos >= rawDigits.length) return `${sign}${rawDigits}${"0".repeat(dotPos - rawDigits.length)}`;
    return `${sign}${rawDigits.slice(0, dotPos)}.${rawDigits.slice(dotPos)}`;
  }
  function formatFixed(bn, bits, sig, forceScientific, keepTrailingZeros = false) {
    if (bn === 0n) return "0";
    const neg2 = bn < 0n;
    const mag = neg2 ? -bn : bn;
    const d = Math.max(1, sig | 0);
    const hiBound = pow10(d);
    const loBound = pow10(d - 1);
    const approx = binToNumber(bn, bits);
    if (approx !== 0 && Number.isFinite(approx)) {
      const exp102 = Math.floor(Math.log10(Math.abs(approx)));
      const scaled2 = computeScaledDigits(mag, bits, d, exp102);
      if (scaled2 >= loBound && scaled2 < hiBound) {
        return finishFormat(neg2, exp102, scaled2, d, forceScientific, keepTrailingZeros);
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
    return finishFormat(neg2, exp10, scaled, d, forceScientific, keepTrailingZeros);
  }
  function mixedDouble(op) {
    throw new TypeError(`${op}: expected Double`);
  }
  function doubleMulPow10(X, e, out) {
    if (e === 0) {
      out.copy(X);
      return;
    }
    const idx = 308 + e;
    _p10D.hi = P10_HI[idx];
    _p10D.lo = P10_LO[idx];
    Double.mul(X, _p10D, out);
  }
  function combineDoubleChunks(out) {
    const n = _scanChunkCount;
    out.set(_scanChunks[0], 0);
    for (let i = 1; i < n; i++) {
      const len = i === n - 1 ? _scanLastLen : 15;
      Double.mulNumber(out, P10_HI[308 + len], out);
      Double.addNumber(out, _scanChunks[i], out);
    }
    const scale = _scanMag10 - _scanSig + 1;
    if (scale !== 0) doubleMulPow10(out, scale, out);
    if (_scanNeg) Double.neg(out, out);
  }
  function tryParseDoublePlain(s) {
    const kind = scanPlainDecimal(s, 29);
    if (kind === 2) return null;
    const out = new Double();
    if (kind === 1) return out.set(_scanNeg ? -0 : 0, 0);
    if (kind === 3) invalidNumber("Double.fromString", s);
    if (_scanMag10 < -325) return out.set(_scanNeg ? -0 : 0, 0);
    if (_scanMag10 > 309) {
      const inf = _scanNeg ? -Infinity : Infinity;
      return out.set(inf, 0);
    }
    const scale = _scanMag10 - _scanSig + 1;
    if (scale < -300 || scale > 300) return null;
    combineDoubleChunks(out);
    return out;
  }
  function formatDoubleFast(X, d, forceScientific, keepTrailingZeros) {
    if (d > 29) return null;
    const hi = X.hi;
    if (hi === 0 || !Number.isFinite(hi)) return null;
    const neg2 = hi < 0;
    _fmtD.hi = neg2 ? -hi : hi;
    _fmtD.lo = neg2 ? -X.lo : X.lo;
    let exp10 = floorLog10Double(_fmtD.hi, _fmtD.lo);
    if (exp10 < -290 || exp10 > 290) return null;
    const lead = d < 15 ? d : 15;
    doubleMulPow10(_fmtD, lead - 1 - exp10, _fmtD);
    if (cmpDoublePow10(_fmtD.hi, _fmtD.lo, lead) >= 0) {
      Double.mulNumber(_fmtD, 0.1, _fmtD);
      exp10++;
    } else if (cmpDoublePow10(_fmtD.hi, _fmtD.lo, lead - 1) < 0) {
      Double.mulNumber(_fmtD, 10, _fmtD);
      exp10--;
    }
    let raw = "";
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
          const carried = applyDigitCarry(raw + "9".repeat(width), d, exp10);
          raw = carried.raw;
          exp10 = carried.exp10;
        } else {
          raw += padDigits(ip, width);
        }
      } else {
        raw += padDigits(ip, width);
      }
    }
    return assembleDecimal(neg2, exp10, raw, d, forceScientific, keepTrailingZeros);
  }
  function formatDoubleValue(X, digits, forceScientific) {
    if (Number.isNaN(X.hi)) return "NaN";
    if (!Number.isFinite(X.hi)) return X.hi > 0 ? "Infinity" : "-Infinity";
    if (X.hi === 0 && X.lo === 0) return "0";
    const d = digits !== void 0 ? Math.max(1, Math.min(34, digits | 0)) : X.lo === 0 ? 16 : 31;
    const fast = formatDoubleFast(X, d, forceScientific, digits !== void 0);
    if (fast !== null) return fast;
    return formatLimbsExact(X.hi, X.lo, d, forceScientific, digits !== void 0);
  }
  var Double = class _Double {
    /** Safe decimal digit budget for Mandelbrot reference orbits (leaves >= 20 guard bits). */
    static get MAX_ORBIT_DIGITS() {
      return 26;
    }
    /** Full decimal precision (~106 bits * log10(2)). */
    static get DIGITS() {
      return 31;
    }
    /** Monomorphic constructor: `new Double(hi = 0, lo = 0)`. */
    constructor(hi = 0, lo = 0) {
      this.hi = hi;
      this.lo = lo;
    }
    /* In-place mutators (zero-allocation helpers) */
    set(hi, lo = 0) {
      this.hi = hi;
      this.lo = lo;
      return this;
    }
    copy(X) {
      if (!isDoubleValue(X)) mixedDouble("copy");
      this.hi = X.hi;
      this.lo = X.lo;
      return this;
    }
    clone() {
      return new _Double(this.hi, this.lo);
    }
    from(v) {
      _Double.fromInto(v, this);
      return this;
    }
    /* Static factories & conversions */
    static clone(X) {
      return new _Double(X.hi, X.lo);
    }
    static fromNumber(x) {
      return new _Double(x, 0);
    }
    static fromParts(hi, lo, out = new _Double()) {
      if (!Number.isFinite(hi)) return out.set(hi, Number.isNaN(hi) ? NaN : 0);
      const s = hi + lo;
      const e = Number.isFinite(s) ? lo - (s - hi) : 0;
      return out.set(s, e);
    }
    static fromSum(a, b, out = new _Double()) {
      twoSum(a, b, out);
      return out;
    }
    static fromMul(a, b, out = new _Double()) {
      twoProd(a, b, out);
      return out;
    }
    static fromSqr(a, out = new _Double()) {
      oneSqr(a, out);
      return out;
    }
    /** Exact binary conversion from fixed-point BigInt (`bn * 2^-bits`) to 106-bit Double. */
    static fromBigIntFixed(bn, bits, out = new _Double()) {
      const dst = out;
      if (bn === 0n) return dst.set(0, 0);
      const hi = bigIntFixedToF64(bn, bits);
      if (!Number.isFinite(hi) || hi === 0) return dst.set(hi, 0);
      if (!f64ToBigIntParts(hi)) return dst.set(hi, 0);
      const hiMant = _f64Mant;
      const hiDivex = _f64Divex;
      const maxDivex = bits > hiDivex ? bits : hiDivex;
      const vScaled = maxDivex > bits ? bn << BigInt(maxDivex - bits) : bn;
      const hiScaled = maxDivex > hiDivex ? hiMant << BigInt(maxDivex - hiDivex) : hiMant;
      const diff = vScaled - hiScaled;
      const lo = diff === 0n ? 0 : bigIntFixedToF64(diff, maxDivex);
      const s = hi + lo;
      return dst.set(s, Number.isFinite(s) ? lo - (s - hi) : 0);
    }
    /** Direct conversion from `{ bn, bits }`, `Double`, `[hi, lo]`, `number`, `bigint`, or `string`. */
    static fromFixed(v, out = new _Double()) {
      _Double.fromInto(v, out);
      return out;
    }
    /** Write `from(v)` into `out` (internal zero-alloc helper). */
    static fromInto(v, out) {
      if (typeof v === "number") return out.set(v, Number.isNaN(v) ? NaN : 0);
      if (typeof v === "string") {
        const parsed2 = _Double.fromString(v);
        return out.copy(parsed2);
      }
      if (typeof v === "bigint") return _Double.fromBigIntFixed(v, 0, out);
      if (v instanceof _Double) return out.copy(v);
      if (Array.isArray(v)) {
        return _Double.fromParts(Number(v[0] ?? 0), Number(v[1] ?? 0), out);
      }
      if (v && typeof v === "object") {
        const obj = v;
        if (typeof obj.bn === "bigint" && typeof obj.bits === "number") {
          return _Double.fromBigIntFixed(obj.bn, obj.bits, out);
        }
        if (typeof obj.hi === "number" && typeof obj.lo === "number") {
          return _Double.fromParts(obj.hi, obj.lo, out);
        }
        if (typeof obj.x0 === "number" && typeof obj.x1 === "number") {
          return _Double.fromParts(obj.x0, obj.x1, out);
        }
      }
      const parsed = _Double.fromString(String(v));
      return out.copy(parsed);
    }
    /** Coerce `bigint | Double | { bn, bits } | { hi, lo } | [hi, lo] | number | string` into a `Double`. */
    static from(v) {
      const out = new _Double();
      _Double.fromInto(v, out);
      return out;
    }
    /** Parse decimal / scientific string into exact 106-bit Double (up to ~31.9 digits). */
    static fromString(s) {
      const trimmed = needsTrim(s) ? s.trim() : s;
      const special = parseSpecialFloat(trimmed);
      if (special !== null) {
        const dst2 = new _Double();
        return Number.isNaN(special) ? dst2.set(NaN, NaN) : dst2.set(special, 0);
      }
      const fast = tryParseDoublePlain(trimmed);
      if (fast !== null) return fast;
      if (!isDecimalString(trimmed)) invalidNumber("Double.fromString", s);
      const dst = new _Double();
      const parsed = parseDecimalToBigIntFixed(trimmed, 42);
      if (parsed.kind === 1) return dst.set(parsed.sign < 0 ? -0 : 0, 0);
      if (parsed.kind === 2) return dst.set(parsed.sign < 0 ? -Infinity : Infinity, 0);
      if (parsed.kind === 3) invalidNumber("Double.fromString", s);
      return _Double.fromBigIntFixed(parsed.bn, parsed.bits, dst);
    }
    /* Conversions out & deep-zoom utilities */
    toNumber() {
      return this.hi + this.lo;
    }
    toParts(out = [0, 0]) {
      out[0] = this.hi;
      out[1] = this.lo;
      return out;
    }
    /** Convert this 106-bit Double to binary fixed-point BigInt (`round(this * 2^bits)`). */
    toBigIntFixed(bits) {
      let acc = 0n;
      if (f64ToBigIntParts(this.hi)) {
        const delta = bits - _f64Divex;
        acc += delta >= 0 ? _f64Mant << BigInt(delta) : shiftRightRoundHalfEven(_f64Mant, -delta);
      }
      if (f64ToBigIntParts(this.lo)) {
        const delta = bits - _f64Divex;
        acc += delta >= 0 ? _f64Mant << BigInt(delta) : shiftRightRoundHalfEven(_f64Mant, -delta);
      }
      return acc;
    }
    /** Split `this = m * 2^e` with `|m| in [0.5, 1)`. */
    frexp(out = { m: 0, e: 0 }) {
      return frexpScalar(this.hi + this.lo, out);
    }
    /** Base-10 logarithm of `|this|` (zero allocation, returns `-Infinity` for 0). */
    log10Abs() {
      return log10AbsScalar(this.hi + this.lo);
    }
    /** `-log10(|this|)` snapped to nearest integer when within `1e-9` (zero allocation, null if zero). */
    negLog10Abs() {
      return negLog10AbsScalar(this.hi + this.lo);
    }
    /** Exact `(a - b) / (scaleM * 2^scaleE)` as f64 without catastrophic cancellation (zero allocation). */
    static deltaDivScale(a, b, scaleM, scaleE) {
      const dh = a.hi - b.hi;
      const d = dh + (a.lo - b.lo);
      if (d === 0) return 0;
      return scalePow2(d / scaleM, -scaleE);
    }
    toScientific(digits) {
      return formatDoubleValue(this, digits, true);
    }
    toExponential(precision) {
      return formatDoubleValue(this, precision !== void 0 ? precision + 1 : void 0, true);
    }
    toString(digits) {
      return formatDoubleValue(this, digits, false);
    }
    /* Significant-digit rounded ops */
    static roundToDigits(X, _digits) {
      return _Double.clone(X);
    }
    static trimToDigits(X, digits) {
      if (X.hi === 0 && X.lo === 0) return new _Double(0, 0);
      return _Double.fromString(X.toString(Math.max(2, Math.min(31, digits | 0))));
    }
    /* Zero-allocation static arithmetic (required `out`, return `out`) */
    /** AccurateDWPlusDW (Algorithm 6 from [1]): out <- X + Y. */
    static add(X, Y, out) {
      const xh = X.hi, xl = X.lo, yh = Y.hi, yl = Y.lo;
      const sh = xh + yh;
      const sb = sh - xh;
      const sl = yh - sb + (xh - (sh - sb));
      const eh = xl + yl;
      const eb = eh - xl;
      const el = yl - eb + (xl - (eh - eb));
      let c = sl + eh;
      const vh = sh + c;
      const vl = c - (vh - sh);
      c = vl + el;
      const rh = vh + c;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? c - (rh - vh) : Number.isNaN(rh) ? NaN : 0;
      return out;
    }
    /** AccurateDWPlusDW with negated Y: out <- X - Y. */
    static sub(X, Y, out) {
      const xh = X.hi, xl = X.lo, yh = -Y.hi, yl = -Y.lo;
      const sh = xh + yh;
      const sb = sh - xh;
      const sl = yh - sb + (xh - (sh - sb));
      const eh = xl + yl;
      const eb = eh - xl;
      const el = yl - eb + (xl - (eh - eb));
      let c = sl + eh;
      const vh = sh + c;
      const vl = c - (vh - sh);
      c = vl + el;
      const rh = vh + c;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? c - (rh - vh) : Number.isNaN(rh) ? NaN : 0;
      return out;
    }
    /** SloppyDWPlusDW (Algorithm 5 from [1], 11 FLOPs, rel err <= 3*u^2): out <- X + Y. */
    static fastAdd(X, Y, out) {
      const xh = X.hi, yh = Y.hi;
      const sh = xh + yh;
      const sb = sh - xh;
      const sl = yh - sb + (xh - (sh - sb)) + (X.lo + Y.lo);
      const rh = sh + sl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? sl - (rh - sh) : Number.isNaN(rh) ? NaN : 0;
      return out;
    }
    /** SloppyDWPlusDW with negated Y: out <- X - Y. */
    static fastSub(X, Y, out) {
      const xh = X.hi, nyh = -Y.hi;
      const sh = xh + nyh;
      const sb = sh - xh;
      const sl = nyh - sb + (xh - (sh - sb)) + (X.lo - Y.lo);
      const rh = sh + sl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? sl - (rh - sh) : Number.isNaN(rh) ? NaN : 0;
      return out;
    }
    /** DWTimesDW1 (Algorithm 10 from [1]): out <- X * Y. */
    static mul(X, Y, out) {
      const xh = X.hi, xl = X.lo, yh = Y.hi, yl = Y.lo;
      const ph = xh * yh;
      if (!Number.isFinite(ph)) {
        out.hi = ph;
        out.lo = Number.isNaN(ph) ? NaN : 0;
        return out;
      }
      let t = SPLITTER * xh;
      const ah = t + (xh - t), al = xh - ah;
      t = SPLITTER * yh;
      const bh = t + (yh - t), bl = yh - bh;
      const pl = ah * bh - ph + ah * bl + al * bh + al * bl + (xh * yl + xl * yh);
      const rh = ph + pl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? pl - (rh - ph) : 0;
      return out;
    }
    /** Dekker division (div2 from [3]): out <- X / Y. */
    static div(X, Y, out) {
      const xh = X.hi, xl = X.lo, yh = Y.hi, yl = Y.lo;
      const s = xh / yh;
      if (!Number.isFinite(s)) {
        out.hi = s;
        out.lo = Number.isNaN(s) ? NaN : 0;
        return out;
      }
      let t = SPLITTER * s;
      const ah = t + (s - t), al = s - ah;
      t = SPLITTER * yh;
      const bh = t + (yh - t), bl = yh - bh;
      const th = s * yh;
      const tl = ah * bh - th + ah * bl + al * bh + al * bl;
      const e = (xh - th - tl + xl - s * yl) / yh;
      const rh = s + e;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? e - (rh - s) : 0;
      return out;
    }
    /** DWPlusFP (Algorithm 4 from [1]): out <- X + f. */
    static addNumber(X, f, out) {
      const xh = X.hi;
      const sh = xh + f;
      const sb = sh - xh;
      const sl = f - sb + (xh - (sh - sb)) + X.lo;
      const rh = sh + sl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? sl - (rh - sh) : Number.isNaN(rh) ? NaN : 0;
      return out;
    }
    /** DWPlusFP with negated f: out <- X - f. */
    static subNumber(X, f, out) {
      const xh = X.hi, nf = -f;
      const sh = xh + nf;
      const sb = sh - xh;
      const sl = nf - sb + (xh - (sh - sb)) + X.lo;
      const rh = sh + sl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? sl - (rh - sh) : Number.isNaN(rh) ? NaN : 0;
      return out;
    }
    /** DWTimesFP1 (Algorithm 7 from [1]): out <- X * f. */
    static mulNumber(X, f, out) {
      const xh = X.hi;
      const ch = xh * f;
      if (!Number.isFinite(ch)) {
        out.hi = ch;
        out.lo = Number.isNaN(ch) ? NaN : 0;
        return out;
      }
      let t = SPLITTER * xh;
      const ah = t + (xh - t), al = xh - ah;
      t = SPLITTER * f;
      const bh = t + (f - t), bl = f - bh;
      const cLo = ah * bh - ch + ah * bl + al * bh + al * bl;
      let cl = X.lo * f;
      const th = ch + cl;
      const tl = cl - (th - ch);
      cl = tl + cLo;
      const rh = th + cl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? cl - (rh - th) : 0;
      return out;
    }
    /** DWDivFP1 (Algorithm 13 from [1]): out <- X / f. */
    static divNumber(X, f, out) {
      const xh = X.hi, xl = X.lo;
      const th = xh / f;
      if (!Number.isFinite(th)) {
        out.hi = th;
        out.lo = Number.isNaN(th) ? NaN : 0;
        return out;
      }
      let t = SPLITTER * th;
      const ah = t + (th - t), al = th - ah;
      t = SPLITTER * f;
      const bh = t + (f - t), bl = f - bh;
      const ph = th * f;
      const pl = ah * bh - ph + ah * bl + al * bh + al * bl;
      const dh = xh - ph;
      const db = dh - xh;
      const dl = -ph - db + (xh - (dh - db));
      const tl = (dh + (dl + (xl - pl))) / f;
      const rh = th + tl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? tl - (rh - th) : 0;
      return out;
    }
    /** Unary ops (required `out`, zero allocations). */
    static abs(X, out) {
      if (Number.isNaN(X.hi)) return out.set(NaN, NaN);
      if (X.hi < 0 || X.hi === 0 && X.lo < 0) {
        out.hi = -X.hi;
        out.lo = -X.lo;
      } else if (out !== X) {
        out.hi = X.hi === 0 ? 0 : X.hi;
        out.lo = X.lo === 0 ? 0 : X.lo;
      } else if (out.hi === 0) {
        out.hi = 0;
        out.lo = 0;
      }
      return out;
    }
    static sign(X) {
      if (Number.isNaN(X.hi)) return NaN;
      if (X.hi > 0 || X.hi === 0 && X.lo > 0) return 1;
      if (X.hi < 0 || X.hi === 0 && X.lo < 0) return -1;
      return 0;
    }
    static max(X, Y, out) {
      if (Number.isNaN(X.hi) || Number.isNaN(Y.hi)) return out.set(NaN, NaN);
      const src = _Double.cmp(X, Y) >= 0 ? X : Y;
      if (out !== src) {
        out.hi = src.hi;
        out.lo = src.lo;
      }
      return out;
    }
    static min(X, Y, out) {
      if (Number.isNaN(X.hi) || Number.isNaN(Y.hi)) return out.set(NaN, NaN);
      const src = _Double.cmp(X, Y) <= 0 ? X : Y;
      if (out !== src) {
        out.hi = src.hi;
        out.lo = src.lo;
      }
      return out;
    }
    static neg(X, out) {
      out.hi = -X.hi;
      out.lo = -X.lo;
      return out;
    }
    static inv(X, out) {
      const xh = X.hi;
      const s = 1 / xh;
      if (!Number.isFinite(s)) {
        out.hi = s;
        out.lo = Number.isNaN(s) ? NaN : 0;
        return out;
      }
      _Double.mulNumber(X, s, _invTmp);
      const zl = (1 - _invTmp.hi - _invTmp.lo) / xh;
      const rh = s + zl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? zl - (rh - s) : 0;
      return out;
    }
    /** Specialized square out <- X^2 (1 Veltkamp split, zero allocations). */
    static sqr(X, out) {
      const xh = X.hi;
      const ph = xh * xh;
      if (!Number.isFinite(ph)) {
        out.hi = ph;
        out.lo = Number.isNaN(ph) ? NaN : 0;
        return out;
      }
      const t = SPLITTER * xh;
      const ah = t + (xh - t), al = xh - ah;
      const hl = al * ah;
      const c = xh * X.lo;
      const pl = ah * ah - ph + hl + hl + al * al + (c + c);
      const rh = ph + pl;
      out.hi = rh;
      out.lo = Number.isFinite(rh) ? pl - (rh - ph) : 0;
      return out;
    }
    static sqrt(X, out) {
      const xh = X.hi, xl = X.lo;
      if (Number.isNaN(xh)) return out.set(NaN, NaN);
      if (xh === 0 && xl === 0) return out.set(xh, 0);
      if (xh < 0 || xh === 0 && xl < 0) return out.set(NaN, NaN);
      if (!Number.isFinite(xh)) return out.set(Infinity, 0);
      const s = Math.sqrt(xh);
      const t = SPLITTER * s;
      const ah = t + (s - t), al = s - ah;
      const th = s * s;
      const hl = al * ah;
      const tl = ah * ah - th + hl + hl + al * al;
      const e = (xh - th - tl + xl) * 0.5 / s;
      const rh = s + e;
      out.hi = rh;
      out.lo = e - (rh - s);
      return out;
    }
    /* Zero-allocation static transcendentals (required `out`, return `out`) */
    static sin(X, out) {
      realSin(doubleOps, X, out);
      return out;
    }
    static cos(X, out) {
      realCos(doubleOps, X, out);
      return out;
    }
    static log(X, out) {
      realLog(doubleOps, X, out);
      return out;
    }
    static ln(X, out) {
      realLog(doubleOps, X, out);
      return out;
    }
    static exp(X, out) {
      realExp(doubleOps, X, out);
      return out;
    }
    static pow(X, Y, out) {
      realPow(doubleOps, X, Y, out);
      return out;
    }
    static pown(X, n, out) {
      integerPow(doubleOps, X, n, out);
      return out;
    }
    /**
     * Fused zero-allocation 106-bit complex Mandelbrot step:
     *   (zx + i*zy) <- (zx + i*zy)^2 + (cx + i*cy)
     * Splits zx.hi and zy.hi once each (2 Veltkamp splits instead of 4) and keeps
     * all intermediate EFT values in scalar registers.
     */
    static csqrAdd(zx, zy, cx, cy) {
      const xh = zx.hi, xl = zx.lo, yh = zy.hi, yl = zy.lo;
      let t = SPLITTER * xh;
      const axh = t + (xh - t), axl = xh - axh;
      t = SPLITTER * yh;
      const ayh = t + (yh - t), ayl = yh - ayh;
      const x2h = xh * xh;
      const xhl = axl * axh;
      const x2l = axh * axh - x2h + xhl + xhl + axl * axl + 2 * xh * xl;
      const xxh = x2h + x2l, xxl = x2l - (xxh - x2h);
      const y2h = yh * yh;
      const yhl = ayl * ayh;
      const y2l = ayh * ayh - y2h + yhl + yhl + ayl * ayl + 2 * yh * yl;
      const yyh = y2h + y2l, yyl = y2l - (yyh - y2h);
      const xyh0 = xh * yh;
      const xyl0 = axh * ayh - xyh0 + axh * ayl + axl * ayh + axl * ayl + (xh * yl + xl * yh);
      const xyth = xyh0 + xyl0;
      const xyh = xyth * 2, xyl = (xyl0 - (xyth - xyh0)) * 2;
      let sh = xxh - yyh, sb = sh - xxh;
      let sl = -yyh - sb + (xxh - (sh - sb)) + (xxl - yyl);
      let nxh = sh + sl, nxl = sl - (nxh - sh);
      sh = nxh + cx.hi;
      sb = sh - nxh;
      sl = cx.hi - sb + (nxh - (sh - sb)) + (nxl + cx.lo);
      nxh = sh + sl;
      nxl = sl - (nxh - sh);
      sh = xyh + cy.hi;
      sb = sh - xyh;
      sl = cy.hi - sb + (xyh - (sh - sb)) + (xyl + cy.lo);
      const nyh = sh + sl, nyl = sl - (nyh - sh);
      zx.hi = nxh;
      zx.lo = nxl;
      zy.hi = nyh;
      zy.lo = nyl;
    }
    /* Comparisons */
    static isZero(X) {
      return X.hi === 0 && X.lo === 0;
    }
    static isNaN(X) {
      return Number.isNaN(X.hi);
    }
    static isFinite(X) {
      return Number.isFinite(X.hi);
    }
    static cmp(X, Y) {
      if (Number.isNaN(X.hi) || Number.isNaN(Y.hi)) return NaN;
      if (X.hi !== Y.hi) return X.hi < Y.hi ? -1 : 1;
      if (X.lo !== Y.lo) return X.lo < Y.lo ? -1 : 1;
      return 0;
    }
    static eq(X, Y) {
      return X.hi === Y.hi && X.lo === Y.lo;
    }
    static ne(X, Y) {
      return X.hi !== Y.hi || X.lo !== Y.lo;
    }
    static gt(X, Y) {
      return X.hi > Y.hi || X.hi === Y.hi && X.lo > Y.lo;
    }
    static lt(X, Y) {
      return X.hi < Y.hi || X.hi === Y.hi && X.lo < Y.lo;
    }
    static ge(X, Y) {
      return X.hi > Y.hi || X.hi === Y.hi && X.lo >= Y.lo;
    }
    static le(X, Y) {
      return X.hi < Y.hi || X.hi === Y.hi && X.lo <= Y.lo;
    }
    /* Frozen zero-allocation singleton constants */
    static get Zero() {
      return _D_ZERO;
    }
    static get One() {
      return _D_ONE;
    }
    static get Pi() {
      return _D_PI;
    }
    static get E() {
      return _D_E;
    }
    static get Log2() {
      if (_D_LOG2 === void 0) {
        const ln2 = _Double.fromString(LN2_DECIMAL);
        Object.freeze(ln2);
        _D_LOG2 = ln2;
      }
      return _D_LOG2;
    }
    static get Ln2() {
      return _Double.Log2;
    }
    /* Instance wrappers (all mutate `this` in-place and return `this`) */
    isZero() {
      return this.hi === 0 && this.lo === 0;
    }
    isNaN() {
      return Number.isNaN(this.hi);
    }
    isFinite() {
      return Number.isFinite(this.hi);
    }
    add(other) {
      if (!isDoubleValue(other)) mixedDouble("add");
      _Double.add(this, other, this);
      return this;
    }
    sub(other) {
      if (!isDoubleValue(other)) mixedDouble("sub");
      _Double.sub(this, other, this);
      return this;
    }
    fastAdd(other) {
      if (!isDoubleValue(other)) mixedDouble("fastAdd");
      _Double.fastAdd(this, other, this);
      return this;
    }
    fastSub(other) {
      if (!isDoubleValue(other)) mixedDouble("fastSub");
      _Double.fastSub(this, other, this);
      return this;
    }
    mul(other) {
      if (!isDoubleValue(other)) mixedDouble("mul");
      _Double.mul(this, other, this);
      return this;
    }
    div(other) {
      if (!isDoubleValue(other)) mixedDouble("div");
      _Double.div(this, other, this);
      return this;
    }
    addFrom(v) {
      _Double.add(this, _Double.from(v), this);
      return this;
    }
    subFrom(v) {
      _Double.sub(this, _Double.from(v), this);
      return this;
    }
    mulFrom(v) {
      _Double.mul(this, _Double.from(v), this);
      return this;
    }
    divFrom(v) {
      _Double.div(this, _Double.from(v), this);
      return this;
    }
    addNumber(f) {
      _Double.addNumber(this, f, this);
      return this;
    }
    subNumber(f) {
      _Double.subNumber(this, f, this);
      return this;
    }
    mulNumber(f) {
      _Double.mulNumber(this, f, this);
      return this;
    }
    divNumber(f) {
      _Double.divNumber(this, f, this);
      return this;
    }
    cmp(other) {
      if (!isDoubleValue(other)) mixedDouble("cmp");
      return _Double.cmp(this, other);
    }
    eq(other) {
      if (!isDoubleValue(other)) mixedDouble("eq");
      return _Double.eq(this, other);
    }
    ne(other) {
      if (!isDoubleValue(other)) mixedDouble("ne");
      return _Double.ne(this, other);
    }
    gt(other) {
      if (!isDoubleValue(other)) mixedDouble("gt");
      return _Double.gt(this, other);
    }
    lt(other) {
      if (!isDoubleValue(other)) mixedDouble("lt");
      return _Double.lt(this, other);
    }
    ge(other) {
      if (!isDoubleValue(other)) mixedDouble("ge");
      return _Double.ge(this, other);
    }
    le(other) {
      if (!isDoubleValue(other)) mixedDouble("le");
      return _Double.le(this, other);
    }
    abs() {
      _Double.abs(this, this);
      return this;
    }
    sign() {
      return _Double.sign(this);
    }
    max(y) {
      if (!isDoubleValue(y)) mixedDouble("max");
      _Double.max(this, y, this);
      return this;
    }
    min(y) {
      if (!isDoubleValue(y)) mixedDouble("min");
      _Double.min(this, y, this);
      return this;
    }
    neg() {
      _Double.neg(this, this);
      return this;
    }
    inv() {
      _Double.inv(this, this);
      return this;
    }
    sqr() {
      _Double.sqr(this, this);
      return this;
    }
    sqrt() {
      _Double.sqrt(this, this);
      return this;
    }
    sin() {
      realSin(doubleOps, this, this);
      return this;
    }
    cos() {
      realCos(doubleOps, this, this);
      return this;
    }
    log() {
      realLog(doubleOps, this, this);
      return this;
    }
    ln() {
      realLog(doubleOps, this, this);
      return this;
    }
    exp() {
      realExp(doubleOps, this, this);
      return this;
    }
    pow(expn) {
      if (!isDoubleValue(expn)) mixedDouble("pow");
      realPow(doubleOps, this, expn, this);
      return this;
    }
    pown(n) {
      integerPow(doubleOps, this, n, this);
      return this;
    }
  };
  var _D_ZERO = Object.freeze(new Double(0, 0));
  var _D_ONE = Object.freeze(new Double(1, 0));
  var _D_PI = Object.freeze(new Double(3.141592653589793, 12246467991473532e-32));
  var _D_E = Object.freeze(new Double(2.718281828459045, 14456468917292502e-32));
  var _D_LOG2;
  var _invTmp = new Double();
  var _p10D;
  var _fmtD;
  function initPow10() {
    _p10D = new Double();
    _fmtD = new Double();
    const dTmp = new Double(1, 0);
    const dBase = new Double(10, 0);
    const dOne = new Double(1, 0);
    const dInv = new Double();
    P10_HI[308] = 1;
    P10_LO[308] = 0;
    for (let e = 1; e <= 308; e++) {
      Double.mul(dTmp, dBase, dTmp);
      P10_HI[308 + e] = dTmp.hi;
      P10_LO[308 + e] = dTmp.lo;
      Double.div(dOne, dTmp, dInv);
      P10_HI[308 - e] = dInv.hi;
      P10_LO[308 - e] = dInv.lo;
    }
  }
  initPow10();
  function scalePow2(x, k) {
    if (x === 0 || k === 0 || !Number.isFinite(x)) return x;
    let v = x;
    let e = k;
    while (e > 1e3) {
      v *= 2 ** 1e3;
      e -= 1e3;
    }
    while (e < -1e3) {
      v *= 2 ** -1e3;
      e += 1e3;
    }
    return v * 2 ** e;
  }
  function asSafeIntFromNumber(n) {
    if (!Number.isFinite(n) || !Number.isInteger(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) return null;
    return n;
  }
  var INV_LN2 = Math.LOG2E;
  var INV_HALF_PI = 2 / Math.PI;
  var LN2_CW0 = 0.6931471805601177;
  var LN2_CW1 = -17239444525610826e-29;
  var LN2_CW2 = -40086561055199505e-42;
  var LN2_CW3 = -2193143648751616e-54;
  var _opsCache = /* @__PURE__ */ new WeakMap();
  function getOpsCache(ops, X) {
    let c = _opsCache.get(ops);
    if (c !== void 0) return c;
    const bits = ops.precisionBits(X);
    const one = ops.one();
    const expS = bits <= 106 ? 6 : 8;
    const expMinBits = expS + 1;
    const expInvF = [];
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
    const cosS = bits <= 106 ? 5 : 6;
    const cosMinBits = 2 * cosS;
    const cosInvEven = [];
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
    const sinM = bits <= 106 ? 3 : 4;
    const pow3 = Math.pow(3, sinM);
    const invPow3 = ops.alloc();
    ops.setNumber(kTmp, pow3);
    ops.div(one, kTmp, invPow3);
    const sinMinBits = Math.floor(sinM * 3.1699);
    const sinInvOdd = [];
    ops.copy(one, cur);
    logFact = 0;
    for (let k = 0; ; k++) {
      if (k > 0) {
        ops.setNumber(kTmp, 2 * k * (2 * k + 1));
        ops.div(cur, kTmp, cur);
        logFact += Math.log2(2 * k * (2 * k + 1));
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
      expS,
      expInvF,
      cosS,
      cosInvEven,
      sinM,
      invPow3,
      sinInvOdd,
      halfPi,
      quarterPi,
      twoThirds,
      t0: ops.alloc(),
      t1: ops.alloc(),
      t2: ops.alloc(),
      t3: ops.alloc(),
      t4: ops.alloc()
    };
    _opsCache.set(ops, c);
    return c;
  }
  function realExp(ops, X, out) {
    if (ops.isNaN(X)) {
      ops.setNaN(out);
      return;
    }
    if (!ops.isFinite(X)) {
      if (ops.isNeg(X)) ops.setNumber(out, 0);
      else ops.setInf(out, 1);
      return;
    }
    if (ops.isZero(X)) {
      ops.copy(ops.one(), out);
      return;
    }
    const xf = ops.toNumber(X);
    if (xf > 709.7827128933841) {
      ops.setInf(out, 1);
      return;
    }
    if (xf < -745.1332191019412) {
      ops.setNumber(out, 0);
      return;
    }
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
    const s = c.expS;
    ops.mulPow2(r, -s, u);
    const invF = c.expInvF;
    const K = invF.length - 1;
    ops.copy(invF[K], sum);
    for (let k = K - 1; k >= 0; k--) {
      ops.mul(sum, u, sum);
      ops.add(sum, invF[k], sum);
    }
    ops.mul(sum, u, sum);
    for (let i = 0; i < s; i++) {
      ops.sqr(sum, tmp);
      ops.mulPow2(sum, 1, sum);
      ops.add(sum, tmp, sum);
    }
    ops.add(sum, ops.one(), sum);
    ops.mulPow2(sum, n, out);
  }
  function realLog(ops, X, out) {
    if (ops.isNaN(X)) {
      ops.setNaN(out);
      return;
    }
    if (ops.isZero(X) || ops.isNeg(X)) {
      if (ops.isZero(X)) ops.setInf(out, -1);
      else ops.setNaN(out);
      return;
    }
    if (!ops.isFinite(X)) {
      ops.setInf(out, 1);
      return;
    }
    const c = getOpsCache(ops, X);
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
    let seed;
    if (Math.abs(xf - 1) < 1e-4) {
      ops.sub(xCopy, ops.one(), num);
      seed = Math.log1p(ops.toNumber(num));
    } else {
      seed = Math.log(xf);
    }
    ops.setNumber(y, Number.isFinite(seed) ? seed : 0);
    const maxSteps = c.bits <= 240 ? 2 : Math.ceil(Math.log(c.bits / 50) / Math.log(5)) + 1;
    for (let i = 0; i < maxSteps; i++) {
      realExp(ops, y, ey);
      ops.sub(xCopy, ey, num);
      ops.add(xCopy, ey, den);
      ops.div(num, den, r);
      const rf = Math.abs(ops.toNumber(r));
      ops.mulPow2(r, 1, num);
      if (rf > 1e-22) {
        ops.sqr(r, r2);
        ops.mul(r2, r, r2);
        ops.mul(r2, c.twoThirds, r2);
        ops.add(num, r2, num);
      }
      ops.add(y, num, y);
      if (c.bits <= 220 && rf < 1e-14) break;
      if (rf === 0) break;
    }
    if (kExp !== 0) {
      ops.addNumber(y, kExp * LN2_CW2 + kExp * LN2_CW3, y);
      ops.addNumber(y, kExp * LN2_CW1, y);
      ops.addNumber(y, kExp * LN2_CW0, out);
    } else {
      ops.copy(y, out);
    }
  }
  function integerPow(ops, base, exp2, out) {
    if (ops.isNaN(base)) {
      ops.setNaN(out);
      return;
    }
    if (exp2 === 0) {
      ops.copy(ops.one(), out);
      return;
    }
    let n = exp2;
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
    if (exp2 < 0) ops.div(ops.one(), result, out);
    else ops.copy(result, out);
  }
  function realPow(ops, X, Y, out) {
    if (ops.isZero(Y)) {
      ops.copy(ops.one(), out);
      return;
    }
    if (ops.isNaN(X) || ops.isNaN(Y)) {
      ops.setNaN(out);
      return;
    }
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
      if (cmp1 === 0) {
        ops.copy(ops.one(), out);
        return;
      }
      const gt1 = cmp1 > 0;
      const posY = !ops.isNeg(Y);
      if (gt1 === posY) ops.setInf(out, 1);
      else ops.setNumber(out, 0);
      return;
    }
    if (!ops.isFinite(X)) {
      if (ops.isNeg(X)) {
        ops.setNaN(out);
        return;
      }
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
  function evalCosReduced(ops, c, r, out) {
    const u = c.t1;
    const u2 = c.t2;
    const v = c.t3;
    const tmp = c.t4;
    ops.mulPow2(r, -c.cosS, u);
    ops.sqr(u, u2);
    const invE = c.cosInvEven;
    const K = invE.length - 1;
    ops.copy(invE[K], v);
    for (let k = K - 1; k >= 0; k--) {
      ops.mul(v, u2, v);
      ops.sub(invE[k], v, v);
    }
    ops.mul(v, u2, v);
    for (let i = 0; i < c.cosS; i++) {
      ops.sqr(v, tmp);
      ops.mulPow2(tmp, 1, tmp);
      ops.mulPow2(v, 2, v);
      ops.sub(v, tmp, v);
    }
    ops.sub(ops.one(), v, out);
  }
  function evalSinReduced(ops, c, r, out) {
    const u = c.t1;
    const u2 = c.t2;
    const s = c.t3;
    const tmp = c.t4;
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
    for (let i = 0; i < c.sinM; i++) {
      ops.sqr(s, tmp);
      ops.mul(tmp, s, tmp);
      ops.mulPow2(tmp, 2, tmp);
      ops.mulNumber(s, 3, s);
      ops.sub(s, tmp, s);
    }
    ops.copy(s, out);
  }
  function trigCore(ops, X, out, wantCos) {
    if (ops.isNaN(X) || !ops.isFinite(X)) {
      ops.setNaN(out);
      return;
    }
    if (ops.isZero(X)) {
      if (wantCos) ops.copy(ops.one(), out);
      else ops.setNumber(out, 0);
      return;
    }
    const c = getOpsCache(ops, X);
    const r = c.t0;
    const tmp = c.t4;
    const xf = ops.toNumber(X);
    let q;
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
    while (ops.cmp(r, c.quarterPi) > 0) {
      ops.sub(r, c.halfPi, r);
      q += 1;
    }
    ops.neg(c.quarterPi, tmp);
    while (ops.cmp(r, tmp) < 0) {
      ops.add(r, c.halfPi, r);
      q -= 1;
    }
    const quad = q % 4 + 4 & 3;
    const eff = wantCos ? quad + 1 & 3 : quad;
    if ((eff & 1) !== 0) {
      evalCosReduced(ops, c, r, out);
    } else {
      evalSinReduced(ops, c, r, out);
    }
    if ((eff & 2) !== 0) ops.neg(out, out);
  }
  function realSin(ops, X, out) {
    trigCore(ops, X, out, false);
  }
  function realCos(ops, X, out) {
    trigCore(ops, X, out, true);
  }
  var doubleOps = {
    alloc: () => new Double(),
    copy: (src, dst) => {
      dst.copy(src);
    },
    setNumber: (dst, n) => {
      dst.set(n, 0);
    },
    toNumber: (x) => x.hi + x.lo,
    add: (a, b, out) => {
      Double.add(a, b, out);
    },
    sub: (a, b, out) => {
      Double.sub(a, b, out);
    },
    mul: (a, b, out) => {
      Double.mul(a, b, out);
    },
    div: (a, b, out) => {
      Double.div(a, b, out);
    },
    sqr: (a, out) => {
      Double.sqr(a, out);
    },
    addNumber: (a, f, out) => {
      Double.addNumber(a, f, out);
    },
    subNumber: (a, f, out) => {
      Double.subNumber(a, f, out);
    },
    mulNumber: (a, f, out) => {
      Double.mulNumber(a, f, out);
    },
    divNumber: (a, f, out) => {
      Double.divNumber(a, f, out);
    },
    abs: (a, out) => {
      Double.abs(a, out);
    },
    neg: (a, out) => {
      Double.neg(a, out);
    },
    cmp: Double.cmp,
    isZero: Double.isZero,
    isNeg: (x) => x.hi < 0 || x.hi === 0 && x.lo < 0,
    isFinite: (x) => Number.isFinite(x.hi),
    isNaN: (x) => Number.isNaN(x.hi),
    mulPow2: (a, k, out) => {
      const hi = scalePow2(a.hi, k);
      out.hi = hi;
      out.lo = Number.isFinite(hi) ? scalePow2(a.lo, k) : Number.isNaN(hi) ? NaN : 0;
    },
    frexp: (a, out) => frexpScalar(a.hi, out),
    log2: () => Double.Log2,
    pi: () => Double.Pi,
    one: () => Double.One,
    precisionBits: () => 106,
    setNaN: (out) => {
      out.set(NaN, NaN);
    },
    setInf: (out, sign) => {
      const v = sign < 0 ? -Infinity : Infinity;
      out.set(v, 0);
    },
    roundToInt: (x) => Math.round(x.hi + x.lo),
    asSafeInt: (x) => {
      if (x.lo !== 0) {
        const approx = Math.round(x.hi + x.lo);
        const n = asSafeIntFromNumber(approx);
        if (n === null) return null;
        return x.hi + x.lo === n && x.hi - n + x.lo === 0 ? n : null;
      }
      return asSafeIntFromNumber(x.hi);
    }
  };
  function destOf(out) {
    return out !== void 0 ? out : new Double();
  }
  function clone(x) {
    if (!isDoubleValue(x)) mixedDouble("clone");
    return new Double(x.hi, x.lo);
  }
  function add(a, b, out) {
    if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble("add");
    return Double.add(a, b, destOf(out));
  }
  function sub(a, b, out) {
    if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble("sub");
    return Double.sub(a, b, destOf(out));
  }
  function mul(a, b, out) {
    if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble("mul");
    return Double.mul(a, b, destOf(out));
  }
  function div(a, b, out) {
    if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble("div");
    return Double.div(a, b, destOf(out));
  }
  function abs(a, out) {
    if (!isDoubleValue(a)) mixedDouble("abs");
    return Double.abs(a, destOf(out));
  }
  function neg(a, out) {
    if (!isDoubleValue(a)) mixedDouble("neg");
    return Double.neg(a, destOf(out));
  }
  function inv(a, out) {
    if (!isDoubleValue(a)) mixedDouble("inv");
    return Double.inv(a, destOf(out));
  }
  function sqr(a, out) {
    if (!isDoubleValue(a)) mixedDouble("sqr");
    return Double.sqr(a, destOf(out));
  }
  function sqrt(a, out) {
    if (!isDoubleValue(a)) mixedDouble("sqrt");
    return Double.sqrt(a, destOf(out));
  }
  function cmp(a, b) {
    if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble("cmp");
    return Double.cmp(a, b);
  }
  function sin(a, out) {
    if (!isDoubleValue(a)) mixedDouble("sin");
    const dst = destOf(out);
    realSin(doubleOps, a, dst);
    return dst;
  }
  function cos(a, out) {
    if (!isDoubleValue(a)) mixedDouble("cos");
    const dst = destOf(out);
    realCos(doubleOps, a, dst);
    return dst;
  }
  function log(a, out) {
    if (!isDoubleValue(a)) mixedDouble("log");
    const dst = destOf(out);
    realLog(doubleOps, a, dst);
    return dst;
  }
  function ln(a, out) {
    return log(a, out);
  }
  function exp(a, out) {
    if (!isDoubleValue(a)) mixedDouble("exp");
    const dst = destOf(out);
    realExp(doubleOps, a, dst);
    return dst;
  }
  function pow(a, b, out) {
    if (!isDoubleValue(a) || !isDoubleValue(b)) mixedDouble("pow");
    const dst = destOf(out);
    realPow(doubleOps, a, b, dst);
    return dst;
  }
  function Pi() {
    return Double.clone(Double.Pi);
  }
  function E() {
    return Double.clone(Double.E);
  }
  function Ln2() {
    return Double.clone(Double.Log2);
  }
  var double_default = Double;
  return __toCommonJS(double_exports);
})();
if(typeof globalThis!=='undefined'){globalThis.Double=DoubleJS.Double;globalThis.DoubleJS=DoubleJS;}
