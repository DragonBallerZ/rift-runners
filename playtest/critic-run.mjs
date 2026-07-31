import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'playtest', 'critic');
fs.mkdirSync(OUT, { recursive: true });
const PORT = 4180;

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

async function snap(page, name) {
  const p = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: p });
  return p;
}

const logs = [];
const http404 = [];

async function main() {
  const server = startStatic();
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });

  page.on('console', (msg) => { logs.push(`[${msg.type()}] ${msg.text()}`); });
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  page.on('response', (res) => { if (res.status() >= 400) http404.push(`${res.status()} ${res.url()}`); });

  const result = { shots: [], logs, http404, modelStatus: null, settingsBefore: null, settingsAfter: null, settingsReset: null, dialog: [], healthBars: null, hudText: null, finalState: null, fullscreenApplied: null, copyToast: null, joinErrors: [] };

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0', timeout: 30000 });
  await wait(3000);

  await page.evaluate(() => window.__gametest?.startOverlay?.());
  await wait(800);
  result.shots.push(await snap(page, '01-menu'));

  await page.evaluate(() => window.__gametest?.openSettings?.());
  await wait(600);
  result.shots.push(await snap(page, '02-settings-initial'));
  result.settingsBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('rift-runners-settings') || 'null'));

  await page.evaluate(() => {
    document.querySelectorAll('input[type=range]').forEach((el) => {
      const r = el; r.value = String(Math.min(parseFloat(r.max), parseFloat(r.value) + 0.2));
      r.dispatchEvent(new Event('input', { bubbles: true }));
    });
    document.querySelectorAll('input[type=checkbox]').forEach((el) => {
      const c = el; c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
  await wait(200);
  result.shots.push(await snap(page, '03-settings-mutated'));

  const fsBefore = await page.evaluate(() => !!document.fullscreenElement);
  await page.evaluate(() => {
    const cbs = Array.from(document.querySelectorAll('input[type=checkbox]'));
    const fs = cbs.find((c) => c.nextElementSibling?.textContent?.includes('Fullscreen'));
    if (fs) { fs.checked = !fs.checked; fs.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await wait(300);
  const fsAfter = await page.evaluate(() => !!document.fullscreenElement);
  result.fullscreenApplied = { before: fsBefore, after: fsAfter };

  await page.evaluate(() => {
    const saveBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Save'));
    if (saveBtn) saveBtn.click();
  });
  await wait(600);
  result.settingsAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('rift-runners-settings') || 'null'));
  result.shots.push(await snap(page, '04-menu-after-settings'));

  await page.evaluate(() => window.__gametest?.startSolo?.());
  await page.waitForFunction(() => window.__gametest?.getState && window.__gametest.getState()?.phase === 'briefing', { timeout: 10000 }).catch(() => {});
  await wait(600);
  result.shots.push(await snap(page, '05-briefing'));

  await page.evaluate(() => window.__gametest?.skipCutscene?.());
  await page.waitForFunction(() => window.__gametest?.getState && window.__gametest.getState()?.phase === 'playing', { timeout: 10000 }).catch(() => {});
  await wait(600);

  result.modelStatus = await page.evaluate(() => window.__gametest?.modelStatus?.());

  result.hudText = await page.evaluate(() => {
    const obj = {};
    document.querySelectorAll('#ui-root div').forEach((d, i) => { if (d.textContent?.trim()) obj[`el${i}`] = d.textContent.trim().slice(0, 80); });
    return obj;
  });
  result.healthBars = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('#ui-root > div > div > div')).map((d, i) => ({ i, w: (d.querySelector('div[style*="width"]')?.style?.width) || null, t: d.textContent?.trim().slice(0, 40) }));
  });

  const canvasInfo = await page.evaluate(() => {
    const c = document.getElementById('game');
    return { w: c?.width, h: c?.height, hasCtx: !!c?.getContext('webgl2') };
  });

  result.shots.push(await snap(page, '06-gameplay-start'));

  for (let i = 0; i < 8; i++) {
    const dx = i % 2 === 0 ? 0.8 : -0.5;
    await page.evaluate((dx, i) => window.__gametest?.setInput?.({ dx, dz: 0.3, yaw: 0.1 + i * 0.08, fire: true }), dx, i);
    await wait(280);
  }
  await wait(400);
  result.shots.push(await snap(page, '07-gameplay-action'));

  const worldCount = await page.evaluate(() => {
    const s = window.__gametest?.getState?.();
    return { enemies: s?.enemies?.length, bullets: s?.bullets?.length, players: s?.players?.length, phase: s?.phase, objective: s?.objective };
  });

  await page.evaluate(() => window.__gametest?.setInput?.({ dx: 0.9, dz: 0.9, yaw: 0, fire: true }));
  await wait(2500);
  const hurt = await page.evaluate(() => {
    const s = window.__gametest?.getState?.();
    return s?.players?.map((p) => ({ h: p.health, down: p.down }));
  });
  result.shots.push(await snap(page, '08-gameplay-extended'));
  await page.evaluate(() => window.__gametest?.clearInput?.());

  await page.keyboard.press('Escape');
  await wait(700);
  result.shots.push(await snap(page, '09-pause'));

  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.toLowerCase().includes('settings'));
    if (btn) btn.click();
  });
  await wait(600);
  result.shots.push(await snap(page, '10-pause-settings'));

  await page.evaluate(() => {
    const back = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Back'));
    if (back) back.click();
  });
  await wait(500);
  result.shots.push(await snap(page, '11-after-settings-back'));

  await page.keyboard.press('Escape');
  await wait(600);
  const phaseAfterUnpause = await page.evaluate(() => window.__gametest?.getState?.()?.phase);
  result.shots.push(await snap(page, '12-resumed'));

  await page.keyboard.press('Escape');
  await wait(400);
  await page.evaluate(() => window.__gametest?.goMenu?.());
  await wait(900);
  result.shots.push(await snap(page, '13-menu-return'));

  await page.evaluate(() => { try { window.__gametest?.startHost?.(); } catch {} });
  await wait(2500);
  const hostInfo = await page.evaluate(() => {
    const codeBox = document.querySelector('#hosting div[style*="monospace"]');
    const status = document.querySelector('#hosting-status')?.textContent;
    return { code: codeBox?.textContent, status };
  });
  result.shots.push(await snap(page, '14-hosting'));
  await page.evaluate(() => {
    const copyBtn = Array.from(document.querySelectorAll('#hosting button')).find((b) => b.textContent?.includes('Copy'));
    if (copyBtn) copyBtn.click();
  });
  await wait(600);
  result.copyToast = await page.evaluate(() => document.querySelector('#toast-stack')?.textContent || null);
  result.shots.push(await snap(page, '15-hosting-copy-toast'));

  await page.evaluate(() => {
    const cancel = Array.from(document.querySelectorAll('#hosting button')).find((b) => b.textContent?.includes('Cancel'));
    if (cancel) cancel.click();
  });
  await wait(600);

  await page.evaluate(() => { try { window.__gametest?.startJoin?.(''); } catch {} });
  await wait(700);
  result.joinErrors.push({ input: '', toast: await page.evaluate(() => document.querySelector('#toast-stack')?.textContent || null) });
  result.shots.push(await snap(page, '16-join-empty'));

  await page.evaluate(() => { try { window.__gametest?.startJoin?.('000000'); } catch {} });
  await wait(4000);
  result.joinErrors.push({ input: '000000', toast: await page.evaluate(() => document.querySelector('#toast-stack')?.textContent || null), state: await page.evaluate(() => window.__gametest?.getState?.()?.phase) });
  result.shots.push(await snap(page, '17-join-invalid'));

  result.finalState = await page.evaluate(() => window.__gametest?.getState?.());
  result.shots.push(await snap(page, '18-final'));

  result.canvasInfo = canvasInfo;
  result.worldCount = worldCount;
  result.hurt = hurt;
  result.phaseAfterUnpause = phaseAfterUnpause;
  result.hostInfo = hostInfo;

  await browser.close();
  server.close();

  result.logs = logs;
  result.http404 = http404;
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(result, (k, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v, 2));
  console.log('critic run done');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
