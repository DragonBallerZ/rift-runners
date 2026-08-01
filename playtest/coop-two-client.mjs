import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4177;
const PEER_PORT = 9000;
const PEER_PATH = '/';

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

function startPeerServer() {
  return new Promise((resolve, reject) => {
    const binary = path.join(ROOT, 'node_modules/.bin/peerjs');
    const proc = spawn(binary, ['--port', String(PEER_PORT), '--path', PEER_PATH], { cwd: ROOT, stdio: 'pipe' });
    const peerLog = [];
    proc.stdout.on('data', (b) => { peerLog.push(String(b)); console.log('[peerjs stdout]', String(b).trim()); });
    proc.stderr.on('data', (b) => { peerLog.push(String(b)); console.log('[peerjs stderr]', String(b).trim()); });
    proc.on('error', reject);
    const timeout = setTimeout(() => reject(new Error('PeerJS server did not start in time. Log: ' + peerLog.join(''))), 12000);
    const interval = setInterval(() => {
      const req = http.get(`http://127.0.0.1:${PEER_PORT}/peerjs/id`, (res) => {
        if (res.statusCode === 200) {
          clearTimeout(timeout);
          clearInterval(interval);
          resolve(proc);
        }
      }).on('error', () => {});
      req.on('error', () => {});
      req.end();
    }, 300);
  });
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(page, predicate, timeout = 20000) {
  return page.waitForFunction(predicate, { timeout });
}

function collect(page, arr) {
  page.on('console', (msg) => { const t = `[${msg.type()}] ${msg.text()}`; arr.push(t); });
  page.on('pageerror', (err) => { arr.push(`[pageerror] ${err.message}`); });
  page.on('response', (res) => { if (res.status() >= 400) arr.push(`[http ${res.status()}] ${res.url()}`); });
}

async function main() {
  await runBuild();
  const server = startStatic();
  const peerProc = await startPeerServer();
  console.log(`Local PeerJS server on port ${PEER_PORT}`);
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });

  const hostCtx = await browser.createBrowserContext();
  const guestCtx = await browser.createBrowserContext();
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();
  const hostLogs = [];
  const guestLogs = [];
  collect(host, hostLogs);
  collect(guest, guestLogs);

  const url = `http://localhost:${PORT}/`;
  await host.goto(url, { waitUntil: 'networkidle0', timeout: 30000 });
  await guest.goto(url, { waitUntil: 'networkidle0', timeout: 30000 });
  await host.evaluate(() => localStorage.clear());
  await guest.evaluate(() => localStorage.clear());
  await host.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await guest.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await wait(1500);

  // Point PeerJS to local server on both pages
  await host.evaluate((port, peerPath) => {
    window.__peerjsHost = '127.0.0.1';
    window.__peerjsPort = port;
    window.__peerjsPath = peerPath;
    window.__peerjsSecure = false;
  }, PEER_PORT, PEER_PATH);
  await guest.evaluate((port, peerPath) => {
    window.__peerjsHost = '127.0.0.1';
    window.__peerjsPort = port;
    window.__peerjsPath = peerPath;
    window.__peerjsSecure = false;
  }, PEER_PORT, PEER_PATH);

  await host.evaluate(() => { if (window.__gametest?.startOverlay) window.__gametest.startOverlay(); });
  await guest.evaluate(() => { if (window.__gametest?.startOverlay) window.__gametest.startOverlay(); });
  await wait(500);

  await host.evaluate(() => { if (window.__gametest?.startHost) void window.__gametest.startHost(); });
  await waitFor(host, () => window.__gametest?.getHostCode?.() && window.__gametest.getHostCode().length > 0, 10000);
  const code = await host.evaluate(() => window.__gametest.getHostCode());
  console.log(`Host room code: ${code}`);
  await wait(1500);

  await guest.evaluate((c) => { if (window.__gametest?.startJoinWithCode) void window.__gametest.startJoinWithCode(c); }, code);

  // Synced game starts with an intro cutscene on both sides; skip it for the test protocol.
  try {
    await waitFor(host, () => ['briefing', 'playing', 'defeat', 'victory'].includes(window.__gametest?.getState?.()?.phase), 10000);
    await waitFor(guest, () => ['briefing', 'playing', 'defeat', 'victory'].includes(window.__gametest?.getState?.()?.phase), 10000);
  } catch {}
  await host.evaluate(() => { if (window.__gametest?.skipCutscene) window.__gametest.skipCutscene(); });
  await guest.evaluate(() => { if (window.__gametest?.skipCutscene) window.__gametest.skipCutscene(); });
  await wait(500);

  let phaseFail = false;
  try {
    await waitFor(host, () => window.__gametest?.getState?.()?.phase === 'playing', 10000);
    await waitFor(guest, () => window.__gametest?.getState?.()?.phase === 'playing', 10000);
  } catch (e) {
    phaseFail = true;
    console.log('PHASE wait failed; collecting diagnostics...', e.message);
  }

  await wait(2000);

  const hostState = await host.evaluate(() => {
    const s = window.__gametest?.getState?.();
    return { phase: s?.phase, player0: s?.players?.[0], player1: s?.players?.[1] };
  });
  const guestState = await guest.evaluate(() => {
    const s = window.__gametest?.getState?.();
    return { phase: s?.phase, player0: s?.players?.[0], player1: s?.players?.[1] };
  });

  if (!phaseFail) {
    await host.evaluate(() => { if (window.__gametest?.setInput) window.__gametest.setInput({ dx: 0.5, dz: 0.1, yaw: -0.2, fire: false }); });
    await wait(1200);
    await host.evaluate(() => { if (window.__gametest?.clearInput) window.__gametest.clearInput(); });
  }

  const hostStateAfter = await host.evaluate(() => {
    const s = window.__gametest?.getState?.();
    return { phase: s?.phase, player0: s?.players?.[0], player1: s?.players?.[1] };
  });
  const guestStateAfter = await guest.evaluate(() => {
    const s = window.__gametest?.getState?.();
    return { phase: s?.phase, player0: s?.players?.[0], player1: s?.players?.[1] };
  });

  const hostShot = path.join(ROOT, 'playtest', 'client-a.png');
  const guestShot = path.join(ROOT, 'playtest', 'client-b.png');
  await host.screenshot({ path: hostShot });
  await guest.screenshot({ path: guestShot });

  await browser.close();
  server.close();
  peerProc.kill();

  const dx = (hostStateAfter.player0?.x || 0) - (guestStateAfter.player0?.x || 0);
  const dz = (hostStateAfter.player0?.z || 0) - (guestStateAfter.player0?.z || 0);
  const dist = Math.hypot(dx, dz);
  const synced = dist < 1.0;
  const noErrors = hostLogs.every((l) => !/error|pageerror/i.test(l)) && guestLogs.every((l) => !/error|pageerror/i.test(l));
  const passed = !phaseFail && synced && noErrors;

  const report = {
    passed,
    phaseFail,
    synced,
    hostPosition: hostStateAfter.player0,
    guestPosition: guestStateAfter.player0,
    delta: { x: dx, z: dz, distance: dist },
    noErrors,
    hostPhase: hostStateAfter.phase,
    guestPhase: guestStateAfter.phase,
    hostPlayer1Exists: !!hostStateAfter.player1,
    guestPlayer1Exists: !!guestStateAfter.player1,
    screenshots: { host: hostShot, guest: guestShot },
    hostLogs,
    guestLogs,
    timestamp: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(ROOT, 'playtest', 'mp-sync.json'), JSON.stringify(report, null, 2));
  console.log(`Two-client co-op: passed=${passed} synced=${synced} phaseFail=${phaseFail} dx=${dx.toFixed(2)} dz=${dz.toFixed(2)} dist=${dist.toFixed(2)}`);

  if (!passed) {
    console.log('Host logs:');
    hostLogs.forEach((l) => console.log(' ', l));
    console.log('Guest logs:');
    guestLogs.forEach((l) => console.log(' ', l));
    process.exit(1);
  }
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
