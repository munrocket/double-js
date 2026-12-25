import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import * as esm from '../dist/double.esm.js';
import DefaultDouble from '../dist/double.esm.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// 1. ESM bundle check
assert.equal(typeof esm.Double, 'function', 'ESM exports Double class');
assert.equal(DefaultDouble, esm.Double, 'ESM default export is Double');
assert.equal(typeof esm.exp, 'function', 'ESM exports free math functions');
assert.equal(esm.Double.from('0.1').add(esm.Double.from('0.2')).toString(), '0.3', 'ESM 0.1 + 0.2 == 0.3');
assert.ok(
  esm.sub(esm.log(esm.exp(esm.Double.from(50))), esm.Double.from(50)).abs().toNumber() < 1e-28,
  'ESM log(exp(50)) == 50'
);

// 2. Browser IIFE global bundle check (`dist/double.js`)
const browserCode = fs.readFileSync(path.join(here, '../dist/double.js'), 'utf8');
const sandbox = {};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.runInNewContext(browserCode, sandbox);

assert.equal(typeof sandbox.Double, 'function', 'Browser bundle attaches globalThis.Double');
assert.equal(typeof sandbox.DoubleJS, 'object', 'Browser bundle attaches globalThis.DoubleJS');
assert.equal(sandbox.DoubleJS.Double, sandbox.Double, 'DoubleJS.Double === Double');

const browserPi = sandbox.Double.fromString('3.14159265358979323846264338327950288419716939937510');
assert.equal(browserPi.hi, sandbox.Double.Pi.hi, 'Browser Double.Pi.hi exact');
assert.equal(browserPi.lo, sandbox.Double.Pi.lo, 'Browser Double.Pi.lo exact');

// 3. No CommonJS build artifacts should ship
assert.equal(fs.existsSync(path.join(here, '../dist/double.cjs')), false, 'no CommonJS bundle is emitted');

// 4. TypeScript declarations presence check
const dtsPath = path.join(here, '../dist/double.d.ts');
assert.ok(fs.existsSync(dtsPath), 'dist/double.d.ts exists');
const dts = fs.readFileSync(dtsPath, 'utf8');
assert.ok(dts.includes('export declare class Double'), 'double.d.ts declares Double class');
assert.ok(dts.includes('export declare function exp'), 'double.d.ts declares free math functions');

// 5. Browser benchmark (`test/bench/bench.html` + `bench.js`) & correctness (`test/e2e.html`) check
const benchHtml = fs.readFileSync(path.join(here, './bench/bench.html'), 'utf8');
assert.ok(benchHtml.includes('../../dist/double.js'), 'bench.html loads dist/double.js');
assert.ok(benchHtml.includes('./bench.js'), 'bench.html loads bench.js');

// Every CDN script must resolve to a browser (UMD/IIFE) build. Package roots such as
// `unpkg.com/bignumber.js` now redirect to CommonJS files that throw "Can't find variable: module".
const cdnSrcs = [...benchHtml.matchAll(/<script src="(https:\/\/[^"]+)"/g)].map(m => m[1]);
for (const src of cdnSrcs) {
  assert.ok(!src.endsWith('.cjs'), `bench.html CDN script is not a CommonJS build: ${src}`);
  if (src.includes('unpkg.com')) {
    assert.ok(
      /@\d+\.\d+\.\d+\//.test(src),
      `bench.html pins a CDN version so a redirect cannot swap in a CJS build: ${src}`
    );
  }
}

const e2eHtml = fs.readFileSync(path.join(here, './e2e.html'), 'utf8');
assert.ok(e2eHtml.includes('./test.js'), 'e2e.html loads ./test.js');

const benchCode = fs.readFileSync(path.join(here, './bench/bench.js'), 'utf8');
vm.runInNewContext(benchCode, sandbox);
assert.equal(typeof sandbox.withDoubleJs, 'function', 'bench.js defines withDoubleJs');
assert.equal(typeof sandbox.mandelbrotSplitTest, 'function', 'bench.js defines mandelbrotSplitTest');

// GitHub Pages caches for 10 minutes, so a page can pair with a stale bundle. Both files
// must detect that and show a reload hint rather than throwing a bare ReferenceError.
assert.ok(
  benchHtml.includes("typeof Double === 'undefined'"),
  'bench.html detects a stale dist/double.js that assigns no global'
);
assert.ok(
  benchCode.includes('bench.js is out of date'),
  'bench.js detects a stale copy missing the globals it needs'
);
assert.ok(benchHtml.includes('id="stale"'), 'bench.html renders the stale-cache hint');

const buf = { width: 15, height: 10, data: new Uint8ClampedArray(15 * 10 * 4) };
const target = { x: -1.7490863748149415, y: -1e-25, dx: 3e-15, dy: 2e-15 };
sandbox.mandelbrotSplitTest(sandbox.withDoubleJs, sandbox.withNumber, 200, target, buf, { i: 0, j: 0, id: 0 });
assert.equal(buf.data[3], 255, 'bench.js mandelbrotSplitTest renders alpha channel');

// The landing page must reach the demos with a relative URL: GitHub Pages serves it
// from /double-js/, so an absolute "/test/..." redirect would 404.
const landing = fs.readFileSync(path.join(here, '../index.html'), 'utf8');
assert.ok(landing.includes('test/bench/bench.html'), 'index.html links the benchmark');
assert.ok(!landing.includes('"/test/'), 'index.html redirect is relative, not root-absolute');

// Pages publishes a staged copy of the repo, so every page must be reachable from it.
const pagesWorkflow = fs.readFileSync(path.join(here, '../.github/workflows/pages.yml'), 'utf8');
assert.ok(pagesWorkflow.includes('cp -r dist test _site/'), 'pages workflow publishes dist/ and test/');

console.log('# ESM, Browser IIFE, Benchmark, and TypeScript declaration smoke tests passed');
