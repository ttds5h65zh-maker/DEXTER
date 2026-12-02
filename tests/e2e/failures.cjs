// AC-10…AC-14, AC-16, AC-44, AC-45, AC-50 (during errors): graceful failure and recovery.
const { serve, launch, fakeCamera, netRecorder, problems, FIX, OUT, checker, ONE_HAND, startTracking, waitForHand, diag } = require('./lib.cjs');

async function scenario(browser, base, { cam = {}, ua, viewport = { width: 390, height: 844 }, query = '?debug&quality=low' } = {}) {
  const context = await browser.newContext({ viewport, ...(ua ? { userAgent: ua } : {}) });
  await fakeCamera(context, FIX('right_hands.jpg'), { ...ONE_HAND, ...cam });
  const net = netRecorder(context, base);
  const page = await context.newPage();
  const errs = problems(page);
  await page.goto(base + query);
  return { context, page, net, errs };
}
const notice = (page) => page.evaluate(() => ({
  open: !document.querySelector('#notice').hidden,
  title: document.querySelector('#notice-title').textContent,
  primary: document.querySelector('#notice-primary').textContent,
  secondary: document.querySelector('#notice-secondary').hidden ? null : document.querySelector('#notice-secondary').textContent,
}));
const screen = (page) => page.evaluate(() => document.querySelector('.screen.is-active').id);

