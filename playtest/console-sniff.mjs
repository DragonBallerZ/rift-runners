import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4177;
function startStatic() {
  return http.createServer((req, res) => {
    let url = new URL(req.url, `http://localhost`).pathname;
    if (url === '/') url = '/index.html';
    const file = path.join(DIST, decodeURIComponent(url));
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end('Forbidden'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(file).toLowerCase();
      res.setHeader('Content-Type', ({
        '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg',
        '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary'
      })[ext] || 'application/octet-stream');
      res.writeHead(200); res.end(data);
    });
  }).listen(PORT);
}

(async () => {
  const server = startStatic();
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const logs = [];
  const cdp = await page.target().createCDPSession();
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => logs.push(`[cdp ${type}] ${args.map(a => a.value ?? a.description ?? JSON.stringify(a)).join(' ')}`));
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => logs.push(`[cdp exception] ${exceptionDetails.exception?.description ?? exceptionDetails.text}`));
  cdp.on('Log.entryAdded', ({ entry }) => logs.push(`[cdp browser] ${entry.level}: ${entry.text}`));
  cdp.on('Network.loadingFailed', ({ requestId, errorText }) => logs.push(`[cdp netfail] ${errorText}`));
  page.on('pageerror', err => logs.push(`[pageerror] ${err.message}`));
  page.on('response', res => { if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`); });
  page.on('console', msg => logs.push(`[console ${msg.type()}] ${msg.text()}`));

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });
  await new Promise(r => setTimeout(r, 2500));
  await page.evaluate(() => { window.__gametest?.startOverlay?.(); });
  await new Promise(r => setTimeout(r, 1000));
  await page.evaluate(() => { window.__gametest?.startSolo?.(); });
  await new Promise(r => setTimeout(r, 1500));
  await page.evaluate(() => { window.__gametest?.skipCutscene?.(); });
  await new Promise(r => setTimeout(r, 2000));
  fs.writeFileSync(path.join(ROOT, 'playtest', 'console-sniff-log.json'), JSON.stringify({ logs }, null, 2));
  await browser.close();
  server.close();
  console.log('Logs:', logs.length);
  for (const l of logs) console.log(l);
})();
