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
      if (err) { res.writeHead(404); res.end('Not found'); return; }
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

async function main() {
  await runBuild();
  const server = startStatic();

  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--use-gl=angle'] });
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

  const dialogTexts = [];
  page.on('dialog', async (dialog) => {
    dialogTexts.push({ type: dialog.type(), message: dialog.message() });
    console.log('dialog:', dialog.type(), dialog.message());
    await dialog.accept();
  });

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => {
    localStorage.clear();
    window.__clientLogs = [];
  });
  await page.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await wait(2500);

  // Dismiss overlay and capture menu
  await page.evaluate(() => window.__gametest?.startOverlay?.());
  await wait(1000);
  await snap(page, 'critic-menu');

  // Open settings, verify labels, toggle every checkbox and slider, save
  await page.evaluate(() => window.__gametest?.openSettings?.());
  await wait(500);
  const settingsBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('rift-runners-settings') || '{}'));
  console.log('settings localStorage before mutation:', settingsBefore);
  await snap(page, 'critic-settings-initial');

  await page.evaluate(() => {
    document.querySelectorAll('input[type=range]').forEach((el) => {
      const r = el;
      r.value = String(Math.min(parseFloat(r.max), parseFloat(r.value) + 0.15));
      r.dispatchEvent(new Event('input', { bubbles: true }));
    });
    document.querySelectorAll('input[type=checkbox]').forEach((el) => {
      const c = el;
      c.checked = !c.checked;
      c.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const saveBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('Save'));
    if (saveBtn) saveBtn.click();
  });
  await wait(500);
  await snap(page, 'critic-settings-mutated');
  const settingsAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('rift-runners-settings') || '{}'));
  console.log('settings localStorage after mutation:', settingsAfter);

  // Reset and verify defaults saved
  await page.evaluate(() => {
    const reset = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('Reset'));
    if (reset) reset.click();
  });
  await wait(500);
  const settingsReset = await page.evaluate(() => JSON.parse(localStorage.getItem('rift-runners-settings') || '{}'));
  console.log('settings localStorage after reset:', settingsReset);

  // Back button to menu
  await page.evaluate(() => {
    const back = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('Back'));
    if (back) back.click();
  });
  await wait(500);
  await snap(page, 'critic-menu-after-settings');

  // Start solo and view briefing
  await page.evaluate(() => window.__gametest?.startSolo?.());
  await wait(1200);
  await snap(page, 'critic-briefing');

  // Skip cutscene and reach gameplay
  await page.evaluate(() => window.__gametest?.skipCutscene?.());
  await wait(1200);
  await snap(page, 'critic-gameplay-start');

  // Move and shoot mid-action
  for (let i = 0; i < 6; i++) {
    const dx = i % 2 === 0 ? 0.8 : -0.6;
    await page.evaluate((dx) => window.__gametest?.setInput?.({ dx, dz: 0.4, yaw: 0.1, fire: true }), dx);
    await wait(300);
  }
  await page.evaluate(() => window.__gametest?.setInput?.({ dx: 0, dz: 0, yaw: 0, fire: false }));
  await wait(800);
  await snap(page, 'critic-gameplay-action');

  // Pause
  await page.keyboard.press('Escape');
  await wait(1000);
  await snap(page, 'critic-pause');

  // Settings from pause
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.toLowerCase().includes('settings'));
    if (btn) btn.click();
  });
  await wait(800);
  await snap(page, 'critic-pause-settings');
  await page.keyboard.press('Escape');
  await wait(500);

  // Return to main menu
  await page.evaluate(() => window.__gametest?.goMenu?.());
  await wait(1000);
  await snap(page, 'critic-menu-return');

  // Check continue exists since save exists
  const hasContinue = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button')).some((b) => b.textContent.toLowerCase().includes('continue'))
  );
  console.log('continue button present:', hasContinue);
  if (hasContinue) {
    const stateBeforeContinue = await page.evaluate(() => window.__gametest?.getState?.());
    console.log('state before continue:', JSON.stringify(stateBeforeContinue));
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.toLowerCase().includes('continue'));
      if (btn) btn.click();
    });
    await wait(1500);
    await snap(page, 'critic-continue');
    const stateAfterContinue = await page.evaluate(() => window.__gametest?.getState?.());
    console.log('state after continue:', JSON.stringify(stateAfterContinue));
  }

  // Return to menu and test host/join robustness
  await page.evaluate(() => window.__gametest?.goMenu?.());
  await wait(800);
  // Host button triggers alert; auto-accept detects it
  // Trigger host programmatically to avoid leaving page waiting
  await page.evaluate(() => { try { window.__gametest?.startHost?.(); } catch {} });
  await wait(1500);
  // Join with empty code and invalid code
  await page.evaluate(() => { try { window.__gametest?.startJoin?.(''); } catch {} });
  await wait(500);
  const finalState = await page.evaluate(() => window.__gametest?.getState?.());

  await browser.close();
  server.close();

  const report = {
    screenshots: {
      menu: path.join(ROOT, 'playtest', 'critic-menu.png'),
      menuAfterSettings: path.join(ROOT, 'playtest', 'critic-menu-after-settings.png'),
      settingsInitial: path.join(ROOT, 'playtest', 'critic-settings-initial.png'),
      settingsMutated: path.join(ROOT, 'playtest', 'critic-settings-mutated.png'),
      briefing: path.join(ROOT, 'playtest', 'critic-briefing.png'),
      gameplayStart: path.join(ROOT, 'playtest', 'critic-gameplay-start.png'),
      gameplayAction: path.join(ROOT, 'playtest', 'critic-gameplay-action.png'),
      pause: path.join(ROOT, 'playtest', 'critic-pause.png'),
      pauseSettings: path.join(ROOT, 'playtest', 'critic-pause-settings.png'),
      menuReturn: path.join(ROOT, 'playtest', 'critic-menu-return.png'),
      continue: path.join(ROOT, 'playtest', 'critic-continue.png'),
    },
    settingsBefore,
    settingsAfter,
    settingsReset,
    finalState,
    dialogTexts,
    logs,
  };
  fs.writeFileSync(path.join(ROOT, 'playtest', 'critic-log.json'), JSON.stringify(report, (k, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v, 2));
  console.log('critic exploration done');
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
