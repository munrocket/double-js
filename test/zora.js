// Dual Node + Browser zora test harness.
// Node loads the installed `zora` (>= 6), which uses Promise.withResolvers (Node >= 22),
// so it is shimmed below to keep older runtimes working.
// Browsers load zora 5.x from jsDelivr: zora 6's ESM build imports `node:util`, which
// cannot be resolved in a browser.

if (typeof Promise.withResolvers !== 'function') {
  Promise.withResolvers = function withResolvers() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}

const ZORA_BROWSER_VERSION = '5.2.0';
const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

const { createHarness, createTAPReporter } = await import(
  isBrowser
    ? `https://cdn.jsdelivr.net/npm/zora@${ZORA_BROWSER_VERSION}/dist/index.js`
    : 'zora'
);

const harness = createHarness();
const test = harness.test.bind(harness);
test.skip = harness.skip.bind(harness);
test.only = harness.only.bind(harness);

let started = false;
export async function report() {
  if (started) return;
  started = true;
  let failed = false;
  const tapReporter = createTAPReporter();
  const trackingReporter = async (stream) => {
    async function* tapStream() {
      for await (const msg of stream) {
        if (
          (msg.type === 'ASSERTION' && msg.data && msg.data.pass === false) ||
          msg.type === 'BAIL_OUT'
        ) {
          failed = true;
        }
        yield msg;
      }
    }
    await tapReporter(tapStream());
  };
  await harness.report({ reporter: trackingReporter });
  if (failed && !isBrowser && typeof process !== 'undefined') {
    process.exitCode = 1;
  }
}

setTimeout(() => {
  report();
}, 0);

export { test };
