import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'playtest', 'critic-fresh');
fs.mkdirSync(OUT, { recursive: true });
const PORT = 4190;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4',
  '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
};

function startStatic() {
  return http.createServer((req, res) => {
    let url = new URL(req.url, 'http://localhost').pathname;
    if (url === '/') url = '/index.html';
    const file = path.join(DIST, decodeURIComponent(url));
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end('Forbidden'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
      res.writeHead(200); res.end(data);
    });
  }).listen(PORT);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const err = (msg) => process.stderr.write(`[critic] ${msg}\n`);

async function snap(page, name) {
  const p = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: p });
  return p;
}

const logs = [];
const http404 = [];

async function main() {
  const server = startStatic();
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist', '--window-size=1280,800'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });

  page.on('console', (msg) => { logs.push(`[${msg.type()}] ${msg.text()}`); });
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  page.on('response', (res) => { if (res.status() >= 400) http404.push(`${res.status()} ${res.url()}`); });

  const result = {
    consoleErrors: [],
    shots: [],
    // rubric probes
    firstRun: null, coreLoop: null, pause: null, settings: null, coop: null, revive: null, robustness: null,
    probes: {},
  };

  function recordError(area, msg) { result.consoleErrors.push({ area, msg }); }

  // ---------- LOAD ----------
  err('navigating');
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  err('reloading');
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  err('waiting 2500');
  await wait(2500);
  err('loaded');

  // ---------- 1. FIRST-RUN / OVERLAY ----------
  // On fresh localStorage, expect a start-overlay ("Click or press any key"). Dismiss it; then a controls overlay appears once a solo game starts.
  const startOverlayPresent = await page.evaluate(() => {
    const el = document.getElementById('start-overlay');
    return el ? { present: true, text: el.textContent?.slice(0, 120) } : { present: false };
  });
  result.probes.startOverlay = startOverlayPresent;

  await page.evaluate(() => window.__gametest?.startOverlay?.());
  await wait(700);
  result.shots.push(await snap(page, '01-menu'));

  // Objectives clarity on menu
  const menuText = await page.evaluate(() => document.querySelector('#menu')?.textContent?.slice(0, 400) || null);
  result.probes.menuText = menuText;

  // ---------- 2. CORE LOOP (SOLO) ----------
  await page.evaluate(() => void window.__gametest.startSolo());
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'briefing', { timeout: 10000 }).catch(() => {});
  await wait(500);
  await page.evaluate(() => window.__gametest?.skipCutscene?.());
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'playing', { timeout: 10000 }).catch(() => {});
  await wait(800);

  // First-run controls overlay should be visible at start of level 0
  const ctrlOverlay = await page.evaluate(() => {
    const el = document.getElementById('first-run-controls');
    return el ? { present: true, opacity: getComputedStyle(el).opacity, display: getComputedStyle(el).display } : { present: false };
  });
  result.probes.firstRunControls = ctrlOverlay;

  // Drive for several seconds while firing to generate enemies/bullets/hits and capture feedback
  const loop = [];
  for (let i = 0; i < 12; i++) {
    const dx = i % 2 === 0 ? 0.7 : -0.4;
    await page.evaluate((dx, i) => window.__gametest?.setInput?.({ dx, dz: 0.35, yaw: 0.1 + i * 0.12, fire: true }), dx, i);
    await wait(260);
    const snap_state = await page.evaluate(() => {
      const s = window.__gametest?.getState?.();
      return {
        enemies: s?.enemies?.length, bullets: s?.bullets?.length,
        players: s?.players?.map((p) => ({ h: Math.round(p.health), down: p.down, revive: Math.round(p.revive * 10) / 10 })),
        objective: s?.objective, phase: s?.phase,
      };
    });
    loop.push(snap_state);
  }
  await wait(400);
  result.shots.push(await snap(page, '02-gameplay-action'));

  // Inspect feedback channels exist (lights/effects/shake)
  const feedback = await page.evaluate(() => {
    // muzzle flashes, hit particles, down lights, revive bars are not on the DOM; check three scene indirectly via scene children counts and audio
    const s = window.__gametest?.getState?.();
    return {
      hasBullets: (s?.bullets?.length || 0) > 0,
      hasEnemies: (s?.enemies?.length || 0) > 0,
      playerHealthVariety: s?.players?.some((p) => p.health < 100) || false,
    };
  });
  result.coreLoop = feedback;

  // Force damage / down to exercise damage feedback
  await page.evaluate(() => {
    const s = window.__gametest?.getState?.();
    const p = s?.players?.[0];
    if (p) window.__gametest?.setCamera?.(p.x + 4, 6, p.z + 4, p.x, 2, p.z);
    window.__gametest?.setInput?.({ dx: 0, dz: 0, yaw: 0, fire: true });
  });
  await wait(1500);
  await page.evaluate(() => window.__gametest?.clearInput?.());
  result.shots.push(await snap(page, '03-gameplay-damage'));

  // ---------- 3. PAUSE ----------
  await page.keyboard.press('Escape');
  await wait(700);
  result.shots.push(await snap(page, '04-pause'));
  const pauseInfo = await page.evaluate(() => {
    const el = document.getElementById('pause');
    const displayed = el ? getComputedStyle(el).display : 'none';
    return { visible: displayed !== 'none', display: displayed };
  });
  result.pause = pauseInfo;

  // Settings from pause
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('#pause button')).find((b) => b.textContent?.toLowerCase().includes('settings'));
    if (btn) btn.click();
  });
  await wait(600);
  result.shots.push(await snap(page, '05-pause-settings'));
  const settingsFromPauseVisible = await page.evaluate(() => {
    const el = document.getElementById('settings');
    return el ? getComputedStyle(el).display !== 'none' : false;
  });
  result.probes.settingsFromPause = settingsFromPauseVisible;

  // Back to pause
  await page.evaluate(() => {
    const back = Array.from(document.querySelectorAll('#settings button')).find((b) => b.textContent?.includes('Back'));
    if (back) back.click();
  });
  await wait(500);
  const backToPause = await page.evaluate(() => {
    const el = document.getElementById('pause');
    return el ? getComputedStyle(el).display !== 'none' : false;
  });
  result.probes.backToPause = backToPause;
  result.shots.push(await snap(page, '06-back-to-pause'));

  // From pause, "Main Menu" button
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('#pause button')).find((b) => b.textContent?.toLowerCase().includes('menu'));
    if (btn) btn.click();
  });
  await wait(900);
  const menuVisibleAfterPause = await page.evaluate(() => {
    const el = document.getElementById('menu');
    return el ? getComputedStyle(el).display !== 'none' : false;
  });
  result.probes.mainMenuFromPause = menuVisibleAfterPause;
  result.shots.push(await snap(page, '07-menu-after-pause'));

  // ---------- 4. SETTINGS (from menu) ----------
  await page.evaluate(() => window.__gametest?.openSettings?.());
  await wait(600);
  result.shots.push(await snap(page, '08-settings-menu'));
  const settingsBefore = await page.evaluate(() => localStorage.getItem('rift-runners-settings'));

  // Toggle music/sfx/shadows off, adjust volume sliders
  await page.evaluate(() => {
    document.querySelectorAll('input[type=checkbox]').forEach((el) => {
      const c = el; c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
  await wait(150);
  await page.evaluate(() => {
    document.querySelectorAll('input[type=range]').forEach((el) => {
      const r = el;
      const cur = parseFloat(r.value);
      r.value = String(Math.max(parseFloat(r.min), cur - 0.3));
      r.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
  await wait(250);
  result.shots.push(await snap(page, '09-settings-mutated'));

  // Save
  await page.evaluate(() => {
    const saveBtn = Array.from(document.querySelectorAll('#settings button')).find((b) => b.textContent?.includes('Save'));
    if (saveBtn) saveBtn.click();
  });
  await wait(500);
  const settingsAfter = await page.evaluate(() => localStorage.getItem('rift-runners-settings'));
  result.settings = { before: settingsBefore, after: settingsAfter };
  result.shots.push(await snap(page, '10-settings-saved'));

  // Reset to defaults if available
  const resetPresent = await page.evaluate(() => {
    return !!Array.from(document.querySelectorAll('#settings button')).find((b) => b.textContent?.toLowerCase().includes('reset'));
  });
  result.probes.resetPresent = resetPresent;
  if (resetPresent) {
    await page.evaluate(() => window.__gametest?.openSettings?.());
    await wait(400);
    await page.evaluate(() => {
      const r = Array.from(document.querySelectorAll('#settings button')).find((b) => b.textContent?.toLowerCase().includes('reset'));
      if (r) r.click();
    });
    await wait(400);
    const settingsReset = await page.evaluate(() => localStorage.getItem('rift-runners-settings'));
    result.probes.settingsAfterReset = settingsReset;
  }

  // ---------- 5. CO-OP ----------
  // Host
  await page.evaluate(() => { try { void window.__gametest.startHost(); } catch {} });
  await wait(2500);
  result.shots.push(await snap(page, '11-hosting'));
  const hostCode = await page.evaluate(() => {
    const el = document.querySelector('#hosting') || document.querySelector('[id*="host"]');
    return el ? { id: el.id, text: el.textContent?.slice(0, 160) } : null;
  });
  result.probes.hostCode = hostCode;

  // Copy toast
  await page.evaluate(() => {
    const copyBtn = Array.from(document.querySelectorAll('#hosting button')).find((b) => b.textContent?.includes('Copy'));
    if (copyBtn) copyBtn.click();
  });
  await wait(600);
  const copyToast = await page.evaluate(() => document.querySelector('#toast-stack')?.textContent || null);
  result.probes.copyToast = copyToast;
  result.shots.push(await snap(page, '12-hosting-copy'));

  // Cancel host
  await page.evaluate(() => {
    const c = Array.from(document.querySelectorAll('#hosting button')).find((b) => b.textContent?.includes('Cancel'));
    if (c) c.click();
  });
  await wait(700);

  // Join empty code
  await page.evaluate(() => { try { void window.__gametest.startJoin?.(''); } catch {} });
  await wait(800);
  const joinEmpty = await page.evaluate(() => document.querySelector('#toast-stack')?.textContent || null);
  result.probes.joinEmpty = joinEmpty;
  result.shots.push(await snap(page, '13-join-empty'));

  // Join invalid long code (adversarial)
  await page.evaluate(() => { try { void window.__gametest.startJoin?.('ZZZZZZ-ZZZZZZ-ZZZZZZ'); } catch {} });
  await wait(4500);
  const joinInvalid = await page.evaluate(() => ({
    toast: document.querySelector('#toast-stack')?.textContent || null,
    phase: window.__gametest?.getState?.()?.phase,
  }));
  result.probes.joinInvalid = joinInvalid;
  result.shots.push(await snap(page, '14-join-invalid'));

  // ---------- 6. REVIVE ----------
  // Start a solo game, force a player down, observe visual + audio
  await page.evaluate(() => void window.__gametest.startSolo());
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'briefing', { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => window.__gametest?.skipCutscene?.());
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'playing', { timeout: 10000 }).catch(() => {});
  await wait(600);

  // Pause via hook (no overlay) + camera + set player down
  await page.evaluate(() => { window.__gametest?.pauseGame?.(); });
  await wait(300);
  await page.evaluate(() => {
    const s = window.__gametest?.getState?.();
    const p = s?.players?.[1] || { x: 2, z: 0 };
    window.__gametest?.setCamera?.(p.x + 4, 5, p.z + 5, p.x, 1.6, p.z);
  });
  await wait(200);
  // Hook a stinger probe: record audio.play calls
  await page.evaluate(() => {
    window.__criticAudio = [];
    const orig = window.Audio.prototype.play;
    window.Audio.prototype.play = function () { window.__criticAudio.push(this.src); return orig.call(this); };
  });
  await page.evaluate(() => window.__gametest?.setPlayerDown?.(1, true, 2.5));
  await wait(400);
  result.shots.push(await snap(page, '15-revive-downed'));
  const reviveProbe = await page.evaluate(() => {
    const s = window.__gametest?.getState?.();
    const p1 = s?.players?.[1];
    return {
      p1Down: p1?.down,
      p1Revive: p1?.revive,
      // Visual distinctness: scene should contain a down-light (PointLight near p1) and a revive bar
      sceneLights: (function () {
        const g = window; // placeholder; we cannot easily inspect three scene from outside; capture via probe below
        return null;
      })(),
    };
  });
  result.revive = reviveProbe;

  // Clear downlight and continue revive by walking player0 onto player1 (simulate by setting input toward p1)
  await page.evaluate(() => {
    const s = window.__gametest?.getState?.();
    const p1 = s?.players?.[1];
    const p0 = s?.players?.[0];
    if (p1 && p0) {
      const dx = p1.x - p0.x; const dz = p1.z - p0.z;
      const m = Math.hypot(dx, dz) || 1;
      window.__gametest?.setInput?.({ dx: dx / m, dz: dz / m, yaw: 0, fire: false });
    }
  });
  // Resume so revive logic runs
  await page.evaluate(() => window.__gametest?.resumeGame?.());
  await wait(2200);
  await page.evaluate(() => window.__gametest?.clearInput?.());
  result.shots.push(await snap(page, '16-revive-complete'));
  const revived = await page.evaluate(() => {
    const s = window.__gametest?.getState?.();
    return s?.players?.map((p, i) => ({ i, h: Math.round(p.health), down: p.down, revive: Math.round(p.revive * 10) / 10 }));
  });
  const audioAfterRevive = await page.evaluate(() => window.__criticAudio || []);
  result.probes.reviveAfter = revived;
  result.probes.reviveAudio = audioAfterRevive;

  // ---------- 7. ROBUSTNESS / OFF-PATHS ----------
  // Rapid key alternation during play
  await page.evaluate(() => void window.__gametest.startSolo());
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'briefing', { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => window.__gametest?.skipCutscene?.());
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'playing', { timeout: 10000 }).catch(() => {});
  await wait(400);
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Escape');
    await wait(40);
  }
  await wait(500);
  const afterRapidEsc = await page.evaluate(() => ({
    phase: window.__gametest?.getState?.()?.phase,
    pauseVisible: (function () { const el = document.getElementById('pause'); return el ? getComputedStyle(el).display !== 'none' : false; })(),
  }));
  result.probes.afterRapidEsc = afterRapidEsc;
  result.shots.push(await snap(page, '17-rapid-esc'));

  // Window resize
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1 });
  await wait(500);
  const canvasInfo = await page.evaluate(() => {
    const c = document.getElementById('game');
    return { w: c?.width, h: c?.height, hasCtx: !!c?.getContext('webgl2') || !!c?.getContext('webgl') };
  });
  result.probes.resizeCanvas = canvasInfo;
  result.shots.push(await snap(page, '18-resize'));

  // Restore size
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await wait(300);

  // ---------- FINAL ----------
  result.finalState = await page.evaluate(() => window.__gametest?.getState?.());
  result.shots.push(await snap(page, '19-final'));
  result.logs = logs;
  result.http404 = http404;

  await browser.close();
  server.close();

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(result, (k, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v, 2));
  console.log('critic-fresh done');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
