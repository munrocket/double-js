import { test } from './zora.js';
import DefaultDouble, {
  Double,
  clone, add, sub, mul, div, abs, neg, inv, sqr, sqrt, cmp,
  sin, cos, log, ln, exp, pow,
  Pi, E, Ln2,
} from '../dist/double.esm.js';

const D = Double;
const EPS_DD = 1e-30;

function relErr(actual, expected) {
  const diff = sub(actual, expected).abs().toNumber();
  const scale = Math.max(1e-300, Math.abs(expected.toNumber()));
  return diff / scale;
}

test('exports and constants', t => {
  t.equal(DefaultDouble, Double, 'default export is Double');
  t.equal(D.DIGITS, 31, 'DIGITS is 31');
  t.equal(D.MAX_ORBIT_DIGITS, 26, 'MAX_ORBIT_DIGITS is 26');

  t.ok(Object.isFrozen(D.Zero), 'Double.Zero is frozen');
  t.ok(Object.isFrozen(D.One), 'Double.One is frozen');
  t.ok(Object.isFrozen(D.Pi), 'Double.Pi is frozen');
  t.ok(Object.isFrozen(D.E), 'Double.E is frozen');
  t.ok(Object.isFrozen(D.Log2), 'Double.Log2 is frozen');
  t.equal(D.Ln2, D.Log2, 'Double.Ln2 aliases Double.Log2');

  const p = Pi();
  const e = E();
  const l = Ln2();
  t.notOk(Object.isFrozen(p), 'Pi() returns mutable clone');
  t.ok(p.eq(D.Pi), 'Pi() equals Double.Pi');
  t.ok(e.eq(D.E), 'E() equals Double.E');
  t.ok(l.eq(D.Log2), 'Ln2() equals Double.Log2');
});

// Ref. [4] (Monniaux, "The pitfalls of verifying floating-point computations"):
// these probes pin down the binary64 environment this library is verified against
// (round-to-nearest-even, gradual underflow, IEEE overflow to Infinity) so a
// miscompiled/unsafe-math build fails here instead of silently corrupting the EFTs.
test('IEEE verification in your browser (based on ref. [4])', t => {
  t.equal((1e308 + 1e308) / 1e308, Infinity, 'Infinity');
  t.ok(Number.isNaN(0 / 0), 'NaN');
  t.equal(1 / (1 - Math.pow(2, -53)), 1.0000000000000002, 'double rounding 1');
  t.equal(1e1023 * (2 - Math.pow(2, -52)), Infinity, 'double rounding 2');
  t.equal(1 - 1 / 65536 + 9007199254740994, 9007199254740994, 'SSE2 rounding 1');
  t.equal(1.5 * 2.2250738585072014e-308 - 2.2250738585072014e-308, 1.1125369292536007e-308, 'SSE2 rounding 2');
});

test('constructors, factories, and conversions', t => {
  const z = new D();
  t.equal(z.hi, 0, 'default hi = 0');
  t.equal(z.lo, 0, 'default lo = 0');

  const dNum = D.from(0.5);
  const dStr = D.from('0.5');
  const dBig = D.from(5n).divNumber(10);
  const dObj = D.from({ hi: 0.5, lo: 0 });
  const dArr = D.from([0.5, 0]);
  const dClone = dNum.clone();

  t.ok(dNum.eq(dStr), 'from(number) == from(string) for exact binary fraction');
  t.ok(dNum.eq(dBig), 'from(bigint)/10 == 0.5');
  t.ok(dNum.eq(dObj), 'from({ hi, lo })');
  t.ok(dNum.eq(dArr), 'from([hi, lo])');
  t.ok(dNum.eq(dClone) && dNum !== dClone, 'clone() creates distinct equal copy');

  const sum = D.fromSum(1.0, 1e-20);
  t.equal(sum.hi, 1.0, 'fromSum hi');
  t.equal(sum.lo, 1e-20, 'fromSum lo');

  const prod = D.fromMul(3.0, 7.0);
  t.equal(prod.toNumber(), 21.0, 'fromMul');

  const sq = D.fromSqr(1.5);
  t.equal(sq.toNumber(), 2.25, 'fromSqr');

  const parts = D.Pi.toParts();
  t.equal(parts[0], D.Pi.hi, 'toParts[0]');
  t.equal(parts[1], D.Pi.lo, 'toParts[1]');

  const fx = D.Pi.toBigIntFixed(120);
  const back = D.fromBigIntFixed(fx, 120);
  t.ok(back.eq(D.Pi), 'toBigIntFixed / fromBigIntFixed round-trip at 120 bits');

  const fr = D.from(12.0).frexp();
  t.equal(fr.m, 0.75, 'frexp mantissa of 12 is 0.75');
  t.equal(fr.e, 4, 'frexp exponent of 12 is 4');

  t.ok(Math.abs(D.from(1000).log10Abs() - 3) < 1e-12, 'log10Abs(1000) == 3');
  t.equal(D.from(1e-15).negLog10Abs(), 15, 'negLog10Abs(1e-15) snaps to 15');
  t.equal(D.Zero.negLog10Abs(), null, 'negLog10Abs(0) is null');

  const a = D.from('1.00000000000000000001');
  const b = D.from('1.00000000000000000000');
  const delta = D.deltaDivScale(a, b, 0.5, 0);
  t.ok(Math.abs(delta - 2e-20) < 1e-31, 'deltaDivScale avoids catastrophic cancellation');
});

