// Jewellery models: original designs in the spirit of fine golden beadwork.
// Four designs, each available as a ring and as a bangle, so they can be stacked:
//  • Signature: a polished, slightly domed band, a row of gold beads along each edge,
//               each row framed by a fine rounded rim
//  • Beads:     a single row of gold beads seated between two fine rims
//  • Twin:      two offset rows of beads between fine rims
//  • Lumière:   gold beads alternating with small bezel-set white stones, between rims
//
// Craftsmanship details:
//  • Every band is "lathe-turned" from a precise cross-section drawn in millimetres
//    (rims, bead seats, domed centre, softened edges, comfort-fit inside), then scaled
//    so the inside diameter matches the finger. Proportions follow typical fine
//    jewellery: ring inside Ø17.3 mm, Signature band 4.0 mm wide, beads Ø0.84 mm.
//  • Beads are perfect spheres of identical size, evenly spaced on exact circles,
//    and both rows of the Signature line up bead for bead.
//  • Beads use a geodesic sphere whose detail rises with on-screen size (setDetail),
//    so no facets are visible up close, and tiny beads stay cheap and flicker-free.
//
// Everything is built in "unit" space: the axis runs along +Y and the inner radius
// is 1, so the overlay just scales each piece to the finger or wrist radius.
// Each piece reports its `width` (along the axis) so pieces can be stacked.

import * as THREE from 'three';

// Metal colours (sRGB), chosen side by side under Neutral tone mapping (built for
// accurate product colour) in the studio below: warm 18k yellow, rose, and white gold.
export const METALS = {
  yellow: { label: 'Yellow gold', short: 'Yellow', color: '#F2BA66' },
  rose:   { label: 'Rose gold',   short: 'Rose',   color: '#EDA889' },
  white:  { label: 'White gold',  short: 'White',  color: '#E9E8E4' },
  mix:    { label: 'Mixed golds', short: 'Mix',    color: null },
};
// Mix metals: one implementation, in looks.js (restarts at yellow for every stack).
export { metalAt } from './looks.js';
import { chooseDetail } from './lod.js';

export const STYLES = {
  signature: { label: 'Signature' },
  beads:     { label: 'Beads' },
  twin:      { label: 'Twin' },
  lumiere:   { label: 'Lumière' },
};

// ---------------------------------------------------------------------------
// Specifications in millimetres. Ri = inside radius; y runs across the band.
// ---------------------------------------------------------------------------
const SPECS = {
  ring: {
    //            inside   width  shank   rim    centre band      bead rows
    signature: { Ri: 8.65, W: 4.0, seat: 1.0, rim: 0.2, band: { half: 0.75, height: 0.55 }, rows: 'edges' },
    beads:     { Ri: 8.65, W: 2.3, seat: 0.7, rim: 0.2, rows: 'single', bead: 0.75 },
    twin:      { Ri: 8.65, W: 2.84, seat: 0.7, rim: 0.2, rows: 'twin', bead: 0.5 },
    lumiere:   { Ri: 8.65, W: 2.3, seat: 0.75, rim: 0.2, rows: 'lumiere', bead: 0.7, stone: 0.62 },
  },
  bangle: {
    signature: { Ri: 29, W: 6.0, seat: 1.2, rim: 0.6, rows: 'single', bead: 1.8 },
    beads:     { Ri: 29, W: 6.4, seat: 1.2, rim: 0.5, rows: 'single', bead: 2.2 },
    twin:      { Ri: 29, W: 7.3, seat: 1.2, rim: 0.5, rows: 'twin', bead: 1.3 },
    lumiere:   { Ri: 29, W: 5.2, seat: 1.2, rim: 0.5, rows: 'lumiere', bead: 1.6, stone: 1.4 },
  },
};

// Quality: how finely the bands are turned (set by the overlay's quality tier).
let BAND_SEGMENTS = 192;
export function setBandQuality(level) {
  BAND_SEGMENTS = level >= 2 ? 192 : level === 1 ? 144 : 96;
}

// ---------------------------------------------------------------------------
// Shared geometries (built once, reused by every piece)
// ---------------------------------------------------------------------------
const cache = new Map();
const cached = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

/** Geodesic unit spheres (no poles, even facets) at increasing detail. */
const BEAD_LODS = [1, 2, 3, 4].map((d) => cached(`bead:${d}`, () => new THREE.IcosahedronGeometry(1, d * 2)));
// detail 2/4/6/8 → 180 / 500 / 980 / 1,620 triangles per bead

