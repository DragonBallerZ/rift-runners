import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4173;

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ogg': 'audio/ogg',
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
  const logs = [];
  page.on('console', (msg) => {
    const text = `[${msg.type()}] ${msg.text()}`;
    logs.push(text);
    if (process.env.DEBUG) console.log(text);
  });
  page.on('pageerror', (err) => {
    const text = `[pageerror] ${err.message}`;
    logs.push(text);
    if (process.env.DEBUG) console.log(text);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      const text = `[http ${res.status()}] ${res.url()}`;
      logs.push(text);
    }
  });

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await new Promise((r) => setTimeout(r, 2000));

  const body = await page.evaluate(() => document.body?.outerHTML || '<no body>');
  const dom = { title: await page.title(), body };

  const screenshotPath = path.join(ROOT, 'playtest', 'screenshot.png');
  await page.screenshot({ path: screenshotPath });

  await browser.close();
  server.close();

  const out = { dom, logs, screenshotPath };
  fs.writeFileSync(path.join(ROOT, 'playtest', 'log.json'), JSON.stringify(out, null, 2));
  console.log(`Playtest done. Screenshot: ${screenshotPath}`);
  for (const l of logs) console.log(l);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
