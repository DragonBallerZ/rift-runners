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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function snap(page, name) {
  const p = path.join(ROOT, 'playtest', `${name}.png`);
  await page.screenshot({ path: p });
  console.log('screenshot:', p);
  return p;
}

async function evalInput(page, fn) {
  await page.evaluate(fn);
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
    console.log(text);
  });
  page.on('pageerror', (err) => {
    const text = `[pageerror] ${err.message}`;
    logs.push(text);
    console.log(text);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      const text = `[http ${res.status()}] ${res.url()}`;
      logs.push(text);
      console.log(text);
    }
  });

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await wait(2000);
  await snap(page, 'explore-menu');

  // Menu -> settings -> back
  await page.evaluate(() => { if (window.__gametest && __gametest.openSettings) __gametest.openSettings(); });
  await wait(1200);
  await snap(page, 'explore-settings');
  const settingsState = await page.evaluate(() => window.__gametest?.getState?.());
  console.log('settings state', JSON.stringify(settingsState));

  // close settings by pressing Escape in page
  await page.keyboard.press('Escape');
  await wait(800);
  await snap(page, 'explore-post-settings');

  // start solo
  await page.evaluate(() => { if (window.__gametest && __gametest.startSolo) __gametest.startSolo(); });
  await wait(1500);
  await snap(page, 'explore-briefing');

  // skip cutscene
  await page.evaluate(() => { if (window.__gametest && __gametest.skipCutscene) __gametest.skipCutscene(); });
  await wait(1200);
  await snap(page, 'explore-gameplay1');

  // move and shoot
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => { if (window.__gametest && __gametest.setInput) __gametest.setInput({ dx: 0.8, dz: 0.4, yaw: 0.06, fire: true }); });
    await wait(400);
    await page.evaluate(() => { if (window.__gametest && __gametest.setInput) __gametest.setInput({ dx: -0.6, dz: 0.3, yaw: -0.05, fire: true }); });
    await wait(400);
  }
  await page.evaluate(() => { if (window.__gametest && __gametest.setInput) __gametest.setInput({ dx: 0, dz: 0, yaw: 0, fire: false }); });
  await wait(800);
  await snap(page, 'explore-gameplay2');

  // Press Escape to pause
  await page.keyboard.press('Escape');
  await wait(1200);
  await snap(page, 'explore-pause');

  // Resume by clicking center resume button using page.evaluate to send input
  // Try clicking resume via UI
  const resumed = await page.evaluate(() => {
    const resumeBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.toLowerCase().includes('resume'));
    if (resumeBtn) { resumeBtn.click(); return true; }
    return false;
  });
  console.log('resume clicked:', resumed);
  await wait(1200);
  await snap(page, 'explore-resumed');

  // open settings from pause by pressing Escape then click settings
  await page.keyboard.press('Escape');
  await wait(1200);
  const settingsOpened = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.toLowerCase().includes('settings'));
    if (btn) { btn.click(); return true; }
    return false;
  });
  console.log('settings opened from pause:', settingsOpened);
  await wait(1200);
  await snap(page, 'explore-pause-settings');
  // toggle audio? click all visible toggles
  await page.evaluate(() => {
    document.querySelectorAll('button, input[type="checkbox"]').forEach(el => {
      if (el.textContent.toLowerCase().includes('music') || el.textContent.toLowerCase().includes('sfx') || el.textContent.toLowerCase().includes('sound') || el.textContent.toLowerCase().includes('voice')) {
        el.click();
      }
    });
  });
  await wait(600);
  await snap(page, 'explore-pause-settings-toggled');

  // back / close settings
  await page.keyboard.press('Escape');
  await wait(800);
  // Return to menu
  const toMenu = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.toLowerCase().includes('menu') || b.textContent.toLowerCase().includes('quit'));
    if (btn) { btn.click(); return btn.textContent; }
    return null;
  });
  console.log('to menu:', toMenu);
  await wait(1200);
  await snap(page, 'explore-back-to-menu');

  // Continue game
  const hasContinue = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.toLowerCase().includes('continue'));
    return !!btn;
  });
  console.log('continue button present:', hasContinue);
  if (hasContinue) {
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.toLowerCase().includes('continue'));
      if (btn) btn.click();
    });
    await wait(1500);
    await snap(page, 'explore-continue');
  }

  const state = await page.evaluate(() => window.__gametest?.getState?.());
  console.log('final state', JSON.stringify(state));

  await browser.close();
  server.close();

  fs.writeFileSync(path.join(ROOT, 'playtest', 'explore-log.json'), JSON.stringify({ logs, state }, null, 2));
  console.log('explore done');
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