/**
 * The band, turned on a lathe from a closed cross-section (counter-clockwise in
 * radius/axis space): softened inner edges, side walls, a rounded rim, the flat bead
 * seat, the domed centre band, the second seat and rim, and a comfort-fit inside.
 * Small concave corners are filleted so light flows smoothly over every edge.
 */
function bandGeometry(spec, oval = 1) {
  if (oval !== 1) {
    return cached(`band:${JSON.stringify(spec)}:${BAND_SEGMENTS}:oval${oval}`, () => bandGeometry(spec).clone().scale(1, 1, oval));
  }
  const key = `band:${JSON.stringify(spec)}:${BAND_SEGMENTS}`;
  return cached(key, () => {
    const { Ri, W, seat, rim } = spec;
    const hw = W / 2;
    const Rs = Ri + seat;              // radius of the bead seat
    const c = Math.min(0.3, seat * 0.35); // inner edge softening
    const pts = [];
    const add = (r, y) => pts.push(new THREE.Vector2(r, y));
    const arc = (cr, cy, rad, a0, a1, n) => {
      for (let i = 0; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        add(cr + rad * Math.cos(a), cy + rad * Math.sin(a));
      }
    };

    // Inner bottom edge → side wall → left rim (over the top)
    arc(Ri + c, -hw + c, c, Math.PI, 1.5 * Math.PI, 8);
    add(Rs - rim * 0.5, -hw);
    arc(Rs, -hw + rim, rim, -0.5 * Math.PI, 0.5 * Math.PI, 20);

    // Seat and (optionally) the domed centre band
    if (spec.band) {
      const { half, height } = spec.band;
      add(Rs, -half - 0.02);
      const n = 36, p = 3.2;
      for (let i = 0; i <= n; i++) {
        const t = Math.PI - (Math.PI * i) / n;           // π → 0 sweeps y from −half to +half
        const ct = Math.cos(t), st = Math.sin(t);
        const y = half * Math.sign(ct) * Math.pow(Math.abs(ct), 2 / p);
        const dome = 1 - 0.12 * (y / half) ** 2;          // gentle crown
        add(Rs + height * Math.pow(Math.abs(st), 2 / p) * dome, y);
      }
      add(Rs, half + 0.02);
    } else {
      add(Rs, 0);
    }

    // Right rim → side wall → inner top edge → comfort-fit inside → close
    arc(Rs, hw - rim, rim, -0.5 * Math.PI, 0.5 * Math.PI, 20);
    add(Rs - rim * 0.5, hw);
    arc(Ri + c, hw - c, c, 0.5 * Math.PI, Math.PI, 8);
    const comfort = 0.06;
    for (let i = 1; i < 12; i++) {
      const y = hw - c - ((W - 2 * c) * i) / 12;
      add(Ri - comfort * (1 - (y / (hw - c)) ** 2), y);
    }
    pts.push(pts[0].clone());

    const smooth = roundCorners(pts, Math.min(0.06, rim * 0.3));
    const scaled = smooth.map((p) => new THREE.Vector2(p.x / Ri, p.y / Ri));
    return new THREE.LatheGeometry(scaled, BAND_SEGMENTS);
  });
}

