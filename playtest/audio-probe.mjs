import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4177;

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

async function main() {
  await runBuild();
  const server = startStatic();
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  page.on('response', (res) => { if (res.status() >= 400) consoleErrors.push(`[http ${res.status()}] ${res.url()}`); });

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/manifest.json'), 'utf8'));
  const audioEntries = manifest.filter(e => ['music', 'sfx', 'voice'].includes(e.category) || String(e.sourceType).startsWith('audio') || (e.local || '').match(/\.(m4a|ogg|mp3|wav)$/i));

  const base = `http://localhost:${PORT}/`;
  await page.goto(`${base}index.html`, { waitUntil: 'domcontentloaded' });
  const results = await page.evaluate(async (entries, baseUrl) => {
    const out = [];
    for (const e of entries) {
      const localUrl = baseUrl + e.local.replace(/^public\//, '');
      try {
        const res = await fetch(localUrl, { method: 'GET' });
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok) {
          out.push({ id: e.id, url: localUrl, ok: false, error: `http ${res.status}` });
          continue;
        }
        const buf = await res.arrayBuffer();
        const AC = window.AudioContext || window.webkitAudioContext;
        const ctx = new AC();
        const audio = await ctx.decodeAudioData(buf.slice(0));
        const ch = audio.getChannelData(0);
        let sum = 0, peak = 0;
        for (let i = 0; i < ch.length; i++) {
          const s = ch[i];
          sum += s * s;
          peak = Math.max(peak, Math.abs(s));
        }
        const rms = Math.sqrt(sum / ch.length);
        const crest = rms > 0 ? peak / rms : 0;
        out.push({
          id: e.id,
          url: localUrl,
          source_url: e.source_url,
          ok: true,
          contentType,
          status: res.status,
          duration: audio.duration,
          sampleRate: audio.sampleRate,
          channels: audio.numberOfChannels,
          bytes: buf.byteLength,
          rms: +rms.toFixed(6),
          peak: +peak.toFixed(6),
          crest: +crest.toFixed(3),
        });
      } catch (err) {
        out.push({ id: e.id, url: localUrl, ok: false, error: String(err && err.message ? err.message : err) });
      }
    }
    return out;
  }, audioEntries, base);

  const passed = results.every(r => r.ok && r.rms > 0.001 && r.crest > 2 && r.duration > 0);
  const report = { passed, timestamp: new Date().toISOString(), count: results.length, files: results, consoleErrors };
  fs.writeFileSync(path.join(ROOT, 'playtest/audio-probe.json'), JSON.stringify(report, null, 2));
  console.log(`Audio probe: ${passed ? 'PASS' : 'FAIL'} (${results.length} files)`);
  console.log('Report: playtest/audio-probe.json');

  await browser.close();
  server.closeAllConnections();
  server.close();
  process.exit(passed ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
