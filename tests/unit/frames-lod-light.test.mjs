// AC-22 (frame gate), AC-23 (metrics), AC-41 (detail), AC-46 (light).
import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameGate, Metrics } from '../../js/frames.js';
import { chooseDetail } from '../../js/lod.js';
import { LightEstimator, LIGHT_LIMITS } from '../../js/light.js';

test('frame IDs and timestamps strictly increase, even with equal clock readings', () => {
  const g = new FrameGate();
  const a = g.begin(100, 1, 'k'); g.end(a);
  const b = g.begin(100, 1, 'k'); g.end(b);
  const c = g.begin(99, 1, 'k'); g.end(c);
  assert.ok(a.id < b.id && b.id < c.id);
  assert.ok(a.t < b.t && b.t < c.t);
});

test('at most one inference in flight: a frame arriving while busy is skipped, not queued', () => {
  const g = new FrameGate();
  const a = g.begin(0, 1, 'k');
  assert.equal(g.begin(33, 1, 'k'), null);
  assert.equal(g.begin(66, 1, 'k'), null);
  assert.equal(g.skipped, 2);
  g.end(a);
  const b = g.begin(99, 1, 'k');
  assert.ok(b && b.id === a.id + 1);  // no backlog was kept
});

test('results from another session or layout are not fresh', () => {
  const f = { session: 3, layout: 'A' };
  assert.equal(FrameGate.fresh(f, 3, 'A'), true);
  assert.equal(FrameGate.fresh(f, 4, 'A'), false);
  assert.equal(FrameGate.fresh(f, 3, 'B'), false);
});

test('metrics are measured separately over a rolling window', () => {
  const m = new Metrics(1000);
  for (let t = 0; t <= 1000; t += 1000 / 30) m.mark('camera', t);      // 30 fps camera
  for (let t = 0; t <= 1000; t += 1000 / 15) { m.mark('tracking', t); m.sample('inference', t, 40); }
  for (let t = 0; t <= 1000; t += 1000 / 15) { m.mark('render', t); m.sample('poseAge', t, 55); }
  const s = m.snapshot(1000);
  assert.ok(Math.abs(s.cameraFps - 30) < 1.5, `camera ${s.cameraFps}`);
  assert.ok(Math.abs(s.trackingHz - 15) < 1, `tracking ${s.trackingHz}`);
  assert.equal(s.inferenceMs, 40);
  assert.equal(s.poseAgeMs, 55);
});

test('detail: thresholds 2 / 5 / 12 px, capped by the quality tier', () => {
  assert.equal(chooseDetail(-1, 1), 0);
  assert.equal(chooseDetail(-1, 3), 1);
  assert.equal(chooseDetail(-1, 8), 2);
  assert.equal(chooseDetail(-1, 20), 3);
  assert.equal(chooseDetail(-1, 20, 1), 1);  // tier cap wins
});

test('detail: hysteresis stops flicker around a threshold', () => {
  let lvl = chooseDetail(-1, 4.9);       // 1
  for (const px of [5.1, 4.95, 5.3, 4.8, 5.5]) lvl = chooseDetail(lvl, px);
  assert.equal(lvl, 1, 'stays put within ±15% of the 5 px threshold');
  lvl = chooseDetail(lvl, 6);            // clearly above
  assert.equal(lvl, 2);
  lvl = chooseDetail(lvl, 4.6);          // within 15% below: stays
  assert.equal(lvl, 2);
  lvl = chooseDetail(lvl, 4);            // clearly below
  assert.equal(lvl, 1);
});

test('light: neutral start, bounded, smoothed; uses the whole crop, not a skin colour', () => {
  const L = new LightEstimator({ ease: 0.5 });
  let r = L.update({ meanRGB: [118, 118, 118], clipped: 0 }, 0);
  assert.ok(Math.abs(r.intensity - 1) < 1e-9);
  for (let t = 100; t < 3000; t += 100) r = L.update({ meanRGB: [10, 10, 10], clipped: 0 }, t); // very dark room
  assert.ok(r.intensity >= LIGHT_LIMITS.intensity[0] - 1e-9 && r.intensity < 0.75);
  for (let t = 3000; t < 6000; t += 100) r = L.update({ meanRGB: [250, 200, 150], clipped: 0 }, t); // warm, bright
  assert.ok(r.tint[0] <= LIGHT_LIMITS.tint[1] + 1e-9 && r.tint[2] >= LIGHT_LIMITS.tint[0] - 1e-9);
  assert.ok(r.intensity <= LIGHT_LIMITS.intensity[1] + 1e-9);
});

test('light: low-confidence readings are ignored briefly, then it eases back to neutral', () => {
  const L = new LightEstimator({ ease: 0.5, staleMs: 1000 });
  for (let t = 0; t < 2000; t += 100) L.update({ meanRGB: [20, 20, 20], clipped: 0 }, t);
  const dim = L.intensity;
  let r = L.update({ meanRGB: [0, 0, 0], clipped: 0.9 }, 2100);  // saturated/black: not confident
  assert.equal(r.intensity, dim);
  for (let t = 2200; t < 6000; t += 100) r = L.update(null, t);
  assert.ok(Math.abs(r.intensity - 1) < 0.01 && r.tint.every((c) => Math.abs(c - 1) < 0.01));
  assert.equal(r.confident, false);
});

import { QualityGovernor } from '../../js/frames.js';

test('quality: no step-down during warm-up, even after a slow first frame', () => {
  const g = new QualityGovernor();
  g.start(0);
  for (let t = 0; t < 3900; t += 100) assert.equal(g.update(t, 30, 2), false);
});

test('quality: a camera slowed by low light is not a slow phone', () => {
  const g = new QualityGovernor();
  g.start(0);
  for (let t = 0; t < 20000; t += 100) assert.equal(g.update(t, 15, 15), false); // 15 fps camera, keeping up
});

test('quality: steps down after 3 s of falling behind the camera, then waits again', () => {
  const g = new QualityGovernor();
  g.start(0);
  const downs = [];
  for (let t = 0; t <= 20000; t += 100) if (g.update(t, 30, 18)) downs.push(t);
  assert.equal(downs[0], 7000);              // 4 s warm-up + 3 s behind
  assert.ok(downs[1] - downs[0] >= 7000);    // fresh warm-up after each step
});

test('quality: brief dips do not count', () => {
  const g = new QualityGovernor();
  g.start(0);
  for (let t = 4000; t < 20000; t += 100) {
    const behind = (t % 4000) < 2000;        // 2 s behind, 2 s fine, repeatedly
    assert.equal(g.update(t, 30, behind ? 18 : 30), false);
  }
});