/** Replaces sharp corners in a polyline with small quadratic fillets. */
function roundCorners(points, radius) {
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c2 = points[i + 1];
    const d1 = b.clone().sub(a), d2 = c2.clone().sub(b);
    const l1 = d1.length(), l2 = d2.length();
    const turn = Math.acos(THREE.MathUtils.clamp(d1.dot(d2) / (l1 * l2 || 1), -1, 1));
    if (turn < 0.5 || l1 < 1e-6 || l2 < 1e-6) { out.push(b); continue; }
    const r = Math.min(radius, l1 * 0.45, l2 * 0.45);
    const p0 = b.clone().addScaledVector(d1, -r / l1);
    const p2 = b.clone().addScaledVector(d2, r / l2);
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      out.push(new THREE.Vector2(
        (1 - t) ** 2 * p0.x + 2 * (1 - t) * t * b.x + t * t * p2.x,
        (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * b.y + t * t * p2.y,
      ));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** A round brilliant-cut stone (table up, +Y), faceted with flat shading. Unit girdle radius. */
const stoneGeo = cached('stone', () => new THREE.LatheGeometry([
  new THREE.Vector2(0.001, -0.86),   // culet
  new THREE.Vector2(0.5, -0.42),     // lower pavilion break
  new THREE.Vector2(1.0, -0.02),     // girdle
  new THREE.Vector2(1.0, 0.03),
  new THREE.Vector2(0.78, 0.2),      // crown (≈34°)
  new THREE.Vector2(0.56, 0.33),     // star facets → table edge
  new THREE.Vector2(0.001, 0.33),    // table
], 16));

/** A fine gold bezel cup around a stone (axis +Y). Unit = stone girdle radius. */
const bezelGeo = cached('bezel', () => new THREE.LatheGeometry(roundCorners([
  new THREE.Vector2(1.02, -1.2),   // reaches down into the band, so the cup is anchored
  new THREE.Vector2(1.24, -1.2),
  new THREE.Vector2(1.24, 0.12),
  new THREE.Vector2(1.02, 0.12),
  new THREE.Vector2(1.02, -1.2),
], 0.07), 48));

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------
/**
 * Polish. Polished gold is bare metal, so there is no clearcoat by default; low
 * roughness plus a sharp 512 px reflection map gives the mirror finish.
 */
export const LOOK = {
  bandRoughness: 0.035,
  beadRoughness: 0.045,
  clearcoat: 0,
  // The studio is mostly dark grey; jewellery photographers add warm bounce cards so
  // the gold's shadows read warm brown rather than olive. LIFT adds that bounce light.
  studioGain: 1.0,
  studioLift: 0.16,
  studioWarmth: [1.0, 0.92, 0.8],
};

/** Mirror-polished 18k gold: fully metallic, very low roughness. */
function goldMaterial(metal, roughness) {
  return new THREE.MeshPhysicalMaterial({
    color: METALS[metal].color,
    metalness: 1,
    roughness,
    clearcoat: LOOK.clearcoat,
    clearcoatRoughness: 0.03,
    // Transparent only so pieces can fade in; depthWrite keeps occlusion correct.
    transparent: true,
    depthWrite: true,
  });
}

function stoneMaterial() {
  return new THREE.MeshPhysicalMaterial({
    color: '#C7CED6',
    metalness: 0,
    roughness: 0,
    ior: 2.42,             // diamond
    specularIntensity: 1,
    clearcoat: 1,
    clearcoatRoughness: 0,
    iridescence: 0.35,     // a whisper of colour "fire" in the facets
    iridescenceIOR: 1.8,
    flatShading: true,     // crisp facets that catch the light
    envMapIntensity: 2,
    transparent: true,
    depthWrite: true,
  });
}

// ---------------------------------------------------------------------------
// Instancing: identical copies placed on an exact circle or oval around the Y axis.
// items: [{ x, z, nx, nz, y, size, orient }] — position on the ring's path, the path's
// outward normal (for stones and bezels), height along the axis, and uniform size.
// Uniform instance scale only: beads are always spheres.
// ---------------------------------------------------------------------------
const UP = new THREE.Vector3(0, 1, 0);
function instanced(geometry, material, items) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const dir = new THREE.Vector3();
  items.forEach((it, i) => {
    p.set(it.x, it.y, it.z);
    if (it.orient) q.setFromUnitVectors(UP, dir.set(it.nx, 0, it.nz).normalize());
    else q.identity();
    s.setScalar(it.size);
    mesh.setMatrixAt(i, m.compose(p, q, s));
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

/**
 * The path a row of beads follows: an ellipse with semi-axes R (across) and R·oval
 * (front–back); oval = 1 is a circle. Returns its perimeter and a function giving
 * evenly spaced points (equal arc length) with their outward normals.
 */
function ringPath(R, oval) {
  const a = R, b = R * oval;
  const N = 2048;
  const pts = [];
  let total = 0;
  let prev = [a, 0];
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * Math.PI * 2;
    const cur = [a * Math.cos(t), b * Math.sin(t)];
    if (i > 0) total += Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    pts.push({ t, s: total });
    prev = cur;
  }
  const at = (frac) => {
    const target = (((frac % 1) + 1) % 1) * total;
    let lo = 0, hi = N;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid].s < target) lo = mid; else hi = mid; }
    const k = (target - pts[lo].s) / Math.max(pts[hi].s - pts[lo].s, 1e-12);
    const t = pts[lo].t + (pts[hi].t - pts[lo].t) * k;
    const nx = Math.cos(t) / a, nz = Math.sin(t) / b, nl = Math.hypot(nx, nz);
    return { x: a * Math.cos(t), z: b * Math.sin(t), nx: nx / nl, nz: nz / nl };
  };
  return { perimeter: total, at };
}

