import puppeteer from 'puppeteer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIVE_URL = process.env.LIVE_URL || 'https://dragonballerz.github.io/rift-runners/';
const OUT = path.dirname(fileURLToPath(import.meta.url));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });

  const logs = [];
  const failures = [];
  page.on('console', (msg) => { logs.push(`[${msg.type()}] ${msg.text()}`); });
  page.on('pageerror', (err) => { const t = `[pageerror] ${err.message}`; logs.push(t); failures.push(t); });
  page.on('response', (res) => { if (res.status() >= 400) { const t = `[http ${res.status()}] ${res.url()}`; logs.push(t); failures.push(t); } });

  await page.goto(LIVE_URL, { waitUntil: 'networkidle0', timeout: 45000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0', timeout: 45000 });
  await wait(3500);

  const modelStatus = await page.evaluate(() => window.__gametest?.modelStatus?.());
  const { loaded = [], expected = [] } = modelStatus || {};
  const missing = expected.filter((n) => !loaded.includes(n));
  if (missing.length) failures.push(`models not all loaded; missing=${missing.join(',')}; loaded=${loaded.length}`);

  await page.evaluate(() => window.__gametest?.startOverlay?.());
  await wait(500);
  await page.evaluate(() => void window.__gametest.startSolo());
  await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'briefing', { timeout: 15000 });
  await page.evaluate(() => window.__gametest?.skipCutscene?.());
  const reachedPlaying = await page.waitForFunction(() => window.__gametest?.getState?.()?.phase === 'playing', { timeout: 15000 }).then(() => true).catch(() => false);
  if (!reachedPlaying) {
    const phase = await page.evaluate(() => window.__gametest?.getState?.()?.phase);
    failures.push(`game did not reach playing phase; currently ${phase}`);
  }

  await wait(1000);
  await page.evaluate(() => window.__gametest?.setInput?.({ dx: 0.3, dz: 0.2, yaw: 0.05, fire: true }));
  await wait(1200);
  await page.evaluate(() => window.__gametest?.clearInput?.());

  const shot = path.join(OUT, 'verify-live.png');
  await page.screenshot({ path: shot });

  await browser.close();

  const allModelsLoaded = missing.length === 0;
  const result = { url: LIVE_URL, modelStatus: { ...modelStatus, allModelsLoaded }, failures, logs, screenshot: shot };
  fs.writeFileSync(path.join(OUT, 'verify-live-report.json'), JSON.stringify(result, null, 2));
  console.log(`Live URL: ${LIVE_URL}`);
  console.log(`All models loaded: ${allModelsLoaded}`);
  console.log(`Errors/failures: ${failures.length}`);
  if (failures.length) {
    for (const f of failures) console.log('  - ' + f);
    process.exit(1);
  }
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