test('mutation convention, free functions, and aliasing safety', t => {
  const a = D.from(5);
  const b = D.from(3);

  // Free functions allocate and do not mutate inputs
  const s = add(a, b);
  t.equal(a.toNumber(), 5, 'free add leaves a unchanged');
  t.equal(b.toNumber(), 3, 'free add leaves b unchanged');
  t.equal(s.toNumber(), 8, 'free add result is 8');

  // Free function with explicit `out`
  const out = new D();
  const ret = mul(a, b, out);
  t.equal(ret, out, 'free mul with out returns out');
  t.equal(out.toNumber(), 15, 'free mul writes to out');

  // Instance methods mutate `this` and return `this`
  const m = a.clone();
  const self = m.add(b);
  t.equal(self, m, 'instance add returns this');
  t.equal(m.toNumber(), 8, 'instance add mutates receiver');
  t.equal(b.toNumber(), 3, 'instance add leaves argument unchanged');

  // Transcendental instance methods also mutate `this`
  const x = D.from(0);
  const rx = x.cos();
  t.equal(rx, x, 'instance cos returns this');
  t.equal(x.toNumber(), 1, 'instance cos mutates receiver in-place');

  // Self-aliasing checks (`X === Y === out`)
  const q1 = D.from('1.2345678901234567890123456789');
  const q1Expected = mul(q1, q1);
  q1.mul(q1);
  t.ok(q1.eq(q1Expected), 'x.mul(x) aliasing matches mul(x, x)');

  const q2 = D.from('7.65432109876543210987654321');
  q2.div(q2);
  t.ok(q2.eq(D.One), 'x.div(x) === 1');

  const q3 = D.from('7.65432109876543210987654321');
  q3.sub(q3);
  t.ok(q3.isZero(), 'x.sub(x) === 0');

  const pSelf = D.from(3);
  pSelf.pow(pSelf);
  t.equal(pSelf.toNumber(), 27, 'x.pow(x) for x=3 gives 27');

  // Mixed raw number throws TypeError on Double-only methods
  t.throws(() => D.from(1).add(2), 'instance add(number) throws TypeError');
});

