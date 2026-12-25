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
export type DoubleInput = Double | float | string | bigint | {
    hi: float;
    lo: float;
} | {
    bn: bigint;
    bits: int;
} | [float, float];
export declare class Double {
    /** Safe decimal digit budget for Mandelbrot reference orbits (leaves >= 20 guard bits). */
    static get MAX_ORBIT_DIGITS(): int;
    /** Full decimal precision (~106 bits * log10(2)). */
    static get DIGITS(): int;
    hi: float;
    lo: float;
    /** Monomorphic constructor: `new Double(hi = 0, lo = 0)`. */
    constructor(hi?: float, lo?: float);
    set(hi: float, lo?: float): this;
    copy(X: Double): this;
    clone(): Double;
    from(v: DoubleInput): this;
    static clone(X: Double): Double;
    static fromNumber(x: float): Double;
    static fromParts(hi: float, lo: float, out?: Double): Double;
    static fromSum(a: float, b: float, out?: Double): Double;
    static fromMul(a: float, b: float, out?: Double): Double;
    static fromSqr(a: float, out?: Double): Double;
    /** Exact binary conversion from fixed-point BigInt (`bn * 2^-bits`) to 106-bit Double. */
    static fromBigIntFixed(bn: bigint, bits: int, out?: Double): Double;
    /** Direct conversion from `{ bn, bits }`, `Double`, `[hi, lo]`, `number`, `bigint`, or `string`. */
    static fromFixed(v: DoubleInput, out?: Double): Double;
    /** Write `from(v)` into `out` (internal zero-alloc helper). */
    static fromInto(v: unknown, out: Double): Double;
    /** Coerce `bigint | Double | { bn, bits } | { hi, lo } | [hi, lo] | number | string` into a `Double`. */
    static from(v: DoubleInput): Double;
    /** Parse decimal / scientific string into exact 106-bit Double (up to ~31.9 digits). */
    static fromString(s: string): Double;
    toNumber(): float;
    toParts(out?: float[]): float[];
    /** Convert this 106-bit Double to binary fixed-point BigInt (`round(this * 2^bits)`). */
    toBigIntFixed(bits: int): bigint;
    /** Split `this = m * 2^e` with `|m| in [0.5, 1)`. */
    frexp(out?: FrexpParts): FrexpParts;
    /** Base-10 logarithm of `|this|` (zero allocation, returns `-Infinity` for 0). */
    log10Abs(): float;
    /** `-log10(|this|)` snapped to nearest integer when within `1e-9` (zero allocation, null if zero). */
    negLog10Abs(): float | null;
    /** Exact `(a - b) / (scaleM * 2^scaleE)` as f64 without catastrophic cancellation (zero allocation). */
    static deltaDivScale(a: Double, b: Double, scaleM: float, scaleE: int): float;
    toScientific(digits?: int): string;
    toExponential(precision?: int): string;
    toString(digits?: int): string;
    static roundToDigits(X: Double, _digits?: int): Double;
    static trimToDigits(X: Double, digits: int): Double;
    /** AccurateDWPlusDW (Algorithm 6 from [1]): out <- X + Y. */
    static add(X: Double, Y: Double, out: Double): Double;
    /** AccurateDWPlusDW with negated Y: out <- X - Y. */
    static sub(X: Double, Y: Double, out: Double): Double;
    /** SloppyDWPlusDW (Algorithm 5 from [1], 11 FLOPs, rel err <= 3*u^2): out <- X + Y. */
    static fastAdd(X: Double, Y: Double, out: Double): Double;
    /** SloppyDWPlusDW with negated Y: out <- X - Y. */
    static fastSub(X: Double, Y: Double, out: Double): Double;
    /** DWTimesDW1 (Algorithm 10 from [1]): out <- X * Y. */
    static mul(X: Double, Y: Double, out: Double): Double;
    /** Dekker division (div2 from [3]): out <- X / Y. */
    static div(X: Double, Y: Double, out: Double): Double;
    /** DWPlusFP (Algorithm 4 from [1]): out <- X + f. */
    static addNumber(X: Double, f: float, out: Double): Double;
    /** DWPlusFP with negated f: out <- X - f. */
    static subNumber(X: Double, f: float, out: Double): Double;
    /** DWTimesFP1 (Algorithm 7 from [1]): out <- X * f. */
    static mulNumber(X: Double, f: float, out: Double): Double;
    /** DWDivFP1 (Algorithm 13 from [1]): out <- X / f. */
    static divNumber(X: Double, f: float, out: Double): Double;
    /** Unary ops (required `out`, zero allocations). */
    static abs(X: Double, out: Double): Double;
    static sign(X: Double): int;
    static max(X: Double, Y: Double, out: Double): Double;
    static min(X: Double, Y: Double, out: Double): Double;
    static neg(X: Double, out: Double): Double;
    static inv(X: Double, out: Double): Double;
    /** Specialized square out <- X^2 (1 Veltkamp split, zero allocations). */
    static sqr(X: Double, out: Double): Double;
    static sqrt(X: Double, out: Double): Double;
    static sin(X: Double, out: Double): Double;
    static cos(X: Double, out: Double): Double;
    static log(X: Double, out: Double): Double;
    static ln(X: Double, out: Double): Double;
    static exp(X: Double, out: Double): Double;
    static pow(X: Double, Y: Double, out: Double): Double;
    static pown(X: Double, n: int, out: Double): Double;
    /**
     * Fused zero-allocation 106-bit complex Mandelbrot step:
     *   (zx + i*zy) <- (zx + i*zy)^2 + (cx + i*cy)
     * Splits zx.hi and zy.hi once each (2 Veltkamp splits instead of 4) and keeps
     * all intermediate EFT values in scalar registers.
     */
    static csqrAdd(zx: Double, zy: Double, cx: Double, cy: Double): void;
    static isZero(X: Double): boolean;
    static isNaN(X: Double): boolean;
    static isFinite(X: Double): boolean;
    static cmp(X: Double, Y: Double): int;
    static eq(X: Double, Y: Double): boolean;
    static ne(X: Double, Y: Double): boolean;
    static gt(X: Double, Y: Double): boolean;
    static lt(X: Double, Y: Double): boolean;
    static ge(X: Double, Y: Double): boolean;
    static le(X: Double, Y: Double): boolean;
    static get Zero(): Double;
    static get One(): Double;
    static get Pi(): Double;
    static get E(): Double;
    static get Log2(): Double;
    static get Ln2(): Double;
    isZero(): boolean;
    isNaN(): boolean;
    isFinite(): boolean;
    add(other: Double): this;
    sub(other: Double): this;
    fastAdd(other: Double): this;
    fastSub(other: Double): this;
    mul(other: Double): this;
    div(other: Double): this;
    addFrom(v: DoubleInput): this;
    subFrom(v: DoubleInput): this;
    mulFrom(v: DoubleInput): this;
    divFrom(v: DoubleInput): this;
    addNumber(f: float): this;
    subNumber(f: float): this;
    mulNumber(f: float): this;
    divNumber(f: float): this;
    cmp(other: Double): int;
    eq(other: Double): boolean;
    ne(other: Double): boolean;
    gt(other: Double): boolean;
    lt(other: Double): boolean;
    ge(other: Double): boolean;
    le(other: Double): boolean;
    abs(): this;
    sign(): int;
    max(y: Double): this;
    min(y: Double): this;
    neg(): this;
    inv(): this;
    sqr(): this;
    sqrt(): this;
    sin(): this;
    cos(): this;
    log(): this;
    ln(): this;
    exp(): this;
    pow(expn: Double): this;
    pown(n: int): this;
}
export declare function clone(x: Double): Double;
export declare function add(a: Double, b: Double, out?: Double): Double;
export declare function sub(a: Double, b: Double, out?: Double): Double;
export declare function mul(a: Double, b: Double, out?: Double): Double;
export declare function div(a: Double, b: Double, out?: Double): Double;
export declare function abs(a: Double, out?: Double): Double;
export declare function neg(a: Double, out?: Double): Double;
export declare function inv(a: Double, out?: Double): Double;
export declare function sqr(a: Double, out?: Double): Double;
export declare function sqrt(a: Double, out?: Double): Double;
export declare function cmp(a: Double, b: Double): int;
/** Allocate `sin(a)`, or write into `out` when provided. */
export declare function sin(a: Double, out?: Double): Double;
/** Allocate `cos(a)`, or write into `out` when provided. */
export declare function cos(a: Double, out?: Double): Double;
/** Allocate `log(a)`, or write into `out` when provided. */
export declare function log(a: Double, out?: Double): Double;
/** Alias of `log(a)`. */
export declare function ln(a: Double, out?: Double): Double;
/** Allocate `exp(a)`, or write into `out` when provided. */
export declare function exp(a: Double, out?: Double): Double;
/** Allocate `a^b`, or write into `out` when provided. */
export declare function pow(a: Double, b: Double, out?: Double): Double;
export declare function Pi(): Double;
export declare function E(): Double;
export declare function Ln2(): Double;
export default Double;
