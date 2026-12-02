// AC-40 spherical beads on oval bangles, AC-42 camera-image colour fidelity (both cameras), AC-43 no glow
// through occluders. Real inference on a fixture; headless Chromium with software WebGL.
const { PNG } = (() => { try { return require('pngjs'); } catch { return {}; } })();
const { serve, launch, fakeCamera, problems, FIX, OUT, checker, ONE_HAND, startTracking, waitForHand } = require('./lib.cjs');

/** Mean absolute per-channel difference (0–255) of two screenshots inside a CSS-px rectangle. */
async function regionDiff(page, a, b, [x, y, w, h]) {
  return page.evaluate(async ({ a, b, x, y, w, h }) => {
    const load = (src) => new Promise((r) => { const im = new Image(); im.onload = () => r(im); im.src = src; });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const read = (im) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(im, x, y, w, h, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
    const da = read(ia), db = read(ib);
    let sum = 0, n = 0, max = 0;
    for (let i = 0; i < da.length; i += 4) for (let k = 0; k < 3; k++) { const d = Math.abs(da[i + k] - db[i + k]); sum += d; n++; if (d > max) max = d; }
    return { mean: sum / n, max };
  }, { a: 'data:image/png;base64,' + a.toString('base64'), b: 'data:image/png;base64,' + b.toString('base64'), x, y, w, h });
}

(async () => {
  void PNG;
  const srv = await serve();
  const browser = await launch();
  const c = checker('Rendering');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await fakeCamera(context, FIX('right_hands.jpg'), ONE_HAND);
  const page = await context.newPage();
  const errs = problems(page);
  await page.goto(srv.base + '?debug&quality=high');
  await startTracking(page);
  await waitForHand(page);
  await page.evaluate(() => { document.querySelector('#fps').style.display = 'none'; document.querySelector('#debug-canvas')?.remove(); });

  // ---- AC-40 spherical beads on the oval bangle -------------------------------------
  await page.click('#customise-btn');
  await page.click('#tryon [data-group="piece"] [data-value="both"]');
  await page.waitForTimeout(1500);
  const bangle = await page.evaluate(() => {
    const o = window.perlee.overlay;
    const out = { groupUniform: true, beadsUniform: true, maxAniso: 0, oval: null };
    for (const p of o.bangles) {
      const s = p.group.scale;
      if (Math.abs(s.x - s.y) > 1e-9 || Math.abs(s.y - s.z) > 1e-9) out.groupUniform = false;
      p.group.traverse((m) => {
        if (!m.isInstancedMesh) return;
        const M = new m.matrix.constructor(), pos = m.position.clone(), q = m.quaternion.clone(), sc = m.scale.clone();
        for (let i = 0; i < m.count; i++) {
          m.getMatrixAt(i, M); M.decompose(pos, q, sc);
          const an = Math.max(sc.x, sc.y, sc.z) / Math.min(sc.x, sc.y, sc.z) - 1;
          out.maxAniso = Math.max(out.maxAniso, an);
          if (an > 1e-6) out.beadsUniform = false;
        }
      });
      const band = p.group.children.find((m) => m.isMesh && !m.isInstancedMesh);
      band.geometry.computeBoundingBox();
      const bb = band.geometry.boundingBox;
      out.oval = +((bb.max.z - bb.min.z) / (bb.max.x - bb.min.x)).toFixed(3);
    }
    return out;
  });
  c.check('AC-40 bangle group scaled uniformly (no squashed beads)', bangle.groupUniform);
  c.check('AC-40 every bead/stone instance has uniform scale', bangle.beadsUniform, `max anisotropy ${bangle.maxAniso.toExponential(1)}`);
  c.check('AC-40 the oval is built into the band (depth ÷ width ≈ 0.84)', Math.abs(bangle.oval - 0.84) < 0.01, `${bangle.oval}`);
  await page.click('#tryon [data-group="piece"] [data-value="ring"]');
  await page.click('#customise-btn');
  await page.waitForTimeout(800);

  // ---- AC-42 the synced camera image matches the native <video> -----------------
  await page.evaluate(() => window.perlee.allowSync());   // headless is "slow"; see app.js
  await page.waitForFunction(() => window.perlee.overlay.sync, null, { timeout: 10000 }).catch(() => {});
  const synced = await page.evaluate(() => window.perlee.overlay.sync);
  const shotSynced = await page.screenshot();
  await page.evaluate(() => { window.perlee.TUNING.SYNC_VIDEO = false; });
  await page.waitForFunction(() => !window.perlee.overlay.sync, null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  const shotNative = await page.screenshot();
  await page.evaluate(() => { window.perlee.TUNING.SYNC_VIDEO = true; });
  // Regions without jewellery: background (top-left) and the back of the hand.
  const bg = await regionDiff(page, shotSynced, shotNative, [16, 220, 100, 80]);
  const skin = await regionDiff(page, shotSynced, shotNative, [130, 520, 110, 90]);
  c.check('AC-42 synced mode was active for the comparison', synced);
  c.check('AC-42 camera image colours match the native video (mean ≤ 3/255)', bg.mean <= 3 && skin.mean <= 3,
    `background mean ${bg.mean.toFixed(2)} (max ${bg.max}), skin mean ${skin.mean.toFixed(2)} (max ${skin.max})`);
  require('fs').writeFileSync(OUT('render-synced.png'), shotSynced);
  require('fs').writeFileSync(OUT('render-native.png'), shotNative);

  // ---- AC-42 again with the front camera (mirrored layers) ------------------------
  {
    const flipTo = async (mirrored) => {
      await page.click('#flip-btn');
      await page.waitForFunction((m) => window.perlee.diag().loopActive && document.querySelector('#video').classList.contains('mirrored') === m, mirrored, { timeout: 30000 });
      await waitForHand(page);
      await page.waitForTimeout(1500);
    };
    await flipTo(true);
    await page.evaluate(() => window.perlee.allowSync());   // headless is "slow"; see app.js
    await page.waitForFunction(() => window.perlee.overlay.sync, null, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1000);
    const sync1 = await page.evaluate(() => window.perlee.overlay.sync);
    const a = await page.screenshot();
    await page.evaluate(() => { window.perlee.TUNING.SYNC_VIDEO = false; });
    await page.waitForFunction(() => !window.perlee.overlay.sync, null, { timeout: 10000 });
    await page.waitForTimeout(1500);
    const b = await page.screenshot();
    await page.evaluate(() => { window.perlee.TUNING.SYNC_VIDEO = true; });
    // The same physical areas as above, mirrored across the screen.
    const bgF = await regionDiff(page, a, b, [390 - 16 - 100, 220, 100, 80]);
    const skinF = await regionDiff(page, a, b, [390 - 130 - 110, 520, 110, 90]);
    c.check('AC-42 front camera (mirrored): camera image colours match the native video (mean ≤ 3/255)', sync1 && bgF.mean <= 3 && skinF.mean <= 3,
      `synced ${sync1}; background mean ${bgF.mean.toFixed(2)} (max ${bgF.max}), skin mean ${skinF.mean.toFixed(2)} (max ${skinF.max})`);
    require('fs').writeFileSync(OUT('render-front-synced.png'), a);
    await flipTo(false);
  }

  // ---- AC-43 glow: present on a visible ring, absent when the ring is hidden ------
  const ringBox = await page.evaluate(() => {
    const o = window.perlee.overlay; const p = o.fingers.ring.pieces[0].group.position; const r = o.fingers.ring.pieces[0].group.scale.x;
    const { W, H } = o.map; const x = p.x + W / 2, y = H / 2 - p.y;
    return [Math.round(x - 3 * r), Math.round(y - 3 * r), Math.round(6 * r), Math.round(6 * r)];
  });
  // The scene is frozen (no pose updates) while comparing, so two renders differ only by glow.
  const setGlow = (g, t) => page.evaluate(([g, t]) => { window.perlee.TUNING.GLOW = g; window.perlee.TUNING.GLOW_THRESHOLD = t; }, [g, t]);
  const freeze = (on) => page.evaluate((on) => {
    const o = window.perlee.overlay;
    if (on) { o.__update = o.update; o.update = () => {}; } else if (o.__update) { o.update = o.__update; delete o.__update; }
  }, on);
  const settle = () => page.waitForTimeout(700);
  const glowPair = async () => {
    await freeze(true);
    await setGlow(1.0, 1); await settle(); const on = await page.screenshot();
    await setGlow(0, 1); await settle(); const off = await page.screenshot();
    await freeze(false);
    return [on, off];
  };
  const [glowOn, glowOff] = await glowPair();
  const visibleGlow = await regionDiff(page, glowOn, glowOff, ringBox);
  c.check('AC-43 control: a visible ring does glow (strong test setting)', visibleGlow.mean > 0.5, `mean ${visibleGlow.mean.toFixed(2)}`);
  // Hide the ring completely behind its finger occluder (3× its inside radius), let one
  // update apply it, then compare glow on/off three times.
  await page.evaluate(() => { window.perlee.TUNING.FINGER_FILL = 3; });
  await page.waitForTimeout(1500);
  const runs = [];
  let hiddenOn;
  for (let i = 0; i < 3; i++) {
    const [on, off] = await glowPair();
    hiddenOn = on;
    runs.push(await regionDiff(page, on, off, ringBox));
  }
  c.check('AC-43 a ring hidden behind the finger produces no glow (3 runs)', runs.every((r) => r.mean < 0.01 && r.max <= 1),
    runs.map((r) => `mean ${r.mean.toFixed(3)} max ${r.max}`).join(' | '));
  require('fs').writeFileSync(OUT('render-glow-visible.png'), glowOn);
  require('fs').writeFileSync(OUT('render-glow-hidden.png'), hiddenOn);

  c.check('AC-51 no CSP violations or page errors', errs.length === 0, errs.join(' | '));
  const failed = c.report();
  await browser.close(); await srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