test('106-bit arithmetic accuracy (~31 decimal digits)', t => {
  // Classic 0.3 - 0.1 == 0.2
  const diff02 = sub(sub(D.from('0.3'), D.from('0.1')), D.from('0.2')).abs().toNumber();
  t.ok(diff02 < EPS_DD, '0.3 - 0.1 == 0.2 to 106 bits');

  // Catastrophic cancellation beyond float64
  const c = D.from(1).addNumber(1e-28).subNumber(1);
  t.ok(Math.abs(c.toNumber() - 1e-28) < 1e-43, '(1 + 1e-28) - 1 preserves 1e-28');

  // Unary & binary identities on Log2 and Pi
  t.ok(sub(mul(D.Log2, inv(D.Log2)), D.One).abs().toNumber() < EPS_DD, 'x * inv(x) == 1');
  t.ok(add(D.Log2, neg(D.Log2)).isZero(), 'x + (-x) == 0');
  t.ok(sub(sqr(sqrt(D.from(2))), D.from(2)).abs().toNumber() < EPS_DD, 'sqrt(2)^2 == 2');
  t.ok(
    relErr(sqrt(D.from(2)), D.from('1.4142135623730950488016887242097')) < EPS_DD,
    'sqrt(2) accurate to 31 digits'
  );

  // Difference of squares: (pi + e)(pi - e) == pi^2 - e^2
  const lhs = mul(add(D.Pi, D.E), sub(D.Pi, D.E));
  const rhs = sub(sqr(D.Pi), sqr(D.E));
  t.ok(sub(lhs, rhs).abs().toNumber() < 1e-29, '(pi + e)(pi - e) == pi^2 - e^2');

  // fastAdd / fastSub
  const fa = D.Pi.clone().fastAdd(D.E).fastSub(D.E);
  t.ok(sub(fa, D.Pi).abs().toNumber() < 1e-30, 'fastAdd / fastSub accuracy');

  // Number-mixed kernels
  const nm = D.Pi.clone().mulNumber(3).addNumber(2.5).subNumber(2.5).divNumber(3);
  t.ok(sub(nm, D.Pi).abs().toNumber() < EPS_DD, 'mulNumber/addNumber/subNumber/divNumber round-trip');

  // Comparisons on `.lo` limb
  const onePlus = D.fromSum(1.0, 1e-28);
  t.ok(onePlus.gt(D.One), '1 + 1e-28 > 1');
  t.ok(D.One.lt(onePlus), '1 < 1 + 1e-28');
  t.ok(onePlus.ge(D.One) && !onePlus.le(D.One), 'ge / le distinguish lo limb');
  t.equal(cmp(onePlus, D.One), 1, 'cmp returns 1');
  t.equal(D.from(-0.0).sign(), 0, 'sign(-0) == 0');
  t.equal(D.fromSum(0.0, -1e-30).sign(), -1, 'sign(0, -1e-30) == -1');
  t.ok(D.Pi.clone().max(D.E).eq(D.Pi), 'max(Pi, E) == Pi');
  t.ok(D.Pi.clone().min(D.E).eq(D.E), 'min(Pi, E) == E');
});

test('fused Mandelbrot step Double.csqrAdd', t => {
  const cx = D.from('-0.743643887037158704752191506114774');
  const cy = D.from('0.131825904205311970493132056385139');
  const zx = new D(0, 0), zy = new D(0, 0);
  const rx = new D(0, 0), ry = new D(0, 0);

  for (let i = 0; i < 40; i++) {
    D.csqrAdd(zx, zy, cx, cy);
    // Reference step: (rx^2 - ry^2 + cx, 2*rx*ry + cy)
    const nx = sub(sqr(rx), sqr(ry)).add(cx);
    const ny = mul(rx, ry).mulNumber(2).add(cy);
    rx.copy(nx);
    ry.copy(ny);
  }
  t.ok(sub(zx, rx).abs().toNumber() < 1e-26, 'csqrAdd matches reference real part over 40 steps');
  t.ok(sub(zy, ry).abs().toNumber() < 1e-26, 'csqrAdd matches reference imag part over 40 steps');
});

