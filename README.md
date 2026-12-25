# double.js [![bundlephobia](https://badgen.net/bundlephobia/minzip/double.js)](https://bundlephobia.com/result?p=double.js) [![CI](https://github.com/munrocket/double.js/actions/workflows/ci.yml/badge.svg)](https://github.com/munrocket/double.js/actions/workflows/ci.yml)

Zero-allocation 106-bit IEEE-754 floating-point expansion (~31.9 accurate decimal digits), also known as **double-double** arithmetic or emulated `float128`.

`double.js` v2 numbers are stored as an unevaluated sum `hi + lo` (`|lo| <= 0.5 ulp(hi)`) of two hardware IEEE-754 `float64` values using Error-Free Transformations (Knuth/Møller `TwoSum` and Dekker/Veltkamp `TwoProd`), delivering orders-of-magnitude higher speed than digit-array `BigDecimal` libraries.

> **Need >31 digits or WebGPU support?**
> Check out **[jampary](https://github.com/munrocket/jampary)** — a multi-precision arithmetic library with a unified `Real` API across `F64` (15 digits), `F64x2` (31 digits), `F64x3` (47 digits), `F64x4` (63 digits), unbounded `BigInt` binary `Fixed` precision, and **WebGPU / WGSL** shaders (`f32x2`, `f32x3`, `f32x4`, `fixed`).

---

## Benchmark

![](https://i.imgur.com/dXeSYKO.png)

You can check [quality / performance](https://munrocket.github.io/double-js/test/bench/bench.html) and [correctness](https://munrocket.github.io/double-js/test/e2e.html) of `double.js` library in your browser.

---

## Install

```bash
npm install double.js
```

ESM-only package: `import` in Node/bundlers, `dist/double.js` for a browser `<script>` global, plus TypeScript types in `dist/double.d.ts`. There is no CommonJS build.

---

## Usage

### ES Modules / TypeScript

```js
import { Double, add, sub, mul, div, sqrt, sin, cos, exp, log, pow } from 'double.js';

// Exact 106-bit decimal parsing (use strings for non-dyadic decimals like 0.1)
const a = Double.from('0.3');
const b = Double.from('0.1');
console.log(sub(a, b).toString());       // "0.2"

// High-precision transcendentals (~31 digits across full float64 range)
const x = exp(Double.from(50));
console.log(x.toString(31));             // "5184705528587072464087.453322933"
console.log(log(x).toString());          // "50"

// Hot-loop zero-allocation style (instance methods mutate `this`)
const out = new Double();
out.copy(a).sqr().addNumber(10).sqrt();  // out = sqrt(a^2 + 10)
```

### Browser (CDN)

```html
<script src="https://unpkg.com/double.js/dist/double.js"></script>
<script>
  const { Double, sin, Pi } = DoubleJS; // `Double` is also exposed on `window.Double`
  const half = sin(Pi().divNumber(6));
  console.log(half.toString()); // "0.5"
</script>
```

---

## Mutation & Zero-Allocation Design

`double.js` v2 follows the zero-allocation convention from [jampary](https://github.com/munrocket/jampary):

1. **Instance methods mutate `this` in-place** and return `this` (zero allocations in hot loops):
   ```js
   out.copy(z).sqr().add(c);       // mutates `out`; `z` and `c` are untouched
   const sum = a.clone().add(b);   // `a` stays unchanged; `sum` is a new Double
   ```
2. **Free functions allocate a new `Double`** and leave inputs unchanged (or write into an optional `out` destination):
   ```js
   const s = add(a, b);            // allocates new Double; `a` and `b` unchanged
   const y = sin(x);               // allocates new Double
   sin(x, out);                    // writes into `out` (zero allocations)
   ```
3. **Static kernels write directly into `out`** with zero allocations:
   ```js
   Double.add(a, b, out);          // out <- a + b
   Double.mulNumber(a, 2.5, out);  // out <- a * 2.5
   Double.csqrAdd(zx, zy, cx, cy); // fused Mandelbrot step: z <- z^2 + c
   ```

---

## API Summary

### Construction & Conversion
- `new Double(hi = 0, lo = 0)` — monomorphic zero-overhead constructor from raw `hi`, `lo` limbs.
- `Double.from(v)` / `d.from(v)` — coerce `string | number | bigint | Double | [hi, lo] | { hi, lo } | { bn, bits }`.
- `Double.fromString(str)` — exact 106-bit round-half-to-even decimal & scientific parser.
- `Double.fromNumber(n)`, `Double.fromParts(hi, lo, out?)`, `Double.fromSum(a, b, out?)`, `Double.fromMul(a, b, out?)`, `Double.fromSqr(a, out?)`, `Double.fromBigIntFixed(bn, bits, out?)`.
- `d.set(hi, lo?)`, `d.copy(other)`, `d.clone()`, `Double.clone(d)`, `clone(d)`.
- `d.toNumber()`, `d.toParts(out?)`, `d.toBigIntFixed(bits)`, `d.frexp(out?)`, `d.log10Abs()`, `d.negLog10Abs()`.

### Formatting
- `d.toString(digits?)` — ordinal decimal string (switches to scientific notation only for `|exp10| >= 300`).
- `d.toScientific(digits?)` — scientific notation with `digits` significant digits.
- `d.toExponential(precision?)` — standard JS-style exponential string with `precision` digits after the decimal point.

### Arithmetic & Comparisons
- **Instance (mutating `this`)**: `add`, `sub`, `fastAdd`, `fastSub`, `mul`, `div`, `addNumber`, `subNumber`, `mulNumber`, `divNumber`, `addFrom`, `subFrom`, `mulFrom`, `divFrom`, `abs`, `neg`, `inv`, `sqr`, `sqrt`, `max`, `min`.
- **Transcendentals (mutating `this`)**: `sin`, `cos`, `exp`, `log` (alias `ln`), `pow`, `pown`.
- **Free functions (allocating unless `out` passed)**: `add`, `sub`, `mul`, `div`, `abs`, `neg`, `inv`, `sqr`, `sqrt`, `cmp`, `sin`, `cos`, `exp`, `log`, `ln`, `pow`, `Pi()`, `E()`, `Ln2()`.
- **Comparisons**: `cmp`, `eq`, `ne`, `gt`, `lt`, `ge`, `le`, `sign`, `isZero`, `isNaN`, `isFinite`.
- **Frozen Constants**: `Double.Zero`, `Double.One`, `Double.Pi`, `Double.E`, `Double.Log2` (`Double.Ln2`). *(Clone before calling mutating methods on constants, e.g. `Double.Pi.clone().mulNumber(2)` or `Pi().mulNumber(2)`.)*

---

## Migrating from v1 to v2

- **Constructor**: `new Double(hi, lo)` now takes raw `float64` limbs directly for monomorphic speed. Replace `new Double('0.1')` / `new Double([hi, lo])` / `new Double(other)` with `Double.from('0.1')`, `Double.from([hi, lo])`, and `other.clone()`.
- **In-place mutation**: Instance methods (`a.add(b)`, `a.mul(b)`, `a.exp()`, etc.) now **mutate `a`** instead of allocating on every call. Use free functions (`add(a, b)`, `mul(a, b)`, `exp(a)`) or `a.clone().add(b)` when immutability is desired.
- **Number operands**: Binary methods like `a.add(b)` expect a `Double` and throw `TypeError` on raw numbers; use `a.addNumber(10)` (zero-alloc) or `a.addFrom(10)`.
- **ESM-only package**: CommonJS `require('double.js')` is no longer supported. Use `import` (or the `dist/double.js` browser `<script>` global).
- **GPU & higher precision**: Experimental WebGL, WebGPU, and AssemblyScript/Wasm files were removed in v2. Use **[jampary](https://github.com/munrocket/jampary)** for `F64x3` (47 digits), `F64x4` (63 digits), arbitrary-precision `Fixed`, and production WebGPU/WGSL shaders.

---

## Higher Precision & WebGPU: Jampary

If 31 decimal digits aren't enough or you want GPU-accelerated extended precision in WebGPU/WGSL:

- **[munrocket/jampary](https://github.com/munrocket/jampary)** — unified multi-precision CPU + WebGPU library:
  - **CPU tiers**: `F64` (15 digits) · `F64x2` (31 digits) · `F64x3` (47 digits) · `F64x4` (63 digits) · `Fixed` (unbounded `BigInt` precision).
  - **WebGPU / WGSL**: `f32`, `f32x2`, `f32x3`, `f32x4`, and `fixed` shader preludes with automatic hardware/software FMA support.
  - [Live Benchmarks & Demos](https://munrocket.github.io/jampary/#benchmark)

---

## Acknowledgements

Special thanks to [Jeffrey Sarnoff](https://github.com/JeffreySarnoff) for books and algorithms, [Sergey Yanovich](https://github.com/yanovich) and [Yaffle](https://github.com/Yaffle) for discussions and contributions to earlier versions.

v2 was driven by the accuracy reports filed on this repo — thanks to [@donhatch](https://github.com/donhatch) (#98), [@KurtPreston](https://github.com/KurtPreston) (#92), [@woodholly](https://github.com/woodholly) (#85, #86), [@jacobmadsen](https://github.com/jacobmadsen) (#82), [@yanovich](https://github.com/yanovich) (#28, #37), and [@lvlte](https://github.com/lvlte) (#93).

## References

1. M. Joldes, J.-M. Muller, V. Popescu. *Tight and rigorous error bounds for basic building blocks of double-word arithmetic*, ACM TOMS, 2017. [[PDF](https://hal.archives-ouvertes.fr/hal-01351529v3/document)]
2. J.-M. Muller, N. Brisebarre, F. de Dinechin, et al. *Handbook of Floating-Point Arithmetic*, Chapter 14, 2010.
3. T. J. Dekker. *A floating-point technique for extending the available precision*, Numerische Mathematik, 1971.
4. D. Monniaux. *The pitfalls of verifying floating-point computations*, ACM TOPLAS, 2008. [[PDF](https://hal.archives-ouvertes.fr/hal-00128124/file/floating-point-article.pdf)]
5. Y. Hida, X. S. Li, D. H. Bailey. *Algorithms for Quad-Double Precision Floating Point Arithmetic*, ARITH-15, 2001. [[PDF](https://portal.nersc.gov/project/sparse/xiaoye-web/arith15.pdf)]
