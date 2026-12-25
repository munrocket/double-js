import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function serve() {
  const server = http.createServer((req, res) => {
    const clean = decodeURIComponent(String(req.url || '/').split('?')[0]);
    const file = path.join(ROOT, clean === '/' ? 'index.html' : clean);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function launchBrowser() {
  try {
    const { chromium } = await import('playwright');
    return { kind: 'playwright', browser: await chromium.launch({ headless: true }) };
  } catch {}
  try {
    const puppeteer = (await import('puppeteer')).default;
    return { kind: 'puppeteer', browser: await puppeteer.launch({ headless: 'new' }) };
  } catch {}
  throw new Error('Install playwright or puppeteer to run headless browser e2e tests.');
}

const { server, port } = await serve();
const { browser } = await launchBrowser();
let exitCode = 1;

try {
  const page = await browser.newPage();
  let sawSummary = false;
  let failed = false;

  page.on('console', msg => {
    const text = msg.text();
    console.log(text);
    if (/^not ok\b/m.test(text)) failed = true;
    const m = /^# fail\s+(\d+)/m.exec(text);
    if (m) {
      sawSummary = true;
      if (Number(m[1]) > 0) failed = true;
    }
  });
  page.on('pageerror', err => {
    console.error(err);
    failed = true;
  });

  await page.goto(`http://127.0.0.1:${port}/test/e2e.html`, { waitUntil: 'networkidle' }).catch(() =>
    page.goto(`http://127.0.0.1:${port}/test/e2e.html`)
  );

  const deadline = Date.now() + 15000;
  while (!sawSummary && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 100));
  }

  if (sawSummary && !failed) {
    console.log('\x1b[32mSUCCESS!\x1b[0m');
    exitCode = 0;
  }
} finally {
  await browser.close();
  server.close();
}

process.exit(exitCode);