test('transcendentals: sin, cos, exp, log, pow', t => {
  // sin & cos special angles
  t.equal(sin(D.Zero).toNumber(), 0, 'sin(0) == 0');
  t.ok(cos(D.Zero).eq(D.One), 'cos(0) == 1');

  const pi6 = div(D.Pi, D.from(6));
  const pi4 = div(D.Pi, D.from(4));
  const pi3 = div(D.Pi, D.from(3));
  const pi2 = div(D.Pi, D.from(2));

  t.ok(sub(sin(pi6), D.from(0.5)).abs().toNumber() < EPS_DD, 'sin(pi/6) == 0.5');
  t.ok(relErr(cos(pi6), div(sqrt(D.from(3)), D.from(2))) < EPS_DD, 'cos(pi/6) == sqrt(3)/2');
  t.ok(relErr(sin(pi4), div(sqrt(D.from(2)), D.from(2))) < EPS_DD, 'sin(pi/4) == sqrt(2)/2');
  t.ok(relErr(cos(pi4), div(sqrt(D.from(2)), D.from(2))) < EPS_DD, 'cos(pi/4) == sqrt(2)/2');
  t.ok(relErr(sin(pi3), div(sqrt(D.from(3)), D.from(2))) < EPS_DD, 'sin(pi/3) == sqrt(3)/2');
  t.ok(sub(cos(pi3), D.from(0.5)).abs().toNumber() < EPS_DD, 'cos(pi/3) == 0.5');
  t.ok(sub(sin(pi2), D.One).abs().toNumber() < EPS_DD, 'sin(pi/2) == 1');
  t.ok(cos(pi2).abs().toNumber() < EPS_DD, 'cos(pi/2) ~ 0');
  t.ok(sin(D.Pi).abs().toNumber() < EPS_DD, 'sin(pi) ~ 0');
  t.ok(sub(cos(D.Pi), D.from(-1)).abs().toNumber() < EPS_DD, 'cos(pi) == -1');

  // Large angle reduction: 10000*pi + pi/6
  const bigAngle = D.Pi.clone().mulNumber(10000).add(pi6);
  t.ok(sub(sin(bigAngle), D.from(0.5)).abs().toNumber() < 1e-26, 'sin(10000*pi + pi/6) == 0.5');

  // Very large angle reduction (> 1e13 triggers full Double division by pi/2)
  const hugeAngle = D.Pi.clone().mulNumber(1e15).add(pi3);
  t.ok(sub(cos(hugeAngle), D.from(0.5)).abs().toNumber() < 1e-14, 'cos(1e15*pi + pi/3) reduces accurately');

  // Pythagorean identity across quadrants
  for (const v of [-12.345, -2.1, -0.7, -1e-12, 0.37, 1.23, 4.56, 77.7]) {
    const x = D.from(v);
    const pyth = add(sqr(sin(x)), sqr(cos(x)));
    t.ok(sub(pyth, D.One).abs().toNumber() < EPS_DD, `sin^2 + cos^2 == 1 at x=${v}`);
  }

  // exp & log identities
  t.ok(exp(D.Zero).eq(D.One), 'exp(0) == 1');
  t.ok(relErr(exp(D.One), D.E) < EPS_DD, 'exp(1) == E');
  t.ok(relErr(exp(D.Log2), D.from(2)) < EPS_DD, 'exp(ln2) == 2');
  t.equal(log(D.One).toNumber(), 0, 'log(1) == 0');
  t.ok(relErr(log(D.E), D.One) < EPS_DD, 'log(E) == 1');
  t.ok(relErr(ln(D.from(2)), D.Log2) < EPS_DD, 'ln(2) == Log2');

  // pow & pown
  t.ok(pow(D.from(0), D.Zero).eq(D.One), '0^0 == 1');
  t.ok(pow(D.from(NaN), D.Zero).eq(D.One), 'NaN^0 == 1');
  t.equal(pow(D.from(-2), D.from(3)).toNumber(), -8, '(-2)^3 == -8');
  t.equal(pow(D.from(-2), D.from(-2)).toNumber(), 0.25, '(-2)^-2 == 0.25');
  t.ok(pow(D.from(-2), D.from(0.5)).isNaN(), '(-2)^0.5 is NaN');
  t.ok(relErr(pow(D.from(2), D.from(0.5)), sqrt(D.from(2))) < EPS_DD, '2^0.5 == sqrt(2)');
  t.ok(relErr(D.Pi.clone().pown(-3), div(D.One, mul(sqr(D.Pi), D.Pi))) < EPS_DD, 'Pi.pown(-3) == 1/Pi^3');
});