(async () => {
  const c = checker('Failures and recovery');
  const allNet = [];
  const allErrs = [];
  const browser = await launch();

  // AC-10 camera errors
  const srv = await serve();
  for (const [name, title] of [['NotAllowedError', 'Camera access is off'], ['NotFoundError', 'No camera found'], ['NotReadableError', 'The camera is busy']]) {
    const s = await scenario(browser, srv.base, { cam: { failWith: name } });
    await s.page.click('#start-btn');
    await s.page.waitForFunction(() => !document.querySelector('#notice').hidden, null, { timeout: 20000 });
    const n = await notice(s.page);
    c.check(`AC-10 ${name} → "${title}" with Try again + Browse`, n.title === title && n.primary === 'Try again' && n.secondary === 'Browse without camera', JSON.stringify(n));
    await s.page.click('#notice-secondary');
    await s.page.waitForTimeout(1500);
    c.check(`AC-10 ${name} → Browse opens`, (await screen(s.page)) === 'browse');
    allNet.push(...s.net.offOrigin()); allErrs.push(...s.errs);
    await s.context.close();
  }

  // AC-11 in-app browser
  {
    const s = await scenario(browser, srv.base, { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0' });
    c.check('AC-11 in-app banner on the landing screen', await s.page.isVisible('#inapp-banner'));
    await s.page.click('#start-btn');
    const n = await notice(s.page);
    c.check('AC-11 Start → "Open this page in Safari or Chrome" + Copy link + Browse',
      n.title === 'Open this page in Safari or Chrome' && n.primary === 'Copy link' && n.secondary === 'Browse without camera', JSON.stringify(n));
    c.check('AC-11 no camera request in the in-app browser', (await s.page.evaluate(() => window.__cam.requests)) === 0);
    await s.page.click('#notice-secondary');
    await s.page.waitForTimeout(1500);
    c.check('AC-11 Browse still opens', (await screen(s.page)) === 'browse');
    allNet.push(...s.net.offOrigin()); allErrs.push(...s.errs);
    await s.context.close();
  }
  await srv.close();

  // AC-12 / AC-13 model unavailable → clear message; Browse works without it
  {
    const srvB = await serve({ block: ['hand_landmarker.task'] });
    const s = await scenario(browser, srvB.base);
    await s.page.click('#start-btn');
    await s.page.waitForFunction(() => !document.querySelector('#notice').hidden, null, { timeout: 60000 });
    const n = await notice(s.page);
    c.check('AC-13 model failure → "Hand tracking could not start" with Try again + Browse',
      n.title === 'Hand tracking could not start' && n.primary === 'Try again' && n.secondary === 'Browse without camera', JSON.stringify(n));
    c.check('AC-13 the loader is not left spinning', await s.page.$eval('#loader', (e) => e.hidden));
    c.check('AC-13 camera released as soon as the error shows (before any tap)', (await s.page.evaluate(() => window.__cam.tracks.filter((t) => t.readyState === 'live').length)) === 0);
    await s.page.click('#notice-secondary');
    await s.page.waitForTimeout(3000);
    const browsing = await s.page.evaluate(() => document.querySelector('.screen.is-active').id === 'browse');
    await s.page.screenshot({ path: OUT('failures-browse-without-model.png') });
    c.check('AC-12 Browse works without the hand model', browsing);
    c.check('AC-13 camera released after the failure', (await s.page.evaluate(() => window.__cam.tracks.filter((t) => t.readyState === 'live').length)) === 0);
    allNet.push(...s.net.offOrigin()); allErrs.push(...s.errs.filter((e) => !/404|Failed to load resource/.test(e)));
    await s.context.close(); await srvB.close();
  }

  // Slow download: the loader offers Browse after 10 s instead of spinning silently
  {
    const srvS = await serve({ delay: { 'hand_landmarker.task': 25000 } });
    const s = await scenario(browser, srvS.base);
    await s.page.click('#start-btn');
    await s.page.waitForTimeout(12000);
    const loader = await s.page.evaluate(() => ({ text: document.querySelector('#loader-text').textContent, browse: !document.querySelector('#loader-browse').hidden, shown: !document.querySelector('#loader').hidden }));
    c.check('AC-13 slow model download: after 10 s the loader says so and offers Browse', loader.shown && loader.browse && /Still preparing/.test(loader.text), JSON.stringify(loader));
    await s.context.close(); await srvS.close();
  }

  // A download that never progresses gives up with a clear message (stall limit shortened to 4 s via ?debug)
  {
    const srvT = await serve({ delay: { 'hand_landmarker.task': 20000 } });
    const s = await scenario(browser, srvT.base, { query: '?debug&quality=low&stall=4' });
    await s.page.click('#start-btn');
    await s.page.waitForFunction(() => !document.querySelector('#notice').hidden, null, { timeout: 15000 });
    const n = await notice(s.page);
    const live = await s.page.evaluate(() => window.__cam.tracks.filter((t) => t.readyState === 'live').length);
    c.check('AC-13 stalled model download → "Hand tracking didn’t finish loading" + Try again + Browse; camera released',
      n.title === 'Hand tracking didn’t finish loading' && n.primary === 'Try again' && n.secondary === 'Browse without camera' && live === 0, JSON.stringify({ ...n, live }));
    c.check('AC-13 the loader is not left spinning after a stall', await s.page.$eval('#loader', (e) => e.hidden));
    allNet.push(...s.net.offOrigin());
    await s.context.close(); await srvT.close();
  }

  // AC-14 WebGL context loss → message → Restart works
  {
    const srvC = await serve();
    const s = await scenario(browser, srvC.base);
    await startTracking(s.page);
    await waitForHand(s.page);
    await s.page.evaluate(() => window.perlee.overlay.renderer.getContext().getExtension('WEBGL_lose_context').loseContext());
    await s.page.waitForFunction(() => !document.querySelector('#notice').hidden, null, { timeout: 10000 });
    const n = await notice(s.page);
    const afterLoss = await diag(s.page);
    c.check('AC-14 context loss → "The 3D view was interrupted" + Restart; camera released', n.title === 'The 3D view was interrupted' && n.primary === 'Restart' && afterLoss.liveTracks === 0, JSON.stringify(n));
    await s.page.click('#notice-primary');
    await s.page.waitForFunction(() => { const d = window.perlee.diag(); return d.loopActive && d.tracker.ready; }, null, { timeout: 60000 });
    await waitForHand(s.page);
    const fresh = await s.page.evaluate(() => !window.perlee.overlay.renderer.getContext().isContextLost());
    c.check('AC-14 Restart builds a fresh 3D view and tracking resumes', fresh);
    allNet.push(...s.net.offOrigin()); allErrs.push(...s.errs.filter((e) => !/CONTEXT_LOST|context lost/i.test(e)));
    await s.context.close(); await srvC.close();
  }

  // AC-44 missing HDR → built-in studio; AC-45 missing fonts → fallback fonts
  {
    const srvM = await serve({ block: ['studio_small_03', '.woff2'] });
    const s = await scenario(browser, srvM.base);
    await startTracking(s.page);
    await waitForHand(s.page);
    const env = await s.page.evaluate(() => ({ gain: window.perlee.overlay.envGain, env: !!window.perlee.overlay.scene.environment, notice: !document.querySelector('#notice').hidden }));
    c.check('AC-44 missing HDR → built-in studio, no error shown', env.env && env.gain === 0.75 && !env.notice, JSON.stringify(env));
    const font = await s.page.evaluate(() => getComputedStyle(document.querySelector('h1')).fontFamily);
    c.check('AC-45 missing fonts → the app still works with fallback fonts', /Cormorant/.test(font) && (await diag(s.page)).loopActive);
    await s.page.screenshot({ path: OUT('failures-missing-assets.png') });
    allNet.push(...s.net.offOrigin()); allErrs.push(...s.errs.filter((e) => !/404|Failed to load resource|downloadable font/i.test(e)));
    await s.context.close(); await srvM.close();
  }

  c.check('AC-50 no off-origin requests during any failure or recovery', allNet.length === 0, JSON.stringify(allNet));
  c.check('AC-51 no CSP violations or unexpected page errors', allErrs.length === 0, allErrs.join(' | '));
  const failed = c.report();
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
