import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4174;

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

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await wait(2000);

  await page.evaluate(() => {
    if (window.__gametest && window.__gametest.startOverlay) {
      window.__gametest.startOverlay();
    }
  });
  await wait(1000);

  // Click Host Co-op to verify hosting screen with room code
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const hostBtn = btns.find((b) => b.textContent && b.textContent.includes('Host Co-op'));
    if (hostBtn) hostBtn.click();
  });
  await wait(2500); // give PeerJS time to generate code

  const hostShot = path.join(ROOT, 'playtest', 'hosting.png');
  await page.screenshot({ path: hostShot });

  // Go back to menu
  await page.evaluate(() => {
    const cancelBtn = document.querySelector('#hosting button');
    if (cancelBtn && cancelBtn.textContent === 'Cancel') cancelBtn.click();
  });
  await wait(500);

  const menuShot = path.join(ROOT, 'playtest', 'menu.png');
  await page.screenshot({ path: menuShot });

  // Start a solo campaign without awaiting the full intro cutscene.
  await page.evaluate(() => {
    if (window.__gametest && window.__gametest.startSolo) {
      void window.__gametest.startSolo();
    } else {
      throw new Error('__gametest.startSolo not exposed');
    }
  });

  await waitFor(page, () => window.__gametest && window.__gametest.getState && window.__gametest.getState()?.phase === 'briefing');
  await wait(500);

  await page.evaluate(() => {
    if (window.__gametest && window.__gametest.skipCutscene) {
      window.__gametest.skipCutscene();
    }
  });

  await waitFor(page, () => {
    const state = window.__gametest && window.__gametest.getState ? window.__gametest.getState() : null;
    return state && state.phase === 'playing';
  });
  await wait(500);

  // Capture first-run controls overlay before input dismisses it.
  const overlayShot = path.join(ROOT, 'playtest', 'first-run-overlay.png');
  await page.screenshot({ path: overlayShot });

  const modelStatus = await page.evaluate(() => {
    return window.__gametest && window.__gametest.modelStatus ? window.__gametest.modelStatus() : null;
  });
  logs.push(`[modelStatus] ${JSON.stringify(modelStatus)}`);

  // Move and fire so the gameplay shot is lively.
  await page.evaluate(() => {
    if (window.__gametest && window.__gametest.setInput) {
      window.__gametest.setInput({ dx: 0.4, dz: 0.2, yaw: 0.05, fire: true });
    }
  });
  await wait(2000);

  const gameShot = path.join(ROOT, 'playtest', 'gameplay.png');
  await page.screenshot({ path: gameShot });

  await page.evaluate(() => {
    if (window.__gametest && window.__gametest.clearInput) {
      window.__gametest.clearInput();
    }
  });
  await wait(500);

  await page.evaluate(() => {
    if (window.__gametest && window.__gametest.openSettings) {
      window.__gametest.openSettings();
    }
  });
  await wait(1000);
  const settingsShot = path.join(ROOT, 'playtest', 'settings.png');
  await page.screenshot({ path: settingsShot });

  await browser.close();
  server.close();

  const out = { menuShot, hostShot, overlayShot, settingsShot, gameShot, logs };
  fs.writeFileSync(path.join(ROOT, 'playtest', 'game-log.json'), JSON.stringify(out, null, 2));
  console.log(`Game playtest done. Screenshots: ${menuShot}, ${hostShot}, ${overlayShot}, ${settingsShot}, ${gameShot}`);
  for (const l of logs) console.log(l);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