test('regression #37 & #98: exp and log across wide & extreme ranges (|x| >= 22)', t => {
  // Exact 36-digit references for |x| >= 22 where v1 bitwise `1 << n` & Pade failed
  const cases = [
    ['22', '3.58491284613159156168115994597842069e+9'],
    ['-22', '2.78946809286892480771891303064429321e-10'],
    ['31', '2.90488496652474252310856821116798257e+13'],
    ['32', '7.89629601826806951609780226351082242e+13'],
    ['50', '5.18470552858707246408745332293348538e+21'],
    ['-50', '1.92874984796391778301734281652701257e-22'],
    ['100', '2.68811714181613544841262555158001359e+43'],
    ['-100', '3.72007597602083596295969580386311834e-44'],
    ['500', '1.40359221785283741073977033284091208e+217'],
    ['-500', '7.12457640674128553154915737712275525e-218'],
  ];

  for (const [argStr, expectedStr] of cases) {
    const x = D.from(argStr);
    const y = exp(x);
    const expected = D.from(expectedStr);
    t.ok(relErr(y, expected) < 1e-31, `exp(${argStr}) accurate to >31 digits`);
    const back = log(y);
    t.ok(relErr(back, x) < 1e-30, `log(exp(${argStr})) == ${argStr}`);
  }

  // Overflow / underflow / non-finite boundaries
  t.equal(exp(D.from(710)).toNumber(), Infinity, 'exp(710) == Infinity');
  t.equal(exp(D.from(710)).lo, 0, 'exp(710).lo == 0 (not NaN)');
  t.equal(exp(D.from(-750)).toNumber(), 0, 'exp(-750) == 0');
  t.equal(exp(D.from(Infinity)).toNumber(), Infinity, 'exp(+Infinity) == +Infinity');
  t.equal(exp(D.from(-Infinity)).toNumber(), 0, 'exp(-Infinity) == 0');
  t.ok(exp(D.from(NaN)).isNaN(), 'exp(NaN) is NaN');

  // Extreme-exponent & near-1 logarithms
  const near1 = D.One.clone().addNumber(1e-25);
  t.ok(Math.abs(log(near1).toNumber() - 1e-25) < 1e-39, 'log(1 + 1e-25) preserves full precision');

  const ln10 = log(D.from(10));
  const log1e300 = log(D.from('1e300'));
  t.ok(relErr(log1e300, mul(D.from(300), ln10)) < 1e-30, 'log(1e300) accurate without e^y overflow');

  const log1em290 = log(D.from('1e-290'));
  t.ok(relErr(log1em290, mul(D.from(-290), ln10)) < 1e-30, 'log(1e-290) full 31-digit accuracy');

  // At 1e-300, `lo` sits in binary64 subnormal range (~78 bits total across hi+lo)
  const log1em300 = log(D.from('1e-300'));
  t.ok(relErr(log1em300, mul(D.from(-300), ln10)) < 1e-25, 'log(1e-300) accurate without e^y underflow');

  const subnormal = D.from(Number.MIN_VALUE); // 5e-324 = 2^-1074
  const expectedMinLog = D.Log2.clone().mulNumber(-1074);
  t.ok(relErr(log(subnormal), expectedMinLog) < 1e-30, 'log(Number.MIN_VALUE) == -1074 * ln(2)');

  t.equal(log(D.Zero).toNumber(), -Infinity, 'log(0) == -Infinity');
  t.ok(log(D.from(-1)).isNaN(), 'log(-1) is NaN');
  t.equal(log(D.from(Infinity)).toNumber(), Infinity, 'log(+Infinity) == +Infinity');
});

test('regression #82: exact fromString on >31-digit strings matches Double.Pi / Double.E to 0 ulp', t => {
  const piParsed = D.fromString('3.14159265358979323846264338327950288419716939937510');
  t.equal(piParsed.hi, D.Pi.hi, 'fromString(PI).hi === Double.Pi.hi');
  t.equal(piParsed.lo, D.Pi.lo, 'fromString(PI).lo === Double.Pi.lo (0 ulp drift)');

  const eParsed = D.fromString('2.71828182845904523536028747135266249775724709369995');
  t.equal(eParsed.hi, D.E.hi, 'fromString(E).hi === Double.E.hi');
  t.equal(eParsed.lo, D.E.lo, 'fromString(E).lo === Double.E.lo (0 ulp drift)');

  const piSci = D.fromString('314159265358979323846264338327950288419716939937510e-50');
  t.ok(piSci.eq(D.Pi), 'scientific notation 51-digit PI matches Double.Pi bit-for-bit');
});

test('regression #85: ordinal decimal printing via toString(digits)', t => {
  const third10 = D.from(1e10).divNumber(3);
  t.equal(third10.toString(31), '3333333333.333333333333333333333', '1e10 / 3 ordinal string');
  t.equal(D.Pi.toString(31), '3.141592653589793238462643383280', 'Pi.toString(31) round-half-even');
  t.equal(D.from('-0.000125').toString(), '-0.000125', 'small negative decimal');
  t.equal(D.Zero.toString(), '0', 'Zero.toString()');
  t.equal(D.from(Infinity).toString(), 'Infinity', 'Infinity.toString()');
  t.equal(D.from(-Infinity).toString(), '-Infinity', '-Infinity.toString()');
  t.equal(D.from(NaN).toString(), 'NaN', 'NaN.toString()');
});

