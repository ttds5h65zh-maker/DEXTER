// AC-62: smoke test against the deployed HTTPS site.
// Usage: node tests/e2e/smoke-deployed.cjs [url=https://ttds5h65zh-maker.github.io/DEXTER/]
// Loads the page, starts the try-on with a fixture camera, and checks that the page,
// modules, WASM, model, fonts and HDR all load from the same origin, with no off-origin
// requests and no errors. Needs network access to the host.
const { launch, fakeCamera, netRecorder, problems, FIX, OUT, checker, ONE_HAND } = require('./lib.cjs');

(async () => {
  const url = process.argv[2] || 'https://ttds5h65zh-maker.github.io/DEXTER/';
  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await fakeCamera(context, FIX('right_hands.jpg'), ONE_HAND);
  const net = netRecorder(context, url);
  const loaded = [];
  context.on('response', (r) => loaded.push({ url: r.url(), status: r.status(), type: r.headers()['content-type'] || '' }));
  const page = await context.newPage();
  const errs = problems(page);
  const c = checker(`Deployed smoke test: ${url}`);

  const res = await page.goto(url + '?debug&quality=low', { waitUntil: 'load' });
  c.check('page served over HTTPS with 200', url.startsWith('https://') && res.status() === 200, `${res.status()}`);
  c.check('it is the try-on (landing screen present)', await page.isVisible('#start-btn'));
  await page.click('#start-btn');
  await page.waitForFunction(() => window.perlee?.diag?.().tracker.ready, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(5000);
  const origin = new URL(url).origin;
  const ok = (part) => loaded.some((r) => r.url.startsWith(origin) && r.url.includes(part) && r.status === 200);
  for (const [label, part] of [['app modules', 'js/app.js'], ['three.js', 'vendor/three/three.core.js'], ['MediaPipe bundle', 'vision_bundle.mjs'],
    ['WASM', 'vision_wasm_internal.wasm'], ['hand model', 'hand_landmarker.task'], ['fonts', '.woff2'], ['studio HDR', 'studio_small_03_1k.hdr']]) {
    c.check(`${label} loaded from the same origin`, ok(part));
  }
  const wasm = loaded.find((r) => r.url.includes('.wasm'));
  c.check('WASM served as application/wasm', wasm && /application\/wasm/.test(wasm.type), wasm?.type);
  c.check('hand tracking ready', await page.evaluate(() => window.perlee.diag().tracker.ready));
  c.check('no off-origin requests', net.offOrigin().length === 0, JSON.stringify(net.offOrigin()));
  c.check('no CSP violations or page errors', errs.length === 0, errs.join(' | '));
  await page.screenshot({ path: OUT('smoke-deployed.png') });
  const failed = c.report();
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
