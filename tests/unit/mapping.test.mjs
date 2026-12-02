// AC-05, AC-20, AC-21, AC-25: cover mapping, mirroring, world axes, orientation basis.
import test from 'node:test';
import assert from 'node:assert/strict';
import { coverLayout, normToScreen, screenToNorm, normToScene, worldToScene, videoToScreen, orientBasis, vec } from '../../js/mapping.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

// Independent model of what the browser does with <video style="object-fit:cover"> and
// CSS transform scaleX(-1) about the element centre: used to check normToScreen.
function cssVideoPoint(W, H, vw, vh, nx, ny, mirror) {
  const s = Math.max(W / vw, H / vh);
  const x = (W - vw * s) / 2 + nx * vw * s;
  const y = (H - vh * s) / 2 + ny * vh * s;
  return [mirror ? W / 2 - (x - W / 2) : x, y];
}

test('cover layout: source wider than stage → horizontal crop, no vertical offset', () => {
  const L = coverLayout(390, 844, 1280, 720);
  close(L.s, 844 / 720);
  close(L.oy, 0);
  assert.ok(L.ox < 0, 'cropped left/right');
  close(L.dw, 1280 * 844 / 720);
});

test('cover layout: source taller than stage → vertical crop, no horizontal offset', () => {
  const L = coverLayout(844, 390, 720, 1280);
  close(L.ox, 0);
  assert.ok(L.oy < 0, 'cropped top/bottom');
});

test('cover layout: both offsets when the stage is wider than the source aspect', () => {
  const L = coverLayout(1000, 400, 640, 480); // stage aspect 2.5 > 1.33 → scale by width
  close(L.s, 1000 / 640);
  close(L.ox, 0);
  close(L.oy, (400 - 480 * L.s) / 2);
});

test('normToScreen matches the browser’s cover + mirror rendering of the video, in both modes', () => {
  for (const [W, H, vw, vh] of [[390, 844, 1280, 720], [844, 390, 720, 1280], [1000, 400, 640, 480], [390, 844, 720, 1280]]) {
    const L = coverLayout(W, H, vw, vh);
    for (const mirror of [false, true]) {
      for (const [nx, ny] of [[0, 0], [1, 1], [0.2, 0.7], [0.5, 0.5], [0.93, 0.08]]) {
        const [x, y] = normToScreen(L, nx, ny, mirror);
        const [cx, cy] = cssVideoPoint(W, H, vw, vh, nx, ny, mirror);
        close(x, cx, 1e-9); close(y, cy, 1e-9);
        const [bx, by] = screenToNorm(L, x, y, mirror);   // invertible
        close(bx, nx, 1e-12); close(by, ny, 1e-12);
      }
    }
  }
});

test('mirroring is applied exactly once: a point left of centre in the frame is right of centre on screen in selfie mode', () => {
  const L = coverLayout(390, 844, 720, 1280);
  const [xRear] = normToScreen(L, 0.3, 0.5, false);
  const [xFront] = normToScreen(L, 0.3, 0.5, true);
  assert.ok(xRear < 195 && xFront > 195);
  close(xRear + xFront, 390); // symmetric about the centre: one flip, not two
});

test('left and right hands keep finger order consistent with the picture in both modes', () => {
  // A right hand seen from the back, rear camera: index (x=0.65) is right of little (x=0.35) in the frame.
  const L = coverLayout(390, 844, 720, 1280);
  for (const mirror of [false, true]) {
    const idx = normToScreen(L, 0.65, 0.4, mirror)[0];
    const lit = normToScreen(L, 0.35, 0.4, mirror)[0];
    // Rear: same order as the frame. Front (mirrored): order flips with the picture.
    assert.equal(idx > lit, !mirror);
  }
});

test('videoToScreen agrees with normToScreen', () => {
  const L = coverLayout(390, 844, 1280, 720);
  const [a, b] = videoToScreen(L, 640, 360, true);
  const [c, d] = normToScreen(L, 0.5, 0.5, true);
  close(a, c); close(b, d);
});

test('scene coordinates: origin at the centre, y up, nearer landmarks have larger z', () => {
  const L = coverLayout(400, 800, 400, 800);
  const p = normToScene(L, { x: 0.5, y: 0.25, z: -0.1 }, false);
  close(p.x, 0); close(p.y, 200); assert.ok(p.z > 0);
});

test('world landmarks: y and z flip into scene axes, x flips only when mirrored', () => {
  assert.deepEqual(worldToScene({ x: 1, y: 2, z: 3 }, false), { x: 1, y: -2, z: -3 });
  assert.deepEqual(worldToScene({ x: 1, y: 2, z: 3 }, true), { x: -1, y: -2, z: -3 });
});

test('orientation basis: orthonormal and right-handed, Y along the axis', () => {
  const b = orientBasis([0, 2, 0.5], [0.1, 0.2, 1]);
  for (const v of [b.x, b.y, b.z]) close(vec.len(v), 1, 1e-9);
  close(vec.dot(b.x, b.y), 0, 1e-9); close(vec.dot(b.y, b.z), 0, 1e-9); close(vec.dot(b.x, b.z), 0, 1e-9);
  const c = vec.cross(b.x, b.y); for (let i = 0; i < 3; i++) close(c[i], b.z[i], 1e-9);
  const ax = vec.norm([0, 2, 0.5]); for (let i = 0; i < 3; i++) close(b.y[i], ax[i], 1e-9);
});

test('degenerate basis (hint parallel to the axis) keeps the previous Z: no sudden flip', () => {
  const prev = orientBasis([0, 1, 0], [0, 0, 1]).z;
  const b = orientBasis([0, 1, 0], [0, 1, 0], prev);   // palm normal collapsed onto the finger axis
  assert.ok(vec.dot(b.z, prev) > 0.99);
});

test('a hint that flips sign between frames does not flip the basis', () => {
  const prev = orientBasis([0, 1, 0], [0, 0, 1]).z;
  const b = orientBasis([0, 1, 0.05], [0, 0, -1], prev);
  assert.ok(vec.dot(b.z, prev) > 0.9);
});

test('zero axis returns null instead of NaNs', () => {
  assert.equal(orientBasis([0, 0, 0], [0, 0, 1]), null);
});