test('regression #86: toExponential() and toString() preserve zero digits in large numbers', t => {
  const n1 = D.from('100000000000000000001');
  t.equal(n1.toString(21), '100000000000000000001', '21-digit integer with 19 internal zeros');
  t.equal(n1.toExponential(20), '1.00000000000000000001e20', 'toExponential preserves 19 internal zeros');

  const n2 = D.from('10203040506070809000');
  t.equal(n2.toString(20), '10203040506070809000', 'alternating and trailing zeros in toString');
  t.equal(n2.toExponential(19), '1.0203040506070809000e19', 'alternating and trailing zeros in toExponential');

  const n3 = D.from('-1.00500000000000000001e18');
  t.equal(n3.toExponential(20), '-1.00500000000000000001e18', 'negative large number with internal zeros');
});

test('regression #92: toExponential() and toString() on 0.1 + 0.2', t => {
  // Exact 106-bit decimal 0.1 + 0.2
  const exact03 = D.from('0.1').add(D.from('0.2'));
  t.equal(exact03.toString(), '0.3', 'Double.from("0.1") + Double.from("0.2") == "0.3"');
  t.equal(exact03.toExponential(30), '3.000000000000000000000000000000e-1', 'exact 0.3 toExponential(30)');

  // Binary64 0.1 + 0.2 in Double
  const f64Sum = new D(0.1).addNumber(0.2);
  const expStr = f64Sum.toExponential(30);
  t.ok(/^[+-]?\d\.\d{30}e[+-]?\d+$/.test(expStr), `valid exponential syntax: ${expStr}`);
  t.ok(expStr.startsWith('3.000000000000000166533453693773'), `exact binary64 0.1 + 0.2 expansion: ${expStr}`);
});

test('classic extended correctness tests (golden ratio, constants, round-trips)', t => {
  // Golden ratio phi = (sqrt(5) + 1) / 2
  const phi = D.from(5).sqrt().addNumber(1).divNumber(2);
  t.ok(sub(add(phi, D.One), sqr(phi)).abs().toNumber() < EPS_DD, 'phi^2 == phi + 1');
  t.ok(sub(inv(phi), sub(phi, D.One)).abs().toNumber() < EPS_DD, '1/phi == phi - 1');
  t.ok(sub(phi, D.from('1.6180339887498948482045868343656')).abs().toNumber() < EPS_DD, 'phi matches 31 digits');

  // Parsed arithmetic identities
  const prodPi = mul(
    D.from('4.7123889803846898576939650749192'),
    D.from('0.66666666666666666666666666666667')
  );
  t.ok(sub(prodPi, D.Pi).abs().toNumber() < EPS_DD, '(3*pi/2) * (2/3) == pi');

  const sumEPi = add(
    D.from('3.1415926535897932384626433832795'),
    D.from('2.7182818284590452353602874713526')
  );
  t.ok(sub(sumEPi, D.from('5.8598744820488384738229308546321')).abs().toNumber() < EPS_DD, 'pi + e');

  const sqrtPi = sqrt(D.from('3.1415926535897932384626433832795'));
  t.ok(sub(sqrtPi, D.from('1.7724538509055160272981674833411')).abs().toNumber() < EPS_DD, 'sqrt(pi)');

  // Double-double power inverse and integer pown
  const powRoundTrip = pow(pow(D.Pi, D.E), inv(D.E));
  t.ok(sub(powRoundTrip, D.Pi).abs().toNumber() < 1e-29, '(pi^e)^(1/e) == pi');
  t.ok(Math.abs(D.from(10).pown(20).toNumber() - 1e20) < EPS_DD, '10^20');
  t.ok(Math.abs(D.from(10).pown(-20).toNumber() - 1e-20) < EPS_DD, '10^-20');

  // 2**53 + 1 beyond IEEE-754 float64 precision & string round-trip
  const two53Plus1 = D.from('9007199254740992').add(D.One);
  t.equal(two53Plus1.toString(16), '9007199254740993', '2**53 + 1 exact integer');
  t.equal(two53Plus1.toExponential(15), '9.007199254740993e15', '2**53 + 1 toExponential(15)');
  const rtPi = D.from(D.Pi.toExponential(31));
  t.ok(sub(rtPi, D.Pi).abs().toNumber() < EPS_DD, 'Double -> toExponential -> Double round-trip');
});
