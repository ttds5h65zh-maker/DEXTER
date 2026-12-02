// AC-30…AC-37, AC-52, AC-82: customisation, shortlist, reset, fit, booking, storage, reduced motion.
// Real inference on a fixture (headless Chromium; emulation, not a phone).
const { serve, launch, fakeCamera, netRecorder, problems, FIX, OUT, checker, ONE_HAND, startTracking, waitForHand, expand, diag } = require('./lib.cjs');

const state = async (page) => (await diag(page)).state;
const toastText = (page) => page.$eval('#toast', (e) => e.textContent);
const tap = (page, sel) => page.click(sel);

(async () => {
  const srv = await serve();
  const browser = await launch();
  const c = checker('Features');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await fakeCamera(context, FIX('right_hands.jpg'), ONE_HAND);
  const net = netRecorder(context, srv.base);
  const page = await context.newPage();
  const errs = problems(page);
  await page.goto(srv.base + '?debug&quality=low');
  await startTracking(page);
  await waitForHand(page);

  // AC-35 compact → expanded → compact
  c.check('AC-35 compact at start: fingers and designs hidden', !(await page.isVisible('[data-group="fingers"]')) && !(await page.isVisible('[data-group="styles"]')));
  await tap(page, '#customise-btn');
  c.check('AC-35 Customise expands to piece, designs, fingers, fit, reset',
    (await page.isVisible('[data-group="piece"]')) && (await page.isVisible('[data-group="styles"]')) && (await page.isVisible('[data-group="fingers"]'))
    && (await page.isVisible('#fit-range')) && (await page.isVisible('#reset-look')));
  await tap(page, '#customise-btn');
  c.check('AC-35 …and collapses again', !(await page.isVisible('[data-group="fingers"]')));
  await expand(page);

  // AC-30 designs: order, badges, 4th refused with "Choose up to 3.", last one kept
  await tap(page, '#tryon [data-group="styles"] [data-value="beads"]');
  await tap(page, '#tryon [data-group="styles"] [data-value="lumiere"]');
  await tap(page, '#tryon [data-group="styles"] [data-value="twin"]');
  const msg4 = await toastText(page);
  let s = await state(page);
  const badges = await page.$$eval('#tryon [data-group="styles"] button', (b) => Object.fromEntries(b.map((x) => [x.dataset.value, x.dataset.order])));
  c.check('AC-30 selection order = stack order; badges 1-2-3', s.styles.join() === 'signature,beads,lumiere' && badges.signature === '1' && badges.beads === '2' && badges.lumiere === '3', JSON.stringify(badges));
  c.check('AC-30 a 4th design keeps the selection and says "Choose up to 3."', msg4 === 'Choose up to 3.' && s.styles.length === 3, msg4);
  await page.waitForTimeout(1500); // pieces rebuilt and slid on
  const order = await page.evaluate(() => {
    const o = window.perlee.overlay; const f = o.fingers.ring; const P = o.lastPoints;
    const mcp = P[13];
    return f.pieces.map((p) => ({ style: p.style, dist: p.group.position.distanceTo(mcp) }));
  });
  c.check('AC-30 badge 1 is nearest the finger base', order[0].style === 'signature' && order[0].dist < order[1].dist && order[1].dist < order[2].dist,
    order.map((o) => `${o.style}:${o.dist.toFixed(1)}`).join(' '));

  // AC-31 same ordered stack on every selected finger and the bracelet
  await tap(page, '#tryon [data-group="fingers"] [data-value="middle"]');
  await tap(page, '#tryon [data-group="piece"] [data-value="both"]');
  await page.waitForTimeout(1500);
  const stacks = await page.evaluate(() => {
    const o = window.perlee.overlay;
    const styles = (list) => list.map((p) => p.style).join();
    return { ring: styles(o.fingers.ring.pieces), middle: styles(o.fingers.middle.pieces), bangle: styles(o.bangles),
      middleVisible: o.fingers.middle.pieces.every((p) => p.group.visible), bangleVisible: o.bangles.every((p) => p.group.visible) };
  });
  c.check('AC-31 same ordered stack on every selected finger and the bracelet',
    stacks.ring === 'signature,beads,lumiere' && stacks.middle === stacks.ring && stacks.bangle === stacks.ring && stacks.middleVisible && stacks.bangleVisible, JSON.stringify(stacks));

  // AC-32 Mix restarts for every stack (yellow, rose, white)
  await tap(page, '#tryon [data-group="metal"] [data-value="mix"]');
  await page.waitForTimeout(1200);
  const mix = await page.evaluate(() => {
    const o = window.perlee.overlay;
    const col = (p) => p.group.children[0].material.color.getHexString();
    return { ring: o.fingers.ring.pieces.map(col), middle: o.fingers.middle.pieces.map(col), bangle: o.bangles.map(col) };
  });
  c.check('AC-32 Mix: three different golds in stack order, restarting per finger and bracelet',
    new Set(mix.ring).size === 3 && mix.middle.join() === mix.ring.join() && mix.bangle.join() === mix.ring.join(), JSON.stringify(mix));

  // AC-33 shortlist: configuration only, no duplicates, restore every setting
  await tap(page, '#tryon .heart-btn');
  const look1 = await state(page);
  await tap(page, '#tryon .heart-btn');      // same look again → removed (toggle), never duplicated
  let d = await diag(page);
  c.check('AC-33 saving the same look twice never duplicates it', d.shortlist === 0);
  await tap(page, '#tryon .heart-btn');
  await tap(page, '#tryon [data-group="metal"] [data-value="rose"]');
  await tap(page, '#tryon [data-group="fingers"] [data-value="middle"]');
  await tap(page, '#tryon [data-group="piece"] [data-value="ring"]');
  await tap(page, '#tryon .heart-btn');
  d = await diag(page);
  c.check('AC-33 two different looks saved', d.shortlist === 2);
  await tap(page, '#tryon [data-action="open-shortlist"]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: OUT('features-shortlist.png') });
  await tap(page, '#look-list li:first-child .look-restore');
  s = await state(page);
  c.check('AC-33 tapping a saved look restores every setting',
    s.piece === look1.piece && s.metal === look1.metal && s.styles.join() === look1.styles.join() && s.fingers.join() === look1.fingers.join(),
    `${JSON.stringify({ piece: s.piece, metal: s.metal, styles: s.styles, fingers: s.fingers })}`);

  // AC-37 booking sheet (demo only)
  await tap(page, '#tryon [data-action="open-shortlist"]');
  await tap(page, '#shortlist-sheet [data-action="book-visit"]');
  const before = net.log.length;
  const bookText = await page.$eval('#booking-text', (e) => e.textContent);
  await tap(page, '#advisor-btn');
  const thanks = await page.$eval('#booking-text', (e) => e.textContent);
  await page.waitForTimeout(800);
  c.check('AC-37 booking text', bookText === 'In the live experience, your shortlist goes to a boutique advisor who prepares these pieces for your visit.');
  c.check('AC-37 "Speak to an advisor" says nothing was sent, and sends nothing', /nothing has been sent/.test(thanks) && net.log.length === before, thanks);
  await tap(page, '#booking-sheet [data-action="close-sheet"]');

  // AC-36 Adjust fit: bounded, resets
  await page.$eval('#fit-range', (e) => { e.value = '10'; e.dispatchEvent(new Event('input')); });
  const k1 = await page.evaluate(() => window.perlee.overlay.fitAdjust);
  await page.evaluate(() => window.perlee.overlay.setFitAdjust(5));
  const k2 = await page.evaluate(() => window.perlee.overlay.fitAdjust);
  await tap(page, '[data-action="reset-fit"]');
  const k3 = await page.evaluate(() => window.perlee.overlay.fitAdjust);
  c.check('AC-36 Fit is bounded to ±10% and resets', Math.abs(k1 - 1.1) < 1e-9 && Math.abs(k2 - 1.1) < 1e-9 && k3 === 1 && (await page.$eval('#fit-range', (e) => e.value)) === '0', `${k1} ${k2} ${k3}`);

  // AC-36 a different hand (mirrored picture → other handedness) re-measures the automatic
  // fit but keeps the guest's manual Fit setting, and the slider stays in sync.
  await page.$eval('#fit-range', (e) => { e.value = '8'; e.dispatchEvent(new Event('input')); });
  const hand0 = await page.evaluate(() => ({ h: window.perlee.overlay.handedness, r: window.perlee.overlay.fitResets }));
  await page.evaluate(() => { window.__cam.flip = true; });
  await page.waitForFunction((h) => window.perlee.overlay.handedness && window.perlee.overlay.handedness !== h, hand0.h, { timeout: 30000 });
  const hand1 = await page.evaluate(() => ({ h: window.perlee.overlay.handedness, r: window.perlee.overlay.fitResets, k: window.perlee.overlay.fitAdjust }));
  const slider1 = await page.$eval('#fit-range', (e) => e.value);
  c.check('AC-36 other hand: automatic fit re-measured, manual Fit (+8%) and slider kept',
    hand1.r > hand0.r && Math.abs(hand1.k - 1.08) < 1e-9 && slider1 === '8', `${hand0.h}→${hand1.h}, resets ${hand0.r}→${hand1.r}, fit ${hand1.k}, slider ${slider1}`);
  await page.evaluate(() => { window.__cam.flip = false; });
  await page.waitForFunction((h) => window.perlee.overlay.handedness === h, hand0.h, { timeout: 30000 });

  // AC-34 Reset look: defaults, fit and shortlist cleared, model not reloaded
  const modelLoads = () => net.log.filter((e) => e.outcome === 'attempted' && e.url.includes('hand_landmarker.task')).length;
  const loadsBefore = modelLoads();
  await page.$eval('#fit-range', (e) => { e.value = '-6'; e.dispatchEvent(new Event('input')); });
  const resetsBeforeLook = await page.evaluate(() => window.perlee.overlay.fitResets);
  await tap(page, '#reset-look');
  await page.waitForTimeout(800);
  d = await diag(page);
  c.check('AC-34 Reset look → defaults, empty shortlist, compact panel',
    d.state.piece === 'ring' && d.state.styles.join() === 'signature' && d.state.fingers.join() === 'ring' && d.state.metal === 'yellow'
    && d.shortlist === 0 && (await page.$eval('#controls-more', (e) => e.hidden)), JSON.stringify(d.state));
  const afterLook = await page.evaluate(() => ({ k: window.perlee.overlay.fitAdjust, r: window.perlee.overlay.fitResets }));
  c.check('AC-34 …automatic and manual fit cleared, slider at 0, model not reloaded',
    afterLook.k === 1 && afterLook.r > resetsBeforeLook && (await page.$eval('#fit-range', (e) => e.value)) === '0'
    && modelLoads() === loadsBefore && d.tracker.ready && d.loopActive, JSON.stringify(afterLook));

  // AC-52 nothing persisted
  const storage = await page.evaluate(async () => ({
    local: localStorage.length, session: sessionStorage.length, cookie: document.cookie,
    idb: indexedDB.databases ? (await indexedDB.databases()).length : 0,
    sw: navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : 0,
  }));
  const cookies = await context.cookies();
  c.check('AC-52 no cookies, localStorage, sessionStorage, IndexedDB or service worker',
    storage.local === 0 && storage.session === 0 && storage.cookie === '' && storage.idb === 0 && storage.sw === 0 && cookies.length === 0, JSON.stringify(storage));
  await context.close();

  // AC-82 reduced motion: no slide-on
  const ctxR = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await fakeCamera(ctxR, FIX('right_hands.jpg'), ONE_HAND);
  const pr = await ctxR.newPage();
  const errsR = problems(pr);
  await pr.goto(srv.base + '?debug&quality=low');
  await startTracking(pr);
  await waitForHand(pr);
  await expand(pr);
  await pr.click('#tryon [data-group="fingers"] [data-value="middle"]');
  const motion = await pr.evaluate(() => ({ slide: window.perlee.TUNING.SLIDE_DISTANCE, bangle: window.perlee.TUNING.BANGLE_SLIDE, sweep: window.perlee.TUNING.SWEEP_ANGLE }));
  c.check('AC-82 reduced motion: pieces fade in without sliding or a highlight sweep', motion.slide === 0 && motion.bangle === 0 && motion.sweep === 0, JSON.stringify(motion));
  const pb = await ctxR.newPage();
  const errsB = problems(pb);
  await pb.goto(srv.base + '?debug&quality=low');
  await pb.click('#browse-btn');
  await pb.waitForFunction(() => window.perlee.browser && window.perlee.browser.scene, null, { timeout: 30000 });
  await pb.waitForTimeout(3000);
  const turn = await pb.evaluate(() => ({ spin: window.perlee.browser.spin, env: window.perlee.browser.scene.environmentRotation.y }));
  c.check('AC-82 reduced motion: Browse does not spin by itself or sweep the highlights', turn.spin === 0 && turn.env === 0, JSON.stringify(turn));
  errsR.push(...errsB);
  await ctxR.close();

  c.check('AC-50 no off-origin requests', net.offOrigin().length === 0);
  c.check('AC-51 no CSP violations or page errors', errs.length + errsR.length === 0, [...errs, ...errsR].join(' | '));
  const failed = c.report();
  await browser.close(); await srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
