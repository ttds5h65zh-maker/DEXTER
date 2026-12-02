// AC-01, AC-02, AC-03, AC-61: landing, explicit camera start, defaults, refresh and Back.
// Real MediaPipe inference on a fixture image in headless Chromium (emulation, not a phone).
const { serve, launch, fakeCamera, netRecorder, problems, FIX, OUT, checker, ONE_HAND, startTracking, waitForHand, diag } = require('./lib.cjs');

(async () => {
  const srv = await serve();
  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await fakeCamera(context, FIX('right_hands.jpg'), ONE_HAND);
  const net = netRecorder(context, srv.base);
  const page = await context.newPage();
  const errs = problems(page);
  const c = checker('Journey');

  await page.goto(srv.base + '?debug&quality=low');
  const landing = await page.evaluate(() => ({
    active: document.querySelector('.screen.is-active')?.id,
    title: document.querySelector('#title')?.textContent.replace(/\s+/g, ' ').trim(),
    tagline: document.querySelector('.tagline')?.textContent.trim(),
    start: document.querySelector('#start-btn')?.textContent.trim(),
    browse: document.querySelector('#browse-btn')?.textContent.trim(),
    privacy: document.querySelector('.privacy')?.textContent.replace(/\s+/g, ' ').trim(),
    footer: document.querySelector('.footer')?.textContent.replace(/\s+/g, ' ').trim(),
  }));
  c.check('AC-01 landing is the first screen', landing.active === 'landing');
  c.check('AC-01 title and tagline', landing.title === 'Perlée en lumière' && landing.tagline === 'Try on the golden beads', `${landing.title} / ${landing.tagline}`);
  c.check('AC-01 Start and Browse buttons', landing.start === 'Start try-on' && landing.browse === 'Browse without camera');
  c.check('AC-01 privacy note', landing.privacy === 'The camera only starts when you tap. Everything is processed on your phone. Nothing is recorded, uploaded or stored.');
  c.check('AC-01 footer', /Not an official Van Cleef & Arpels experience\.$/.test(landing.footer) && landing.footer.startsWith('Concept prototype by Meridian Digital Team'));
  await page.waitForTimeout(2500);
  c.check('AC-01 no camera request before tapping Start', (await page.evaluate(() => window.__cam.requests)) === 0);
  await page.screenshot({ path: OUT('journey-landing.png') });

  await startTracking(page);
  const cons = await page.evaluate(() => window.__cam.constraints);
  c.check('AC-02 exactly one camera request, video only, rear preferred',
    cons.length === 1 && cons[0].audio === false && cons[0].video.facingMode.ideal === 'environment', JSON.stringify(cons[0]));
  const d = await diag(page);
  c.check('AC-03 defaults Ring · Signature · ring finger · yellow',
    d.state.piece === 'ring' && d.state.styles.join() === 'signature' && d.state.fingers.join() === 'ring' && d.state.metal === 'yellow', JSON.stringify(d.state));
  c.check('AC-35 control panel starts compact', await page.$eval('#controls-more', (e) => e.hidden));

  await waitForHand(page);
  const ring = await page.evaluate(() => {
    const o = window.perlee.overlay;
    const p = o.fingers.ring.pieces[0];
    return { visible: p.group.visible, opacity: p.group.children[0].material.opacity };
  });
  c.check('AC-04 the Signature ring is shown when a hand is in view', ring.visible && ring.opacity > 0.9, JSON.stringify(ring));
  await page.screenshot({ path: OUT('journey-tryon.png') });

  // Back from the try-on → landing, camera off.
  await page.goBack();
  await page.waitForTimeout(800);
  const afterBack = await page.evaluate(() => ({ screen: document.querySelector('.screen.is-active').id, ...window.perlee.diag() }));
  c.check('AC-61 browser Back returns to landing', afterBack.screen === 'landing');
  c.check('AC-61 …and the camera is off', afterBack.liveTracks === 0 && !afterBack.loopActive);

  // Browse → Back → landing.
  await page.click('#browse-btn');
  await page.waitForTimeout(1200);
  await page.goBack();
  await page.waitForTimeout(600);
  c.check('AC-61 Back from Browse returns to landing', (await page.evaluate(() => document.querySelector('.screen.is-active').id)) === 'landing');

  // Refresh during the try-on → landing, no camera request.
  await startTracking(page);
  await page.reload();
  await page.waitForTimeout(1500);
  const afterReload = await page.evaluate(() => ({ screen: document.querySelector('.screen.is-active').id, requests: window.__cam.requests }));
  c.check('AC-61 refresh lands on landing without asking for the camera', afterReload.screen === 'landing' && afterReload.requests === 0, JSON.stringify(afterReload));

  c.check('AC-50 no off-origin requests', net.offOrigin().length === 0, JSON.stringify(net.offOrigin()));
  c.check('AC-51 no CSP violations or page errors', errs.length === 0, errs.join(' | '));
  const failed = c.report();
  await browser.close(); await srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
