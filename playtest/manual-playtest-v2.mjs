import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4176;
const OUTDIR = path.join(ROOT, 'playtest', 'manual2');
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
  const cdp = await page.target().createCDPSession();
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => {
    const text = args.map(a => a.value ?? a.description ?? JSON.stringify(a)).join(' ');
    const line = `[cdp ${type}] ${text}`;
    logs.push(line);
  });
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    logs.push(`[cdp exception] ${exceptionDetails.exception?.description ?? exceptionDetails.text} @ ${exceptionDetails.url}:${exceptionDetails.lineNumber}:${exceptionDetails.columnNumber}`);
  });
  cdp.on('Network.loadingFailed', ({ requestId, errorText, blockedReason }) => {
    logs.push(`[cdp networkfail] ${errorText} ${blockedReason ?? ''}`);
  });
  cdp.on('Log.entryAdded', ({ entry }) => {
    logs.push(`[cdp log] ${entry.level}: ${entry.text} ${entry.url ?? ''}`);
  });
  await cdp.send('Log.enable');

  page.on('pageerror', err => { logs.push(`[pageerror] ${err.message}`); });
  page.on('response', res => { if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`); });
  page.on('requestfailed', req => { logs.push(`[fetch fail] ${req.url()} ${req.failure()?.errorText}`); });

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await wait(2500);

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

  const getSettings = () => page.evaluate(() => {
    const settings = document.getElementById('settings');
    if (!settings) return { visible: false };
    const ranges = Array.from(settings.querySelectorAll('input[type=range]')).map((r, i) => ({ i, value: parseFloat((r).value) }));
    const checks = Array.from(settings.querySelectorAll('input[type=checkbox]')).map((c, i) => ({ i, checked: c.checked, label: (c.parentElement?.textContent?.trim()) }));
    return { visible: settings.style.display !== 'none', ranges, checks };
  });

  await invoke(page, 'openSettings');
  await wait(800);
  await shot(page, '04-settings-open');
  const settingsOpen = await getSettings();
  logs.push(`[check] settings open: ${JSON.stringify(settingsOpen)}`);

  await page.evaluate(() => {
    const checks = document.querySelectorAll('#settings input[type=checkbox]');
    checks.forEach(c => { if (c.checked && (c.parentElement?.textContent?.includes('Music') || c.parentElement?.textContent?.includes('Sound') || c.parentElement?.textContent?.includes('Voice'))) c.click(); });
  });
  await wait(300);
  await page.evaluate(() => {
    const checks = document.querySelectorAll('#settings input[type=checkbox]');
    checks.forEach(c => { if (!c.checked && c.parentElement?.textContent?.includes('Music')) c.click(); });
  });
  await wait(300);
  await page.evaluate(() => {
    const ranges = document.querySelectorAll('#settings input[type=range]');
    ranges.forEach(r => { if (r.parentElement?.textContent?.includes('SFX')) { r.value = '0.25'; r.dispatchEvent(new Event('input', { bubbles: true })); } });
  });
  await wait(500);
  await shot(page, '05-settings-changed');
  const settingsChanged = await getSettings();
  logs.push(`[check] settings changed: ${JSON.stringify(settingsChanged)}`);

  await invoke(page, 'goMenu');
  await wait(800);
  await shot(page, '06-after-settings-menu');

  const menuVisible = await page.evaluate(() => { const m = document.getElementById('menu'); return m && m.style.display !== 'none'; });
  logs.push(`[check] menu visible after goMenu: ${menuVisible}`);

  await invoke(page, 'continueGame');
  await wait(1000);
  await invoke(page, 'openSettings');
  await wait(500);
  await shot(page, '07-settings-persist-check');
  const settingsPersisted = await getSettings();
  logs.push(`[check] settings persisted: ${JSON.stringify(settingsPersisted)}`);

  await invoke(page, 'goMenu');
  await wait(500);

  const pauseCheck = async (label) => {
    const p = document.getElementById('pause');
    const game = document.getElementById('game');
    return { pauseDisplay: p ? getComputedStyle(p).display : null, pauseOpacity: p ? getComputedStyle(p).opacity : null, pauseZ: p ? getComputedStyle(p).zIndex : null, phase: window.__gametest?.getState?.()?.phase };
  };
  const beforePause = await page.evaluate(pauseCheck);
  logs.push(`[check] before escape: ${JSON.stringify(beforePause)}`);

  await page.keyboard.press('Escape');
  await wait(800);
  const afterPause = await page.evaluate(pauseCheck);
  logs.push(`[check] after escape: ${JSON.stringify(afterPause)}`);
  await shot(page, '08-pause');

  await page.evaluate(() => {
    const pause = document.getElementById('pause');
    const btn = (pause?.querySelector('button'));
    if (btn && btn.textContent === 'Resume') btn.click();
  });
  await wait(800);
  const afterResume = await page.evaluate(pauseCheck);
  logs.push(`[check] after resume: ${JSON.stringify(afterResume)}`);
  await shot(page, '09-resumed');

  await invoke(page, 'goMenu');
  await wait(500);
  const afterMenu = await page.evaluate(() => {
    const joinInput = document.querySelector('input[placeholder="Room code"]');
    const joinBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Join Co-op');
    if (joinBtn) joinBtn.click();
    return { menuVisible: document.getElementById('menu')?.style.display !== 'none', phase: window.__gametest?.getState?.()?.phase, hasInput: !!joinInput };
  });
  await wait(800);
  await shot(page, '10-empty-join');
  logs.push(`[check] after empty join click: ${JSON.stringify(afterMenu)}`);

  const afterMenuReturn = await page.evaluate(() => ({ menuVisible: document.getElementById('menu')?.style.display !== 'none' }));
  await wait(500);
  await shot(page, '11-menu-return');
  logs.push(`[check] final menu visible: ${afterMenuReturn.menuVisible}`);

  await browser.close();
  server.close();
  fs.writeFileSync(path.join(OUTDIR, 'manual-log.json'), JSON.stringify({ logs, settingsOpen, settingsChanged, settingsPersisted, beforePause, afterPause, afterResume, afterMenu, afterMenuReturn }, null, 2));
  console.log('Done. Logs:', logs.length);
  for (const l of logs) console.log(l);
})();
