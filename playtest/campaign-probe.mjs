import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4178;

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

async function waitForPlaying(page, timeout = 15000) {
  await page.waitForFunction(
    () => { const s = window.__gametest.getState(); return !!s && s.phase === 'playing'; },
    { timeout }
  );
  await new Promise(r => setTimeout(r, 700));
}

async function testLevel(page, idx, expectedSnippet, shotPath) {
  await page.evaluate((level) => {
    window.__gametest.startLevel(level);
  }, idx);
  await page.evaluate(() => new Promise(r => setTimeout(r, 400)));
  await page.evaluate(() => window.__gametest.skipCutscene());
  await waitForPlaying(page);
  const state = await page.evaluate((snippet) => {
    const s = window.__gametest.getState();
    return {
      level: s.level,
      phase: s.phase,
      objective: s.objective,
      hasObjective: s.objective && s.objective.includes(snippet),
    };
  }, expectedSnippet);
  await page.screenshot({ path: shotPath, type: 'png' });
  await page.evaluate(() => window.__gametest.goMenu());
  await page.waitForSelector('#menu', { visible: true, timeout: 5000 });
  return state;
}

async function main() {
  await runBuild();
  const server = startStatic();
  const base = `http://localhost:${PORT}/`;
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  page.on('response', (res) => { if (res.status() >= 400) consoleErrors.push(`[http ${res.status()}] ${res.url()}`); });

  const results = { passed: false, timestamp: new Date().toISOString(), levels: [], saveContinue: null, consoleErrors };

  await page.goto(`${base}index.html`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#start-overlay', { visible: true, timeout: 10000 });
  await page.click('#start-overlay');
  await page.waitForSelector('#menu', { visible: true, timeout: 10000 });

  const levelChecks = [
    { idx: 0, snippet: 'Clear the dock perimeter', shot: 'playtest/campaign-level0.png' },
    { idx: 1, snippet: 'Stabilize the coolant cluster', shot: 'playtest/campaign-level1.png' },
    { idx: 2, snippet: 'Defend the seed until upload completes', shot: 'playtest/campaign-level2.png' },
  ];

  for (const { idx, snippet, shot } of levelChecks) {
    const state = await testLevel(page, idx, snippet, path.join(ROOT, shot));
    results.levels.push({ idx, ...state, expected: snippet, shot });
  }

  // Save → continue probe
  await page.evaluate(() => {
    localStorage.setItem('rift-runners-save', JSON.stringify({ level: 2, campaignStartedAt: Date.now() }));
  });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('#start-overlay', { visible: true, timeout: 10000 });
  await page.click('#start-overlay');
  await page.waitForSelector('#menu', { visible: true, timeout: 10000 });
  await page.evaluate(() => { window.__gametest.continueGame(); });
  await page.evaluate(() => new Promise(r => setTimeout(r, 400)));
  await page.evaluate(() => window.__gametest.skipCutscene());
  await waitForPlaying(page);
  results.saveContinue = await page.evaluate(() => {
    const s = window.__gametest.getState();
    return { level: s.level, phase: s.phase, objective: s.objective, hasLevel2: s.level === 2 };
  });
  await page.screenshot({ path: path.join(ROOT, 'playtest/campaign-continue.png'), type: 'png' });

  const levelsOk = results.levels.every(l => l.phase === 'playing' && l.hasObjective);
  const continueOk = results.saveContinue.phase === 'playing' && results.saveContinue.hasLevel2;
  results.passed = levelsOk && continueOk;

  fs.writeFileSync(path.join(ROOT, 'playtest/campaign-probe.json'), JSON.stringify(results, null, 2));
  console.log(`Campaign probe: ${results.passed ? 'PASS' : 'FAIL'}`);
  console.log('Report: playtest/campaign-probe.json');

  await browser.close();
  server.closeAllConnections();
  server.close();
  process.exit(results.passed ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
