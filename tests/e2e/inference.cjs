// AC-04, AC-05, AC-21, AC-80, AC-81: real MediaPipe inference on fixture images.
// Each scenario checks that the ring stack lands on its own finger, between the knuckle
// (MCP) and the first joint (PIP), in the same coordinates the picture is shown in.
// Headless Chromium with software WebGL: this is emulation, not phone verification.
const { serve, launch, fakeCamera, netRecorder, problems, FIX, OUT, checker, ONE_HAND, startTracking, waitForHand, expand } = require('./lib.cjs');

// In-page: where does each finger's stack sit relative to that finger's MCP→PIP segment?
function placement(names) {
  const o = window.perlee.overlay; const P = o.lastPoints;
  const F = { index: [5, 6], middle: [9, 10], ring: [13, 14], little: [17, 18] };
  const res = {};
  for (const name of names) {
    const pieces = o.fingers[name].pieces;
    const cx = pieces.reduce((a, p) => a + p.group.position.x, 0) / pieces.length;
    const cy = pieces.reduce((a, p) => a + p.group.position.y, 0) / pieces.length;
    const seg = (k) => {
      const [a, b] = F[k]; const A = P[a], B = P[b];
      const dx = B.x - A.x, dy = B.y - A.y, L2 = dx * dx + dy * dy;
      const t = ((cx - A.x) * dx + (cy - A.y) * dy) / L2;
      const perp = Math.hypot(cx - (A.x + dx * t), cy - (A.y + dy * t));
      return { t, perp, cost: perp + Math.max(0, -t, t - 1) * Math.sqrt(L2) };
    };
    const own = seg(name);
    const nearest = Object.keys(F).sort((a, b) => seg(a).cost - seg(b).cost)[0];
    res[name] = { t: +own.t.toFixed(2), perpRel: +(own.perp / pieces[0].group.scale.x).toFixed(2), nearest, visible: pieces.every((p) => p.group.visible) };
  }
  return res;
}
const onFinger = (r, name) => r.nearest === name && r.t > 0.2 && r.t < 0.65 && r.perpRel < 0.6 && r.visible;

// In-page, independent of mapping.js: where the browser itself draws each raw MediaPipe
// landmark, computed from the <video> element's CSS (object-fit, object-position,
// mirroring transform, element box), compared with where the overlay put it.
function cssCover() {
  const o = window.perlee.overlay;
  const v = document.querySelector('#video'); const cs = getComputedStyle(v);
  const vr = v.getBoundingClientRect(); const cr = o.canvas.getBoundingClientRect();
  const vw = v.videoWidth, vh = v.videoHeight;
  if (cs.objectFit !== 'cover') return { fit: cs.objectFit, err: Infinity };
  const s = Math.max(vr.width / vw, vr.height / vh);
  const dw = vw * s, dh = vh * s;
  const [px, py] = cs.objectPosition.split(' ').map((p) => parseFloat(p) / 100);
  const ox = (vr.width - dw) * px, oy = (vr.height - dh) * py;
  const m = new DOMMatrixReadOnly(cs.transform === 'none' ? undefined : cs.transform);
  const mirrored = m.a < 0;
  let err = 0;
  o.lastRaw.forEach((lm, i) => {
    let x = ox + lm.x * dw; const y = oy + lm.y * dh;
    if (mirrored) x = vr.width - x;
    const P = o.lastPoints[i];
    err = Math.max(err, Math.hypot(vr.left + x - (cr.left + P.x + o.map.W / 2), vr.top + y - (cr.top + o.map.H / 2 - P.y)));
  });
  return { fit: cs.objectFit, mirrored, src: `${vw}x${vh}`, box: `${vr.width}x${vr.height}`, err: +err.toFixed(2) };
}

