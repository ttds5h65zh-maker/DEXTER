// Shared helpers for the end-to-end tests (Playwright + the preinstalled Chromium).
// Test-only code: nothing here is loaded by the production site.
//
//  - serve():        static server that mirrors GitHub Pages, i.e. the site lives under
//                    the /DEXTER/ subpath, with the MIME types Pages uses.
//  - launch():       Chromium with software WebGL (SwiftShader) so tests run headless.
//  - fakeCamera():   replaces getUserMedia with a canvas stream of a fixture image.
//                    The real MediaPipe model still runs on those frames.
//  - netRecorder():  records every request the browser context *attempts*, including
//                    workers and requests that fail or are blocked.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/DEXTER/';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.task': 'application/octet-stream', '.hdr': 'application/octet-stream',
};

/**
 * Starts the static server. `block` = path substrings that answer 404 (missing-asset tests);
 * `delay` = { substring: ms } to hold a response back (slow-download tests).
 */
function serve({ port = 0, block = [], delay = {} } = {}) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      if (!url.pathname.startsWith(PREFIX)) { res.writeHead(404); return res.end('outside site'); }
      let rel = decodeURIComponent(url.pathname.slice(PREFIX.length)) || 'index.html';
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || block.some((b) => rel.includes(b)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); return res.end('not found');
      }
      const wait = Object.entries(delay).find(([k]) => rel.includes(k))?.[1] || 0;
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      }, wait);
    });
    server.listen(port, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}${PREFIX}`;
      resolve({ base, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

function launch() {
  return chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
}

/**
 * Installs a fake camera that streams `imagePath` (a fixture).
 * In the page: window.__cam.blank = true shows a plain frame (no hand);
 * window.__cam.motion = fn(t) → {dx, dy, rot, scale} moves the photo (synthetic motion);
 * window.__cam.tracks lists every track handed out (for lifecycle checks).
 */
async function fakeCamera(context, imagePath, {
  devices = 2, failWith = null, delayMs = 0, facingReport = true,
  crop = null, size = null, flipX = false, brightness = 1, recolor = null, skin = 1,
} = {}) {
  const src = 'data:image/jpeg;base64,' + fs.readFileSync(imagePath).toString('base64');
  await context.addInitScript(({ src, devices, failWith, delayMs, facingReport, crop, size, flipX, brightness, recolor, skin }) => {
    window.__cam = { blank: false, motion: null, flip: false, tracks: [], requests: 0, bg: '#d9d4cc', constraints: [], maxLive: 0 };
    // Continuous monitor: the most camera tracks ever live at the same moment.
    setInterval(() => {
      const live = window.__cam.tracks.filter((t) => t.readyState === 'live').length;
      if (live > window.__cam.maxLive) window.__cam.maxLive = live;
    }, 25);
    navigator.mediaDevices.enumerateDevices = async () =>
      Array.from({ length: devices }, (_, i) => ({ kind: 'videoinput', deviceId: `cam${i}`, label: `Camera ${i}` }));
    // Fixture preparation (test only): crop one hand, fit it into a frame of `size`,
    // mirror it (a left hand from a right one), darken it (low light) and/or replace a
    // near-white background with a colour.
    async function prepare() {
      const im = new Image(); im.src = src; await im.decode();
      const [cx, cy, cw, ch] = crop || [0, 0, im.width, im.height];
      const [W, H] = size || [cw, ch];
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d');
      g.fillStyle = '#e1d9cd'; g.fillRect(0, 0, W, H);
      const k = Math.min(W / cw, H / ch);
      g.save();
      if (flipX) { g.translate(W, 0); g.scale(-1, 1); }
      g.drawImage(im, cx, cy, cw, ch, (W - cw * k) / 2, (H - ch * k) / 2, cw * k, ch * k);
      g.restore();
      if (recolor || brightness !== 1 || skin !== 1) {
        const d = g.getImageData(0, 0, W, H);
        const [rr, rg, rb] = recolor ? [1, 3, 5].map((i) => parseInt(recolor.slice(i, i + 2), 16)) : [0, 0, 0];
        for (let i = 0; i < d.data.length; i += 4) {
          let r = d.data[i], gg = d.data[i + 1], b = d.data[i + 2];
          const background = (Math.min(r, gg, b) > 200 && Math.max(r, gg, b) - Math.min(r, gg, b) < 30)
            || (Math.abs(r - 0xe1) < 3 && Math.abs(gg - 0xd9) < 3 && Math.abs(b - 0xcd) < 3);
          if (recolor && background && !(Math.abs(r - 0xe1) < 3 && Math.abs(gg - 0xd9) < 3)) { r = rr; gg = rg; b = rb; }
          const k = background ? brightness : brightness * skin;   // `skin` darkens only the hand
          d.data[i] = r * k; d.data[i + 1] = gg * k; d.data[i + 2] = b * k;
        }
        g.putImageData(d, 0, 0);
      }
      return c;
    }
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.__cam.requests++;
      window.__cam.constraints.push(JSON.parse(JSON.stringify(constraints)));
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      if (failWith) throw new DOMException('fake failure', failWith);
      const im = await prepare();
      const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
      const ctx = cv.getContext('2d');
      const t0 = performance.now();
      const draw = () => {
        const c = window.__cam;
        ctx.fillStyle = c.bg; ctx.fillRect(0, 0, cv.width, cv.height);
        if (c.blank) return;
        const m = c.motion ? c.motion((performance.now() - t0) / 1000) : null;
        ctx.save();
        if (c.flip) { ctx.translate(cv.width, 0); ctx.scale(-1, 1); }   // runtime: show the other hand
        if (m) {
          ctx.translate(cv.width / 2 + (m.dx || 0), cv.height / 2 + (m.dy || 0));
          ctx.rotate(m.rot || 0); ctx.scale(m.scale || 1, m.scale || 1);
          ctx.translate(-cv.width / 2, -cv.height / 2);
        }
        ctx.drawImage(im, 0, 0);
        ctx.restore();
      };
      setInterval(draw, 33); draw();
      const stream = cv.captureStream(30);
      const facing = constraints?.video?.facingMode?.ideal;
      for (const t of stream.getVideoTracks()) {
        t.getSettings = () => ({ ...(facingReport ? { facingMode: facing } : {}), width: cv.width, height: cv.height });
        window.__cam.tracks.push(t);
      }
      return stream;
    };
  }, { src, devices, failWith, delayMs, facingReport, crop, size, flipX, brightness, recolor, skin });
}

/** Records every request the context attempts (page + workers), with failures. */
function netRecorder(context, base) {
  const origin = new URL(base).origin;
  const log = [];
  context.on('request', (r) => log.push({ url: r.url(), method: r.method(), type: r.resourceType(), outcome: 'attempted' }));
  context.on('requestfailed', (r) => log.push({ url: r.url(), method: r.method(), type: r.resourceType(), outcome: `failed: ${r.failure()?.errorText}` }));
  const offOrigin = () => log.filter((e) => !e.url.startsWith(origin) && !e.url.startsWith('data:') && !e.url.startsWith('blob:'));
  return { log, offOrigin };
}

/** Collects page errors, console errors and CSP violations. */
function problems(page) {
  const list = [];
  page.on('pageerror', (e) => list.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    const t = m.text();
    // MediaPipe's WASM prints its own glog/TFLite info lines through console.error
    // ("INFO: …", "I1202 …", "W1202 …"); those are logs, not errors.
    const mediapipeLog = /^(INFO:|[IW]\d{4} )/.test(t);
    if ((m.type() === 'error' && !mediapipeLog) || /Content Security Policy|Refused to/i.test(t)) list.push(`console.${m.type()}: ${t}`);
  });
  return list;
}

const FIX = (name) => path.join(ROOT, 'tests', 'fixtures', name);
const OUT = (name) => {
  const dir = path.join(ROOT, 'tests', 'output');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
};

/** Pass/fail bookkeeping that prints a compact report. */
function checker(title) {
  const results = [];
  return {
    check(name, ok, detail = '') { results.push({ name, ok: !!ok, detail }); },
    report() {
      console.log(`\n== ${title}`);
      for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  — ${r.detail}` : ''}`);
      const failed = results.filter((r) => !r.ok).length;
      console.log(failed ? `${failed} failed` : 'all passed');
      return failed;
    },
  };
}

/** The single right hand from right_hands.jpg, fitted into a 720×1280 portrait frame. */
const ONE_HAND = { crop: [360, 0, 360, 382], size: [720, 1280] };

/** Taps Start and waits until tracking is running (real inference). */
async function startTracking(page, { timeout = 90000 } = {}) {
  await page.click('#start-btn');
  await page.waitForFunction(() => {
    const d = window.perlee?.diag?.();
    return d && d.tracker.ready && d.loopActive && document.querySelector('#loader').hidden;
  }, null, { timeout });
}

/** Waits until the jewellery is on the hand (presence visible). */
async function waitForHand(page, { timeout = 60000 } = {}) {
  await page.waitForFunction(() => window.perlee?.overlay?.presence?.state === 'visible' && window.perlee.overlay.presenceAlpha > 0.9, null, { timeout });
}

/** Opens the full controls (Customise). */
async function expand(page) {
  if (await page.$eval('#controls-more', (e) => e.hidden)) await page.click('#customise-btn');
}

const diag = (page) => page.evaluate(() => window.perlee.diag());

module.exports = { serve, launch, fakeCamera, netRecorder, problems, FIX, OUT, checker, ROOT, ONE_HAND, startTracking, waitForHand, expand, diag };
