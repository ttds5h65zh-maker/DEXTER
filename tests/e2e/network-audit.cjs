// Privacy: runs the real try-on (real MediaPipe inference on a fixture image) for longer
// than MediaPipe's 60 s logging interval, then exits the try-on (which closes/flushes),
// and lists every request attempted to anything other than the site's own origin.
// Usage: node tests/e2e/network-audit.cjs [seconds=75]
const { serve, launch, fakeCamera, netRecorder, problems, FIX, checker } = require('./lib.cjs');

(async () => {
  const seconds = +(process.argv[2] || 75);
  const srv = await serve();
  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await fakeCamera(context, FIX('right_hands.jpg'));
  const net = netRecorder(context, srv.base);
  const page = await context.newPage();
  const errs = problems(page);
  const c = checker(`Network audit (${seconds}s of live tracking)`);

  await page.goto(srv.base + '?quality=low');
  await page.click('#start-btn');
  await page.waitForFunction(() => document.querySelector('#loader')?.hidden, null, { timeout: 90000 });
  const t0 = Date.now();
  while (Date.now() - t0 < seconds * 1000) await page.waitForTimeout(5000);
  await page.click('#tryon [data-action="home"]'); // exit: closes the camera session
  await page.waitForTimeout(3000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(2000);

  const off = net.offOrigin();
  for (const r of off) console.log(`  off-origin ${r.outcome}: ${r.method} ${r.url} (${r.type})`);
  c.check('no off-origin requests attempted', off.length === 0, `${off.length} attempted`);
  const csp = errs.filter((e) => /Content Security Policy|Refused to/i.test(e));
  c.check('no CSP violations', csp.length === 0, csp.join(' | '));
  c.check('no page errors', errs.filter((e) => e.startsWith('pageerror')).length === 0, errs.join(' | '));
  console.log(`  same-origin requests: ${net.log.filter((e) => e.outcome === 'attempted').length - off.length}`);
  const failed = c.report();
  await browser.close(); await srv.close();
  process.exit(failed ? 1 : 0);
})();