/** `count` identical beads, evenly spaced along the path (equal arc length). */
function beadRow(path, count, y, size, phase = 0) {
  return Array.from({ length: count }, (_, k) => ({ ...path.at((k + phase) / count), y, size }));
}

/** How many beads of radius r fit along a path with a hairline gap. */
const fitCount = (path, r, gap = 0.035) => Math.floor(path.perimeter / (2 * r * (1 + gap)));

/**
 * Builds the meshes for one design from its millimetre spec (converted to units of
 * the inside radius). Beads sit in the seat, sunk by a quarter of their size, so they
 * read as set into the band rather than glued on. `oval` (bangles) squeezes the
 * front–back axis of the band and of every bead path; the beads themselves stay round.
 */
function buildDesign(spec, mat, oval = 1) {
  const u = 1 / spec.Ri;                  // mm → units
  const hw = spec.W / 2;
  const Rs = spec.Ri + spec.seat;
  const channelOuter = hw - 2 * spec.rim; // inner edge of each rim
  const sink = 0.75;
  const meshes = [new THREE.Mesh(bandGeometry(spec, oval), mat.metal)];
  const beads = [];
  let beadMm = 0;
  const path = (Rmm) => ringPath(Rmm * u, oval);

  if (spec.rows === 'edges') {
    // Two rows filling the channel between the centre band and each rim, aligned bead for bead.
    const inner = spec.band.half;
    const r = ((channelOuter - inner) / 2) * 0.97;
    const y = (inner + channelOuter) / 2;
    const P = path(Rs + r * sink);
    const n = fitCount(P, r * u);
    beads.push(...beadRow(P, n, y * u, r * u), ...beadRow(P, n, -y * u, r * u));
    beadMm = r;
  } else if (spec.rows === 'single') {
    const r = Math.min(spec.bead, channelOuter * 0.97);
    const P = path(Rs + r * sink);
    beads.push(...beadRow(P, fitCount(P, r * u), 0, r * u));
    beadMm = r;
  } else if (spec.rows === 'twin') {
    // Offset rows nest between each other, so they can sit a little closer than one bead.
    const r = spec.bead;
    const y = Math.min(channelOuter - r, r * 1.05);
    const P = path(Rs + r * sink);
    const n = fitCount(P, r * u);
    beads.push(...beadRow(P, n, y * u, r * u), ...beadRow(P, n, -y * u, r * u, 0.5));
    beadMm = r;
  } else if (spec.rows === 'lumiere') {
    // Gold beads alternating with bezel-set stones, evenly spaced.
    const r = spec.bead, sr = spec.stone;
    const P = path(Rs + r * sink);
    const S = path(Rs + sr * 0.9);
    const pitch = (r + sr * 1.24 + 0.12) * u;   // bead radius + bezel radius + hairline gap
    const count = Math.floor(P.perimeter / pitch / 2) * 2;
    const stones = [];
    for (let k = 0; k < count; k++) {
      if (k % 2 === 0) beads.push({ ...P.at(k / count), y: 0, size: r * u });
      else stones.push({ ...S.at(k / count), y: 0, size: sr * u, orient: true });
    }
    meshes.push(instanced(bezelGeo, mat.metal, stones));
    meshes.push(instanced(stoneGeo, mat.stone, stones));
    beadMm = r;
  }

  const beadMesh = instanced(BEAD_LODS[1], mat.bead, beads);
  meshes.push(beadMesh);
  // width = the full axial envelope (rims included), used for stacking.
  return { width: spec.W * u, meshes, beadMesh, beadRadius: beadMm * u };
}

/**
 * Builds one piece.
 * @param {'ring'|'bangle'} kind
 * @param {keyof STYLES} style
 * @param {'yellow'|'rose'|'white'} metal
 */
