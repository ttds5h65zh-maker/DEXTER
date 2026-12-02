// Coordinate spaces (see SPEC.md §6). Pure functions: no DOM, no Three.js, unit-tested.
//
//  video px     source frame pixels, origin top-left (videoWidth × videoHeight)
//  normalised   MediaPipe landmarks: x, y in 0..1 of the video frame
//  screen       CSS pixels of the stage, origin top-left
//  scene        CSS pixels, origin at the stage centre, y up, z towards the viewer
//
// The <video> is shown with `object-fit: cover`, i.e. scaled by
//   s = max(W / vw, H / vh) and centred: offset = ((W − vw·s) / 2, (H − vh·s) / 2).
// Mirroring (front camera) is a horizontal flip of the whole stage: x → W − x.
// It must be applied exactly once per layer: CSS on the <video>, a negative scale on
// the synced video plane, and here for landmarks.

/** Cover-fit layout of a source (vw × vh) inside a stage (W × H), in CSS px. */
export function coverLayout(W, H, vw, vh) {
  const s = Math.max(W / vw, H / vh);
  const dw = vw * s;
  const dh = vh * s;
  return { W, H, vw, vh, s, dw, dh, ox: (W - dw) / 2, oy: (H - dh) / 2 };
}

/** A string that changes whenever any input of the mapping changes. */
export function layoutKey(W, H, vw, vh, mirror) {
  return `${W}x${H}:${vw}x${vh}:${mirror ? 'm' : 'n'}`;
}

/** Normalised (0..1 of the video frame) → screen CSS px. */
export function normToScreen(L, nx, ny, mirror) {
  let x = L.ox + nx * L.dw;
  if (mirror) x = L.W - x;
  return [x, L.oy + ny * L.dh];
}

/** Screen CSS px → normalised (inverse of normToScreen). */
export function screenToNorm(L, x, y, mirror) {
  const sx = mirror ? L.W - x : x;
  return [(sx - L.ox) / L.dw, (y - L.oy) / L.dh];
}

/** Video pixel → screen CSS px. */
export function videoToScreen(L, px, py, mirror) {
  return normToScreen(L, px / L.vw, py / L.vh, mirror);
}

/**
 * Landmark → scene point (origin at the stage centre, y up). MediaPipe z is relative
 * depth "roughly on the scale of x", smaller = closer, so it maps to −z·(displayed width).
 */
export function normToScene(L, lm, mirror, zScale = 1) {
  const [x, y] = normToScreen(L, lm.x, lm.y, mirror);
  return { x: x - L.W / 2, y: L.H / 2 - y, z: -(lm.z || 0) * L.dw * zScale };
}

/**
 * World landmark (metres, hand-centred, image-aligned axes: x right, y down, z away)
 * → scene axes (x right, y up, z towards the viewer), mirrored like the video.
 * Only differences of these points are meaningful.
 */
export function worldToScene(w, mirror) {
  return { x: (mirror ? -1 : 1) * w.x, y: -w.y, z: -w.z };
}

// ---------------------------------------------------------------------------
// Orientation basis
// ---------------------------------------------------------------------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const norm = (a) => { const l = len(a); return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0]; };
export const vec = { sub, dot, cross, len, scale, norm };

/**
 * Right-handed orthonormal basis whose Y follows `axis` and whose Z leans towards
 * `normalHint` (e.g. the palm normal).
 *
 * Degenerate cases (hint parallel to the axis, or a zero hint) reuse the previous Z
 * instead of jumping to an arbitrary axis, and Z is kept on the same side as the
 * previous frame, so the basis never flips by 180° from one frame to the next.
 * Returns { x, y, z } (arrays) to feed Matrix4.makeBasis.
 */
export function orientBasis(axis, normalHint, prevZ = null) {
  const y = norm(axis);
  if (len(y) === 0) return null;
  const project = (v) => sub(v, scale(y, dot(v, y)));
  let z = project(normalHint || [0, 0, 0]);
  if (len(z) < 1e-6 * Math.max(1, len(normalHint || [0, 0, 0]))) z = prevZ ? project(prevZ) : [0, 0, 0];
  if (len(z) < 1e-9) z = project([0, 0, 1]);
  if (len(z) < 1e-9) z = project([1, 0, 0]);
  z = norm(z);
  if (prevZ && dot(z, prevZ) < 0) z = scale(z, -1); // stay on the same side: no sudden flip
  const x = norm(cross(y, z));
  return { x, y, z: cross(x, y) };
}
