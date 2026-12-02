// AC-06, AC-07, AC-08, AC-09, AC-15, AC-22, AC-24: one stream, one loop, one cleanup path.
// Real inference on a fixture (headless Chromium; emulation, not a phone).
const { serve, launch, fakeCamera, netRecorder, problems, FIX, checker, ONE_HAND, startTracking, waitForHand, diag } = require('./lib.cjs');

const liveFake = (page) => page.evaluate(() => window.__cam.tracks.filter((t) => t.readyState === 'live').length);
const setHidden = (page, hidden) => page.evaluate((h) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

(async () => {
  const srv = await serve();
  const browser = await launch();
  const c = checker('Lifecycle');

  // ---- main context -----------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await fakeCamera(context, FIX('right_hands.jpg'), ONE_HAND);
  const net = netRecorder(context, srv.base);
  const page = await context.newPage();
  const errs = problems(page);
  await page.goto(srv.base + '?debug&quality=low');
  await startTracking(page);
  await waitForHand(page);

  // AC-22 / AC-23: frames and metrics
  await page.waitForTimeout(3000);
  let d = await diag(page);
  c.check('AC-22 frame IDs advance; no duplicate processing of a camera frame', d.lastFrameId > 3 && d.duplicateFrames === 0, `frames ${d.lastFrameId}, duplicates ${d.duplicateFrames}`);
  c.check('AC-23 camera, tracking, render, inference and pose age reported separately',
    d.metrics.cameraFps > 0 && d.metrics.trackingHz > 0 && d.metrics.renderFps > 0 && d.metrics.inferenceMs > 0 && d.metrics.poseAgeMs >= 0,
    JSON.stringify(Object.fromEntries(Object.entries(d.metrics).map(([k, v]) => [k, +v.toFixed(1)]))));

  // AC-06: exit
  await page.click('#tryon [data-action="home"]');
  await page.waitForTimeout(700);
  d = await diag(page);
  c.check('AC-06 exit stops every camera track and the loop', (await liveFake(page)) === 0 && d.liveTracks === 0 && !d.loopActive);

  // AC-07: background / resume
  await startTracking(page);
  await setHidden(page, true);
  await page.waitForTimeout(500);
  d = await diag(page);
  const resumeShown = await page.$eval('#resume', (e) => !e.hidden);
  c.check('AC-07 hidden page: zero live tracks, loop stopped, Resume shown', (await liveFake(page)) === 0 && !d.loopActive && resumeShown);
  await setHidden(page, false);
  await page.waitForTimeout(800);
  c.check('AC-07 returning does not restart the camera by itself', (await liveFake(page)) === 0);
  c.check('AC-07 the Resume card also offers Browse', await page.isVisible('#resume [data-action="browse"]'));
  const before = await diag(page);
  await page.click('#resume [data-action="resume"]');
  await page.waitForFunction(() => window.perlee.diag().loopActive, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  d = await diag(page);
  c.check('AC-07 Resume runs exactly one stream and starts exactly one loop',
    (await liveFake(page)) === 1 && d.loopActive && d.duplicateFrames === 0 && d.loopStarts === before.loopStarts + 1, `loop starts +${d.loopStarts - before.loopStarts}`);
  c.check('AC-24 resuming resets MediaPipe\'s tracking state (new session)', d.trackingResets > before.trackingResets, `resets ${before.trackingResets} → ${d.trackingResets}`);

  // AC-08: 10 cycles of exit/start, flip, background/resume (live tracks monitored every 25 ms)
  await page.evaluate(() => { window.__cam.maxLive = 0; });
  const startsBefore = (await diag(page)).loopStarts;
  const resetsBefore = (await diag(page)).trackingResets;
  let worstLive = 0, worstDup = 0;
  for (let i = 0; i < 10; i++) {
    const step = i % 3;
    if (step === 0) {
      await page.click('#tryon [data-action="home"]'); await page.waitForTimeout(300);
      await startTracking(page);
    } else if (step === 1) {
      await page.click('#flip-btn');
      await page.waitForFunction(() => window.perlee.diag().loopActive, null, { timeout: 30000 });
    } else {
      await setHidden(page, true); await page.waitForTimeout(200); await setHidden(page, false);
      await page.click('#resume [data-action="resume"]');
      await page.waitForFunction(() => window.perlee.diag().loopActive, null, { timeout: 30000 });
    }
    await page.waitForTimeout(600);
    worstLive = Math.max(worstLive, await liveFake(page));
    worstDup = Math.max(worstDup, (await diag(page)).duplicateFrames);
  }
  d = await diag(page);
  const maxLive = await page.evaluate(() => window.__cam.maxLive);
  c.check('AC-08 10 cycles: never more than 1 live stream (monitored continuously)', worstLive <= 1 && maxLive <= 1, `max live ${maxLive}`);
  c.check('AC-08 10 cycles: exactly one loop start per (re)start, no duplicate frame processing',
    d.loopActive && worstDup === 0 && d.loopStarts - startsBefore === 10, `loop starts +${d.loopStarts - startsBefore}, duplicates ${worstDup}`);
  c.check('AC-24 every flip/resume/restart reset MediaPipe\'s state', d.trackingResets - resetsBefore >= 10, `+${d.trackingResets - resetsBefore}`);

  // AC-15: the camera track ends on its own
  await page.evaluate(() => { const t = window.__cam.tracks.filter((x) => x.readyState === 'live').at(-1); t.stop(); t.dispatchEvent(new Event('ended')); });
  await page.waitForTimeout(500);
  d = await diag(page);
  const resumeText = await page.$eval('#resume-text', (e) => e.textContent);
  c.check('AC-15 interrupted stream → cleanup + Resume', d.liveTracks === 0 && !d.loopActive && (await page.$eval('#resume', (e) => !e.hidden)), resumeText);

  // AC-24: MediaPipe's setOptions rebuilds the graph (drops tracking state) — checked on the library itself
  const graphs = await page.evaluate(async () => {
    const { FilesetResolver, HandLandmarker } = await import('./vendor/mediapipe/vision_bundle.mjs');
    const fs = await FilesetResolver.forVisionTasks(new URL('./vendor/mediapipe/wasm', location.href).href);
    const buf = new Uint8Array(await (await fetch('./models/hand_landmarker.task')).arrayBuffer());
    const lm = await HandLandmarker.createFromOptions(fs, { baseOptions: { modelAssetBuffer: buf, delegate: 'CPU' }, runningMode: 'VIDEO', numHands: 1 });
    let n = 0;
    const orig = lm.setGraph.bind(lm);
    lm.setGraph = (...a) => { n++; return orig(...a); };
    await lm.setOptions({ numHands: 1 });
    lm.close();
    return n;
  });
  c.check('AC-24 setOptions() rebuilds the MediaPipe graph (used after camera/orientation/size changes)', graphs >= 1, `setGraph calls: ${graphs}`);
  await context.close();

  // ---- Flip while the model is still loading (review finding #1) ----------------
  {
    const srvSlow = await serve({ delay: { 'hand_landmarker.task': 8000 } });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await fakeCamera(ctx, FIX('right_hands.jpg'), ONE_HAND);
    const pg = await ctx.newPage();
    const e = problems(pg);
    await pg.goto(srvSlow.base + '?debug&quality=low');
    await pg.click('#start-btn');
    await pg.waitForFunction(() => !document.querySelector('#loader').hidden, null, { timeout: 20000 });
    await pg.click('#flip-btn');                    // guest flips while "Preparing the try-on…"
    await pg.waitForFunction(() => { const d = window.perlee.diag(); return d.loopActive && d.tracker.ready; }, null, { timeout: 90000 });
    await waitForHand(pg);
    const st = await pg.evaluate(() => ({ live: window.__cam.tracks.filter((t) => t.readyState === 'live').length, mirrored: document.querySelector('#video').classList.contains('mirrored') }));
    c.check('AC-08 flipping during loading still ends in a working try-on (one stream, tracking, front camera)', st.live === 1 && st.mirrored, JSON.stringify(st));
    if (e.length) c.check('flip-during-loading: no page errors', false, e.join(' | '));
    await ctx.close(); await srvSlow.close();
  }

  // ---- AC-26 quality governor (tier not pinned) -----------------------------------
  // Thresholds are unit-tested (frames-lod-light). Here: the warm-up holds in the real
  // loop, and a step-down decision really lowers the tier, stops at the lowest tier and
  // keeps tracking. Headless Chromium can't stand in for a slow phone, so the decision
  // itself is forced in the second half (wiring check).
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await fakeCamera(ctx, FIX('right_hands.jpg'), ONE_HAND);
    const pg = await ctx.newPage();
    const e = problems(pg);
    await pg.goto(srv.base + '?debug');
    await startTracking(pg);
    await waitForHand(pg);
    const t0 = await pg.evaluate(() => ({ tier: window.perlee.overlay.tier, locked: window.perlee.overlay.tierLocked, steps: window.perlee.diag().tierSteps }));
    await pg.waitForTimeout(3000);
    const t1 = await pg.evaluate(() => ({ tier: window.perlee.overlay.tier, steps: window.perlee.diag().tierSteps, m: window.perlee.diag().metrics }));
    c.check('AC-26 unpinned quality: no step-down during the warm-up', !t0.locked && t1.steps === t0.steps && t1.tier === t0.tier, JSON.stringify({ t0, t1 }));
    await pg.evaluate(() => { window.perlee.governor.update = () => true; });   // force "falling behind"
    await pg.waitForFunction(() => window.perlee.overlay.tier === 0, null, { timeout: 20000 });
    await pg.waitForTimeout(1500);
    const t2 = await pg.evaluate(() => ({ tier: window.perlee.overlay.tier, steps: window.perlee.diag().tierSteps, loop: window.perlee.diag().loopActive, hand: window.perlee.overlay.presence.state }));
    c.check('AC-26 a step-down decision lowers the tier one step at a time, stops at the lowest, keeps tracking',
      t2.tier === 0 && t2.steps - t1.steps === t1.tier && t2.loop && t2.hand === 'visible', JSON.stringify(t2));
    if (e.length) c.check('governor: no page errors', false, e.join(' | '));
    await ctx.close();
  }

  // ---- AC-09: leaving while permission is pending ------------------------------
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await fakeCamera(ctx2, FIX('right_hands.jpg'), { ...ONE_HAND, delayMs: 2500 });
  const p2 = await ctx2.newPage();
  const errs2 = problems(p2);
  await p2.goto(srv.base + '?debug&quality=low');
  await p2.click('#start-btn');
  await p2.waitForTimeout(400);
  const waiting = await p2.$eval('#cam-wait', (e) => !e.hidden);
  c.check('AC-16 while permission is pending, Browse is offered', waiting);
  await p2.click('#cam-wait [data-action="browse"]');
  // Wait for the late "permission granted" answer to actually arrive, then check it was stopped.
  await p2.waitForFunction(() => window.__cam.tracks.length === 1, null, { timeout: 30000 });
  await p2.waitForTimeout(300);
  const late = await p2.evaluate(() => ({ live: window.__cam.tracks.filter((t) => t.readyState === 'live').length, issued: window.__cam.tracks.length, screen: document.querySelector('.screen.is-active').id }));
  c.check('AC-09 the late stream is stopped at once; Browse is open', late.issued === 1 && late.live === 0 && late.screen === 'browse', JSON.stringify(late));
  await ctx2.close();

  c.check('AC-50 no off-origin requests', net.offOrigin().length === 0);
  c.check('AC-51 no CSP violations or page errors', errs.length + errs2.length === 0, [...errs, ...errs2].join(' | '));
  const failed = c.report();
  await browser.close(); await srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
