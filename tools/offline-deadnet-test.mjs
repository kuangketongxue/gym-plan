// 真断网离线验收：本地起静态服务 → 打开一次并等预热完成 → 直接把服务器关掉（真断网，连 SW 也拿不到网）
// → 重载页面 → 统计 49 张动作图是否全部渲染；再把一张图从缓存删掉，验证占位图能正常显示。
// 用法: node tools/offline-deadnet-test.mjs --dir gym-plan/public [--port 8907] [--cdp 9351]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const get = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const DIR = path.resolve(get('dir', 'gym-plan/public'));
const PORT = +get('port', 8907);
const CDP_PORT = +get('cdp', 9351);
const CHROME = get('chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sockets = new Set();
const server = createServer(async (req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const rel = url === '/' ? '/index.html' : url;
  try {
    const buf = await readFile(path.join(DIR, rel));
    res.writeHead(200, { 'Content-Type': MIME[path.extname(rel)] || 'application/octet-stream', Connection: 'close' });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404');
  }
});
server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
const hardClose = () => new Promise((resolve) => { server.close(() => resolve()); sockets.forEach((s) => s.destroy()); });

const profile = mkdtempSync(path.join(os.tmpdir(), 'gym-dead-'));

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = new Map(); }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new Cdp(ws);
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && c.pending.has(m.id)) { const p = c.pending.get(m.id); c.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
      else if (m.method) (c.listeners.get(m.method) || []).forEach((f) => f(m.params));
    };
    return c;
  }
  send(method, params = {}, sessionId) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }); }
  once(method, ms = 90000) { return new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('超时 ' + method)), ms); const f = (p) => { clearTimeout(t); this.listeners.set(method, (this.listeners.get(method) || []).filter((x) => x !== f)); resolve(p); }; this.listeners.set(method, [...(this.listeners.get(method) || []), f]); }); }
}

async function main() {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--disable-extensions', `--user-data-dir=${profile}`, `--remote-debugging-port=${CDP_PORT}`, 'about:blank'], { stdio: 'ignore' });
  try {
    let wsUrl;
    for (let i = 0; i < 80; i++) { try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) { wsUrl = (await r.json()).webSocketDebuggerUrl; break; } } catch {} await sleep(250); }
    const cdp = await Cdp.connect(wsUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: S } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, S); await cdp.send('Runtime.enable', {}, S);
    const ev = async (expr, ap = false) => { const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: ap, returnByValue: true }, S); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };

    // 1) 联网打开一次，等 SW 把 55 张图预热完
    const loaded = cdp.once('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }, S);
    await loaded;
    const sw = await ev(`navigator.serviceWorker.ready.then(async()=>{for(let i=0;i<100;i++){if(navigator.serviceWorker.controller)break;await new Promise(r=>setTimeout(r,100));}return navigator.serviceWorker.controller?'controlled':'no-controller';})`, true);
    let imgCached = 0;
    for (let i = 0; i < 40; i++) {
      imgCached = await ev(`(async()=>{const ks=await caches.keys();let n=0;for(const k of ks){const c=await caches.open(k);n+=(await c.keys()).filter(r=>r.url.includes('/img/')).length;}return n;})()`, true);
      if (imgCached >= 55) break;
      await sleep(1000);
    }

    // 2) 真断网：把服务器关掉
    await hardClose();
    await sleep(500);
    const netDead = await ev(`fetch('/__dead_probe_'+Date.now()).then(r=>'http '+r.status).catch(()=>'network-dead')`, true);

    // 3) 重载，数图片
    const loaded2 = cdp.once('Page.loadEventFired', 30000).catch(() => null);
    await cdp.send('Page.reload', { ignoreCache: false }, S);
    await loaded2;
    const result = await ev(`(async()=>{
      const imgs=[...document.querySelectorAll('img')].filter(i=>i.getAttribute('src'));
      const H=document.body.scrollHeight;
      for(let y=0;y<H;y+=500){window.scrollTo(0,y);await new Promise(r=>setTimeout(r,80));}
      window.scrollTo(0,0);
      imgs.forEach(im=>{im.loading='eager';});
      for(let i=0;i<24;i++){ if(imgs.every(i=>i.complete)) break; await new Promise(r=>setTimeout(r,500)); }
      const ok=imgs.filter(i=>i.complete&&i.naturalWidth>0);
      const broken=imgs.filter(i=>i.complete&&!(i.naturalWidth>0)).map(i=>i.dataset.n);
      const pending=imgs.filter(i=>!i.complete).map(i=>i.dataset.n);
      // 占位测试：删一张没被懒加载用过的图，再看它能不能显示
      const ks=await caches.keys(); const c=await caches.open(ks[0]);
      const victim='/img/s05.webp'; await c.delete(victim);
      const ph=await new Promise(res=>{const i=new Image();i.onload=()=>res({w:i.naturalWidth,h:i.naturalHeight});i.onerror=()=>res('ONERROR');i.src=victim+'?miss='+Date.now();});
      return { total:imgs.length, ok:ok.length, brokenCount:broken.length, pendingCount:pending.length,
               broken:broken.slice(0,8), pending:pending.slice(0,8), placeholder:ph,
               title:document.title, controlled:!!navigator.serviceWorker.controller, online:navigator.onLine };
    })()`, true);

    console.log(JSON.stringify({ sw, imgCached, netDead, offline: result }, null, 2));
  } finally {
    chrome.kill(); await sleep(300); try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
}

main().catch(async (e) => { console.error('FAIL', e.message); try { await hardClose(); } catch {} process.exitCode = 1; });
