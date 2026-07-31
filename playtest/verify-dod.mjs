import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4175;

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

function waitFor(page, predicate, timeout = 10000) {
  return page.waitForFunction(predicate, { timeout });
}

async function main() {
  await runBuild();
  const server = startStatic();

  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (msg) => {
    const text = `[${msg.type()}] ${msg.text()}`;
    logs.push(text);
  });
  page.on('pageerror', (err) => {
    const text = `[pageerror] ${err.message}`;
    logs.push(text);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      const text = `[http ${res.status()}] ${res.url()}`;
      logs.push(text);
    }
  });

  const results = {
    build: true,
    hostingToast: null,
    pause: null,
    revive: null,
    settingsFullscreen: null,
    errors: [],
    screenshots: {},
  };

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await wait(2000);

  await page.evaluate(() => { if (window.__gametest?.startOverlay) window.__gametest.startOverlay(); });
  await wait(800);

  // 1. Co-op host + copy-toast verification
  await page.evaluate(() => {
    const hostBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent && b.textContent.includes('Host Co-op'));
    if (hostBtn) hostBtn.click();
  });
  await wait(2500);
  const hostShot = path.join(ROOT, 'playtest', 'verify-hosting.png');
  await page.screenshot({ path: hostShot });
  results.screenshots.hosting = hostShot;

  await page.evaluate(() => {
    const copyBtn = Array.from(document.querySelectorAll('#hosting button')).find((b) =>
      b.textContent === 'Copy');
    if (copyBtn) copyBtn.click();
  });
  await wait(400);
  const toastShot = path.join(ROOT, 'playtest', 'verify-toast-copy.png');
  await page.screenshot({ path: toastShot });
  results.screenshots.toastCopy = toastShot;

  const toastText = await page.evaluate(() => {
    const t = document.getElementById('toast-stack');
    return t ? t.textContent : null;
  });
  results.hostingToast = !!toastText && (toastText.includes('copied') || toastText.includes('Copy') || toastText.includes('failed'));
  logs.push(`[host toast text] ${toastText}`);
  if (!results.hostingToast) results.errors.push('Expected a copy toast after clicking Copy');

  // Cancel host and return to menu
  await page.evaluate(() => {
    const cancel = Array.from(document.querySelectorAll('#hosting button')).find((b) =>
      b.textContent === 'Cancel');
    if (cancel) cancel.click();
  });
  await wait(500);

  // 2. Start gameplay
  await page.evaluate(() => { if (window.__gametest?.startSolo) void window.__gametest.startSolo(); });
  await waitFor(page, () => window.__gametest?.getState?.()?.phase === 'briefing');
  await wait(500);
  await page.evaluate(() => { if (window.__gametest?.skipCutscene) window.__gametest.skipCutscene(); });
  await waitFor(page, () => window.__gametest?.getState?.()?.phase === 'playing');
  await wait(500);

  const overlayShot = path.join(ROOT, 'playtest', 'verify-first-run-overlay.png');
  await page.screenshot({ path: overlayShot });
  results.screenshots.firstRunOverlay = overlayShot;

  // Move/fire for a lively gameplay screenshot
  await page.evaluate(() => {
    if (window.__gametest?.setInput) window.__gametest.setInput({ dx: 0.3, dz: 0.2, yaw: 0.05, fire: true });
  });
  await wait(1500);
  const gameShot = path.join(ROOT, 'playtest', 'verify-gameplay.png');
  await page.screenshot({ path: gameShot });
  results.screenshots.gameplay = gameShot;

  await page.evaluate(() => { if (window.__gametest?.clearInput) window.__gametest.clearInput(); });
  await wait(300);

  // 3. Pause overlay (dim/blur/audio duck)
  await page.keyboard.press('Escape');
  await wait(600);
  const pauseShot = path.join(ROOT, 'playtest', 'verify-pause.png');
  await page.screenshot({ path: pauseShot });
  results.screenshots.pause = pauseShot;

  const pauseVisible = await page.evaluate(() => {
    const el = document.getElementById('pause');
    return el && el.style.display !== 'none';
  });
  results.pause = pauseVisible;
  if (!pauseVisible) results.errors.push('Pause overlay not visible after Esc');

  // 4. Revive feedback (red down light + progress bar) — use hook-only pause so overlay does not hide it
  await page.keyboard.press('Escape'); // resume and hide overlay
  await wait(600);
  await page.evaluate(() => { if (window.__gametest?.pauseGame) window.__gametest.pauseGame(); });
  await wait(300);
  await page.evaluate(() => {
    const state = window.__gametest.getState();
    const p = state?.players?.[0] || { x: 0, z: 0 };
    const x = p.x, z = p.z;
    if (window.__gametest?.setCamera) window.__gametest.setCamera(x + 3, 8, z + 3, x, 2.5, z);
  });
  await wait(200);
  await page.evaluate(() => {
    if (window.__gametest?.setPlayerDown) window.__gametest.setPlayerDown(0, true, 2.5);
  });
  await wait(300);
  const reviveShot = path.join(ROOT, 'playtest', 'verify-revive.png');
  await page.screenshot({ path: reviveShot });
  results.screenshots.revive = reviveShot;

  const playerDown = await page.evaluate(() => {
    const state = window.__gametest?.getState?.();
    return !!(state?.players?.[0]?.down);
  });
  results.revive = playerDown;
  if (!playerDown) results.errors.push('Player not marked down for revive screenshot');

  // 5. Settings fullscreen toggle
  await page.evaluate(() => { if (window.__gametest?.goMenu) window.__gametest.goMenu(); });
  await wait(500);
  await page.evaluate(() => { if (window.__gametest?.openSettings) window.__gametest.openSettings(); });
  await wait(600);

  await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('#settings label'));
    const fsLabel = labels.find((l) => l.textContent.includes('Fullscreen'));
    const cb = fsLabel?.querySelector('input[type=checkbox]');
    if (cb) {
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await wait(200);
  const fullscreenShot = path.join(ROOT, 'playtest', 'verify-settings-fullscreen.png');
  await page.screenshot({ path: fullscreenShot });
  results.screenshots.settingsFullscreen = fullscreenShot;

  await page.evaluate(() => {
    const saveBtn = Array.from(document.querySelectorAll('#settings button')).find((b) =>
      b.textContent === 'Save');
    if (saveBtn) saveBtn.click();
  });
  await wait(400);

  const settingsJSON = await page.evaluate(() => localStorage.getItem('rift-runners-settings'));
  try {
    const parsed = settingsJSON ? JSON.parse(settingsJSON) : {};
    results.settingsFullscreen = parsed.fullscreen === true;
    if (!results.settingsFullscreen) results.errors.push(`Fullscreen not persisted; settings=${settingsJSON}`);
  } catch (e) {
    results.settingsFullscreen = false;
    results.errors.push(`Failed to parse settings: ${settingsJSON}`);
  }

  await browser.close();
  server.close();

  results.logs = logs;
  fs.writeFileSync(path.join(ROOT, 'playtest', 'verify-dod-report.json'), JSON.stringify(results, null, 2));
  console.log('Definition-of-Done verification results:');
  for (const [k, v] of Object.entries(results.screenshots)) console.log(`  ${k}: ${v}`);
  console.log(`  hostingToast=${results.hostingToast} pause=${results.pause} revive=${results.revive} fullscreen=${results.settingsFullscreen}`);
  if (results.errors.length) {
    console.log('Errors:');
    for (const e of results.errors) console.log('  - ' + e);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