export function createPiece(kind, style, metal = 'yellow', { oval = 1 } = {}) {
  const mat = {
    metal: goldMaterial(metal, LOOK.bandRoughness),
    bead: goldMaterial(metal, LOOK.beadRoughness),
    stone: stoneMaterial(),
  };
  const { width, meshes, beadMesh, beadRadius } = buildDesign(SPECS[kind][style], mat, oval);
  const group = new THREE.Group();
  meshes.forEach((m) => group.add(m));
  const all = Object.values(mat);

  // Base colours, and an optional tint from the room's light (see fit.js).
  const base = { metal: new THREE.Color(METALS[metal].color), stone: mat.stone.color.clone() };
  let tint = [1, 1, 1];
  const tintColour = new THREE.Color();
  const paint = () => {
    tintColour.setRGB(...tint);
    mat.metal.color.copy(base.metal).multiply(tintColour);
    mat.bead.color.copy(mat.metal.color);
    mat.stone.color.copy(base.stone).multiply(tintColour);
  };
  let lod = -1;
  let maxLod = 3;
  // Metal changes blend smoothly from the old colour to the new one (see tick).
  const METAL_BLEND_MS = 450;
  const blend = { from: new THREE.Color(), to: new THREE.Color(), t: 1 };

  return {
    group,
    width,
    kind,
    style,
    beadRadius, // in units of the inside radius
    /** Changes metal; blends over ~0.45 s when the piece is ticking (animate = true). */
    setMetal(key, animate = true) {
      blend.to.set(METALS[key].color);
      if (!animate) {
        blend.t = 1;
        base.metal.copy(blend.to);
        paint();
        return;
      }
      blend.from.copy(base.metal);
      blend.t = 0;
    },
    /** Advances animations (metal blend). Call once per frame with the elapsed ms. */
    tick(dtMs) {
      if (blend.t >= 1) return;
      blend.t = Math.min(1, blend.t + dtMs / METAL_BLEND_MS);
      const e = blend.t * blend.t * (3 - 2 * blend.t); // smoothstep
      base.metal.copy(blend.from).lerp(blend.to, e);
      paint();
    },
    setTint(rgb) {
      tint = rgb;
      paint();
    },
    setOpacity(a) {
      all.forEach((m) => { m.opacity = a; });
      group.visible = a > 0.001;
    },
    /** Caps detail for weaker devices (0–3). */
    setMaxDetail(level) {
      maxLod = level;
      lod = -1;
    },
    /**
     * Adapts the beads to their on-screen size (radius in CSS pixels): smoother
     * spheres when large, and a touch of extra softness when tiny so their
     * highlights don't sparkle and flicker from frame to frame.
     */
    setDetail(beadPx) {
      const want = chooseDetail(lod, beadPx, maxLod); // hysteresis, capped by the quality tier (lod.js)
      if (want !== lod) {
        lod = want;
        beadMesh.geometry = BEAD_LODS[want];
      }
      mat.bead.roughness = LOOK.beadRoughness + THREE.MathUtils.clamp(0.16 / Math.max(beadPx, 0.5) - 0.02, 0, 0.16);
    },
    dispose() {
      all.forEach((m) => m.dispose());
      meshes.forEach((m) => m.isInstancedMesh && m.dispose());
    },
  };
}

/**
 * Lays pieces side by side along their Y axis, touching, centred on 0.
 * Returns the total width. `gap` is in the same units as the piece widths.
 */
export function stackOffsets(widths, gap) {
  const total = widths.reduce((a, w) => a + w, 0) + gap * Math.max(widths.length - 1, 0);
  let cursor = -total / 2;
  const offsets = widths.map((w) => {
    const o = cursor + w / 2;
    cursor += w + gap;
    return o;
  });
  return { offsets, total };
}

// ---------------------------------------------------------------------------
// Studio lighting
// ---------------------------------------------------------------------------
// A real photo studio: "Studio Small 03" by Poly Haven (CC0), 1k HDR (1.7 MB), served
// from this site. It is fetched in the background (see loadStudio) so it never slows
// the landing screen. If it can't load, a built-in studio is used instead.
const STUDIO_HDR = new URL('../env/studio_small_03_1k.hdr', import.meta.url).href;
let studioHdr = null;

/** Starts loading the studio HDR (once). Resolves to a texture, or null if unavailable. */
export function loadStudio() {
  if (!studioHdr) {
    studioHdr = import('../vendor/three/addons/HDRLoader.js')
      .then(({ HDRLoader }) => new HDRLoader().setDataType(THREE.HalfFloatType).loadAsync(STUDIO_HDR))
      .then((tex) => { studioLoaded = true; return tex; })
      .catch((err) => {
        console.warn('[Perlée] studio HDR unavailable, using the built-in studio', err);
        studioHdr = null;
        return null;
      });
  }
  return studioHdr;
}