async function scenario(browser, base, c, label, { cam = {}, viewport = { width: 390, height: 844 }, flip = false, fingers = ['ring'], styles = null, piece = null, shot }) {
  const context = await browser.newContext({ viewport });
  await fakeCamera(context, FIX('right_hands.jpg'), { ...ONE_HAND, ...cam });
  const net = netRecorder(context, base);
  const page = await context.newPage();
  const errs = problems(page);
  await page.goto(base + '?debug&quality=low');
  await startTracking(page);
  if (flip) {
    await page.click('#flip-btn');
    await page.waitForFunction(() => window.perlee.diag().loopActive, null, { timeout: 30000 });
  }
  let found = true;
  try { await waitForHand(page, { timeout: 45000 }); } catch { found = false; }
  if (found && (fingers.length > 1 || styles || piece)) {
    await expand(page);
    for (const f of fingers) if (f !== 'ring') await page.click(`#tryon [data-group="fingers"] [data-value="${f}"]`);
    for (const s of styles || []) await page.click(`#tryon [data-group="styles"] [data-value="${s}"]`);
    if (piece) await page.click(`#tryon [data-group="piece"] [data-value="${piece}"]`);
    await page.click('#customise-btn');
    await page.waitForTimeout(2500);
  }
  c.check(`${label}: hand found by MediaPipe`, found);
  let r = {};
  if (found) {
    await page.waitForTimeout(1500);
    r = await page.evaluate(placement, fingers);
    for (const f of fingers) c.check(`${label}: ${f} stack on the ${f} finger, between knuckle and first joint`, onFinger(r[f], f), JSON.stringify(r[f]));
    const cover = await page.evaluate(cssCover);
    c.check(`${label}: AC-20 landmarks land where the browser draws them (CSS cover model, ≤ 3 px)`, cover.err <= 3, JSON.stringify(cover));
    if (shot) await page.screenshot({ path: OUT(shot) });
  }
  const extra = await page.evaluate(() => {
    const o = window.perlee.overlay; const p = o.fingers.ring.pieces[0].group.position;
    return {
      light: { intensity: o.lightIntensity, tint: o.light.tint, confident: o.light.confident },
      handedness: o.handedness,
      mirror: document.querySelector('#video').classList.contains('mirrored'),
      bangles: o.bangles.map((b) => b.group.visible),
      ringScreen: { x: p.x + o.map.W / 2, y: o.map.H / 2 - p.y, W: o.map.W },
    };
  });
  extra.shot = found ? await page.screenshot() : null;
  if (net.offOrigin().length) c.check(`${label}: no off-origin requests`, false, JSON.stringify(net.offOrigin()));
  if (errs.length) c.check(`${label}: no page errors`, false, errs.join(' | '));
  await context.close();
  return { found, r, ...extra };
}

