// Dual Node + Browser zora test harness.
// Loads zora from node_modules in Node and from jsDelivr CDN in browsers (e.g. GitHub Pages).

const ZORA_VERSION = '5.1.0';
const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

const { createHarness, createTAPReporter } = await import(
  isBrowser
    ? `https://cdn.jsdelivr.net/npm/zora@${ZORA_VERSION}/dist/index.js`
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
