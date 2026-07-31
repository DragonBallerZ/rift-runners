import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4175;
const OUTDIR = path.join(ROOT, 'playtest', 'manual');
fs.mkdirSync(OUTDIR, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
};

function startStatic() {
  return http.createServer((req, res) => {
    let url = new URL(req.url, `http://localhost`).pathname;
    if (url === '/') url = '/index.html';
    const file = path.join(DIST, decodeURIComponent(url));
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end('Forbidden'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(file).toLowerCase();
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      res.writeHead(200); res.end(data);
    });
  }).listen(PORT);
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const shot = async (page, name) => {
  const p = path.join(OUTDIR, `${name}.png`);
  await page.screenshot({ path: p });
  return p;
};
const invoke = async (page, fn, ...args) => page.evaluate((f, a) => { const g = window.__gametest; if (g && g[f]) g[f](...a); }, fn, args);

(async () => {
  const server = startStatic();
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', msg => { const t = `[${msg.type()}] ${msg.text()}`; logs.push(t); });
  page.on('pageerror', err => { const t = `[pageerror] ${err.message}`; logs.push(t); });
  page.on('response', res => { if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`); });

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await wait(2000);

  await shot(page, '00-initial');
  await invoke(page, 'startOverlay');
  await wait(1200);
  await shot(page, '01-menu');

  await invoke(page, 'startSolo');
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'briefing', { timeout: 15000 });
  await wait(800);
  await shot(page, '02-briefing');
  await invoke(page, 'skipCutscene');
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'playing', { timeout: 15000 });
  await wait(500);
  await invoke(page, 'setInput', { dx: 0.5, dz: 0.2, yaw: 0.1, fire: true });
  await wait(2500);
  await invoke(page, 'setInput', { dx: 0, dz: 0, yaw: 0, fire: false });
  await shot(page, '03-gameplay-action');

  await invoke(page, 'openSettings');
  await wait(800);
  await shot(page, '04-settings-open');
  await page.evaluate(() => {
    const musicBtn = document.getElementById('settings-music-toggle');
    if (musicBtn) musicBtn.click();
  });
  await wait(300);
  await page.evaluate(() => {
    const musicBtn = document.getElementById('settings-music-toggle');
    if (musicBtn) musicBtn.click();
  });
  await wait(300);
  await page.evaluate(() => {
    const sfx = document.getElementById('settings-sfx-volume');
    if (sfx) { sfx.value = '0.25'; sfx.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await wait(500);
  await shot(page, '05-settings-changed');
  await invoke(page, 'goMenu');
  await wait(800);
  await shot(page, '06-after-settings-menu');

  await invoke(page, 'continueGame');
  await wait(1000);
  await invoke(page, 'openSettings');
  await wait(500);
  await shot(page, '07-settings-persist-check');
  const sfxVal = await page.evaluate(() => document.getElementById('settings-sfx-volume')?.value);
  const musicChecked = await page.evaluate(() => (document.getElementById('settings-music-toggle')?.getAttribute('aria-checked') === 'true'));
  logs.push(`[check] settings-sfx-volume=${sfxVal}, music-toggle=${musicChecked}`);
  await invoke(page, 'goMenu');
  await wait(500);

  await page.keyboard.press('Escape');
  await wait(800);
  await shot(page, '08-pause');
  await page.evaluate(() => {
    const resume = document.getElementById('pause-resume');
    if (resume) resume.click();
  });
  await wait(800);
  await shot(page, '09-resumed');

  await invoke(page, 'goMenu');
  await wait(500);
  await page.evaluate(() => {
    const join = document.getElementById('menu-join-btn');
    if (join) join.click();
  });
  await wait(800);
  await shot(page, '10-empty-join');

  await invoke(page, 'goMenu');
  await wait(800);
  await shot(page, '11-menu-return');

  const finalLogs = logs.slice();
  await browser.close();
  server.close();
  fs.writeFileSync(path.join(OUTDIR, 'manual-log.json'), JSON.stringify({ logs: finalLogs, sfxVal, musicChecked }, null, 2));
  console.log('Manual playtest done. Outdir:', OUTDIR);
  for (const l of finalLogs) console.log(l);
})();