(async () => {
  const srv = await serve();
  const browser = await launch();
  const c = checker('Real inference (fixtures)');

  const right = await scenario(browser, srv.base, c, 'AC-04 right hand, rear camera, portrait', { shot: 'inference-right-rear.png' });
  const left = await scenario(browser, srv.base, c, 'AC-80 left hand (mirrored photo), rear camera', { cam: { flipX: true }, shot: 'inference-left-rear.png' });
  c.check('AC-21 MediaPipe reports different handedness for the two hands', right.handedness && left.handedness && right.handedness !== left.handedness, `${right.handedness} / ${left.handedness}`);
  const front = await scenario(browser, srv.base, c, 'AC-05 right hand, front camera (mirrored)', { flip: true, shot: 'inference-right-front.png' });
  c.check('AC-05 front camera: the video element is flagged mirrored', front.mirror);
  // The displayed picture is really mirrored (pixels), and the ring mirrors with it, so it
  // stays on the same physical finger in what the guest sees (mirroring applied once per layer).
  const mirrorDiff = await (async () => {
    const ctx = await browser.newContext(); const pg = await ctx.newPage();
    const r = await pg.evaluate(async ({ a, b }) => {
      const load = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = src; });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const read = (im, flip) => { const c = document.createElement('canvas'); c.width = 390; c.height = 310; const g = c.getContext('2d');
        if (flip) { g.translate(390, 0); g.scale(-1, 1); } g.drawImage(im, 0, 250, 390, 310, 0, 0, 390, 310); return g.getImageData(0, 0, 390, 310).data; };
      const da = read(ia, true), db = read(ib, false), dc = read(ia, false);
      let mir = 0, same = 0, n = 0;
      for (let i = 0; i < da.length; i += 4) { mir += Math.abs(da[i] - db[i]); same += Math.abs(dc[i] - db[i]); n++; }
      return { mirrored: mir / n, same: same / n };
    }, { a: 'data:image/png;base64,' + right.shot.toString('base64'), b: 'data:image/png;base64,' + front.shot.toString('base64') });
    await ctx.close(); return r;
  })();
  c.check('AC-05 front camera: the displayed picture is the mirror image of the rear one', mirrorDiff.mirrored < 3 && mirrorDiff.same > 20,
    `mirrored diff ${mirrorDiff.mirrored.toFixed(1)}, unmirrored diff ${mirrorDiff.same.toFixed(1)}`);
  const dx = Math.abs(front.ringScreen.x - (right.ringScreen.W - right.ringScreen.x));
  const dy = Math.abs(front.ringScreen.y - right.ringScreen.y);
  c.check('AC-21 the ring mirrors with the picture (same physical finger on screen)', dx < 6 && dy < 6,
    `rear x ${right.ringScreen.x.toFixed(1)} → expected ${(right.ringScreen.W - right.ringScreen.x).toFixed(1)}, front x ${front.ringScreen.x.toFixed(1)}; dy ${dy.toFixed(1)}`);
  await scenario(browser, srv.base, c, 'AC-21 left hand, front camera (mirrored)', { cam: { flipX: true }, flip: true });
  await scenario(browser, srv.base, c, 'AC-80 landscape stage', { viewport: { width: 844, height: 390 }, cam: { crop: [360, 0, 360, 382], size: [1280, 720] }, shot: 'inference-landscape.png' });
  await scenario(browser, srv.base, c, 'AC-80 low light (45% brightness)', { cam: { brightness: 0.45 }, shot: 'inference-low-light.png' });
  await scenario(browser, srv.base, c, 'AC-80 coloured background (deep red)', { cam: { recolor: '#7d2f3a' }, shot: 'inference-red-background.png' });
  await scenario(browser, srv.base, c, 'AC-80 coloured background (sage)', { cam: { recolor: '#9fae8f' } });
  const max = await scenario(browser, srv.base, c, 'AC-80 max stack (3 designs × 4 fingers + bracelet)', {
    fingers: ['index', 'middle', 'ring', 'little'], styles: ['beads', 'lumiere'], piece: 'both', shot: 'inference-max-stack.png',
  });
  c.check('AC-80 max stack: bracelet stack shown too', max.bangles?.length === 3 && max.bangles.every(Boolean), JSON.stringify(max.bangles));

  // AC-46 light matching reads the surroundings, not the hand: the same scene with a
  // much darker hand (55%) gives the same light estimate.
  {
    const lightOf = async (skin) => (await scenario(browser, srv.base, c, `AC-46 skin tone ${skin === 1 ? 'as photographed' : 'darkened to 55%'}`, { cam: { skin } })).light;
    const a = await lightOf(1), b = await lightOf(0.55);
    const dI = Math.abs(a.intensity - b.intensity), dT = Math.max(...a.tint.map((t, i) => Math.abs(t - b.tint[i])));
    c.check('AC-46 light estimate independent of skin tone (|Δ intensity| < 0.03, |Δ tint| < 0.02)', dI < 0.03 && dT < 0.02,
      `intensity ${a.intensity.toFixed(3)} vs ${b.intensity.toFixed(3)}, tint Δ ${dT.toFixed(3)}, confident ${a.confident}/${b.confident}`);
  }

  // AC-81 synthetic motion: the still photo translates and rotates; the ring must follow.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await fakeCamera(context, FIX('right_hands.jpg'), ONE_HAND);
    const page = await context.newPage();
    const errs = problems(page);
    await page.goto(srv.base + '?debug&quality=low');
    await startTracking(page);
    await waitForHand(page);
    await page.evaluate(() => { window.__cam.motion = (t) => ({ dx: 90 * Math.sin(t * 0.9), dy: 60 * Math.sin(t * 0.6), rot: 0.14 * Math.sin(t * 0.7) }); });
    let samples = 0, visible = 0, onIt = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < 25000) {
      await page.waitForTimeout(700);
      const s = await page.evaluate((fn) => {
        const o = window.perlee.overlay;
        if (o.presence.state !== 'visible') return { visible: false };
        // eslint-disable-next-line no-new-func
        return { visible: true, r: new Function(`return (${fn})`)()(['ring']).ring };
      }, placement.toString());
      samples++;
      if (s.visible) { visible++; if (onFinger(s.r, 'ring')) onIt++; }
    }
    c.check('AC-81 synthetic motion: hand tracked in ≥ 80% of samples', visible / samples >= 0.8, `${visible}/${samples}`);
    c.check('AC-81 synthetic motion: the ring stays on the ring finger while tracked (≥ 90%)', onIt / Math.max(visible, 1) >= 0.9, `${onIt}/${visible}`);
    if (errs.length) c.check('AC-81 no page errors', false, errs.join(' | '));
    await context.close();
  }

  const failed = c.report();
  await browser.close(); await srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
