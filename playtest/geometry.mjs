import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4176;

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

function startStatic() {
  const server = http.createServer((req, res) => {
    let url = new URL(req.url, `http://localhost`).pathname;
    if (url === '/') url = '/index.html';
    const file = path.join(DIST, decodeURIComponent(url));
    if (!file.startsWith(DIST)) {
      res.writeHead(403); res.end('Forbidden'); return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(file).toLowerCase();
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      res.writeHead(200); res.end(data);
    });
  }).listen(PORT);
  return server;
}

function runBuild() {
  return new Promise((resolve, reject) => {
    const p = spawn('npm', ['run', 'build', '--workspace=client'], { cwd: ROOT, stdio: 'inherit' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build exit ${code}`))));
  });
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  await runBuild();
  const server = startStatic();
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (msg) => { const t = `[${msg.type()}] ${msg.text()}`; logs.push(t); });
  page.on('pageerror', (err) => { const t = `[pageerror] ${err.message}`; logs.push(t); });
  page.on('response', (res) => { if (res.status() >= 400) { logs.push(`[http ${res.status()}] ${res.url()}`); } });

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await wait(2000);
  await page.evaluate(() => { if (window.__gametest?.startOverlay) window.__gametest.startOverlay(); });
  await wait(500);

  await page.evaluate(() => { if (window.__gametest?.startSolo) void window.__gametest.startSolo(); });
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'briefing', { timeout: 15000 });
  await wait(1000);
  await page.evaluate(() => { if (window.__gametest?.skipCutscene) window.__gametest.skipCutscene(); });
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'playing', { timeout: 15000 });
  await wait(500);

  // Run the in-app geometry check
  const report = await page.evaluate(() => {
    if (!window.__gametest?.geometryCheck) throw new Error('geometryCheck not exposed');
    return window.__gametest.geometryCheck();
  });

  const screenshot = path.join(ROOT, 'playtest', 'verify-geometry.png');
  await page.screenshot({ path: screenshot });

  await browser.close();
  server.close();

  const out = {
    ...report,
    screenshot,
    logs,
  };
  fs.writeFileSync(path.join(ROOT, 'playtest', 'geometry-report.json'), JSON.stringify(out, null, 2));
  console.log(`Geometry report: passed=${out.passed}`);
  for (const c of out.checks) console.log(`  ${c.name}: ${c.pass ? 'PASS' : 'FAIL'}`);
  console.log(`  screenshot: ${screenshot}`);
  if (!out.passed) process.exit(1);
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
