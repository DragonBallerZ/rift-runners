import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = path.join(ROOT, 'dist');
const PORT = 4179;
function startStatic() {
  return http.createServer((req, res) => {
    let url = new URL(req.url, `http://localhost`).pathname;
    if (url === '/') url = '/index.html';
    const file = path.join(DIST, decodeURIComponent(url));
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(file).toLowerCase();
      res.setHeader('Content-Type', ({
        '.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg',
        '.m4a':'audio/mp4','.ogg':'audio/ogg','.mp3':'audio/mpeg','.glb':'model/gltf-binary'
      })[ext] || 'application/octet-stream');
      res.writeHead(200); res.end(data);
    });
  }).listen(PORT);
}

(async () => {
  const server = startStatic();
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');
  const events = [];
  cdp.on('Network.responseReceived', e => events.push({type:'response', url:e.response.url, status:e.response.status, mime:e.response.mimeType}));
  cdp.on('Network.loadingFailed', e => events.push({type:'fail', requestId:e.requestId, error:e.errorText}));
  cdp.on('Network.loadingFinished', e => events.push({type:'finish', requestId:e.requestId}));
  cdp.on('Runtime.consoleAPICalled', e => events.push({type:'console', level:e.type, args:e.args.map(a=>a.value||a.description||JSON.stringify(a))}));
  await cdp.send('Runtime.enable');
  await page.goto(`http://localhost:${PORT}/`, { waitUntil:'networkidle0', timeout:30000 });
  await new Promise(r=>setTimeout(r,500));
  await page.evaluate(() => window.__gametest?.startOverlay?.());
  await new Promise(r=>setTimeout(r,1500));
  await page.evaluate(async () => { await window.__gametest?.assetsReady; });
  await new Promise(r=>setTimeout(r,1000));
  fs.writeFileSync(path.join(ROOT,'playtest/network-check.json'), JSON.stringify(events,null,2));
  console.log('events:', events.length);
  events.forEach(e => console.log(JSON.stringify(e)));
  server.close();
  await browser.close();
})();