/**
 * The reflection map. The studio panorama is drawn on the inside of a large sphere,
 * plus three tiny, very bright lamps that give every bead its own crisp glint, and the
 * whole scene is rendered in high dynamic range at `size` px per cube face. (A 1k
 * panorama on its own would only give a 256 px map; this keeps reflections sharp.)
 * @param size 512 = sharp (default); 256 for the lightest quality tier
 */
export async function makeEnvironment(renderer, { size = 512, hdr = true, kickers = true } = {}) {
  const panorama = hdr ? await loadStudio() : null;
  const studio = new THREE.Scene();

  if (panorama) {
    // The panorama, with warm bounce light lifting its darkest areas (see LOOK).
    const warmth = new THREE.Vector3(...LOOK.studioWarmth);
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(50, 96, 48),
      new THREE.ShaderMaterial({
        uniforms: {
          tMap: { value: panorama },
          uGain: { value: LOOK.studioGain },
          uLift: { value: LOOK.studioLift },
          uWarm: { value: warmth },
        },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform sampler2D tMap; uniform float uGain; uniform float uLift; uniform vec3 uWarm; varying vec2 vUv;
          void main() { vec3 c = texture2D(tMap, vUv).rgb; gl_FragColor = vec4(c * uGain + uLift * uWarm, 1.0); }`,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    // Mirror along Z so the panorama sits exactly as in Three.js's standard
    // equirectangular mapping (checked against it with a chrome ball).
    sphere.scale.z = -1;
    studio.add(sphere);
  } else {
    const { RoomEnvironment } = await import('../vendor/three/addons/RoomEnvironment.js');
    studio.add(new RoomEnvironment());
    addSoftboxes(studio);
  }

  // Kicker lamps: one bright point each, seen as a crisp glint on every bead.
  if (kickers) addKickers(studio);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(studio, 0, 0.1, 100, { size }).texture;
  pmrem.dispose();
  // The built-in studio is brighter than the photographed one: tone it down to match.
  env.userData.gain = panorama ? 1 : 0.75;
  return env;
}

/** True once the studio HDR has loaded (so no quick fallback is needed). */
let studioLoaded = false;
export const studioReady = () => studioLoaded;

/**
 * Sets a scene's reflections right away and keeps them up to date: if the studio HDR
 * is still downloading, the built-in studio is used for those few seconds, then
 * swapped for the real one. `apply(env)` is called with each new map.
 */
export async function attachEnvironment(renderer, size, apply) {
  if (!studioLoaded) {
    apply(await makeEnvironment(renderer, { size, hdr: false }));
    loadStudio().then(async (pano) => {
      if (pano) apply(await makeEnvironment(renderer, { size }));
    });
    return;
  }
  apply(await makeEnvironment(renderer, { size }));
}

function addKickers(studio) {
  addEmitter(studio, 60, new THREE.CircleGeometry(0.3, 24), -3.5, 6.5, 8);
  addEmitter(studio, 45, new THREE.CircleGeometry(0.24, 24), 4.5, 5, 8.5);
  addEmitter(studio, 30, new THREE.CircleGeometry(0.2, 24), 1, 8, -6);
}

function addEmitter(scene, brightness, geometry, x, y, z, colour = [1, 0.985, 0.955]) {
  const m = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color: new THREE.Color(...colour).multiplyScalar(brightness), side: THREE.DoubleSide, toneMapped: false }),
  );
  m.position.set(x, y, z);
  m.lookAt(0, 0, 0);
  scene.add(m);
}

/** Built-in fallback studio: crisp softboxes and black flags, as a jewellery photographer would set up. */
function addSoftboxes(scene) {
  const box = (w, h) => new THREE.PlaneGeometry(w, h);
  addEmitter(scene, 10, box(3.2, 7), -7.5, 3, 5);   // key softbox, front left
  addEmitter(scene, 7, box(2.2, 8), 8, 1.5, 3);     // fill strip, right
  addEmitter(scene, 14, box(7, 1.4), 0, 9.5, 3);    // overhead strip
  addEmitter(scene, 4, box(10, 2), 0, -2, 10);      // low front fill
  addEmitter(scene, 0.015, box(3.5, 9), -4, 0, 7.5, [1, 1, 1]); // black flags for contrast
  addEmitter(scene, 0.015, box(3, 9), 5, -1, 7, [1, 1, 1]);
}
