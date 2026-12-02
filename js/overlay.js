// The 3D try-on layer: a Three.js canvas laid exactly over the camera picture.
//
// How alignment works: the <video> fills the screen with object-fit: cover, so it
// is scaled by s = max(W / videoW, H / videoH) and centred (the overflow is cropped).
// We apply the very same maths to every landmark, then use an orthographic camera
// whose units are CSS pixels. 1 world unit = 1 screen pixel, so the 3D jewellery
// lands exactly on the finger in portrait, landscape, and with either camera.
//
// Advanced mode (default; `?classic` in the link switches it off):
//  • SYNC_VIDEO: the camera frame is drawn in this same canvas, together with the
//    jewellery placed from that frame's landmarks, so picture and ring are shown in
//    step (the smoothing filter and inference time still add some lag on fast moves).
//  • AUTO_FIT:   rings are sized and centred from each finger's measured edges
//    (fit.js), within ×0.82–1.2 of the landmark estimate.
//  • WORLD_TILT: tilt towards/away from the camera and hand size use MediaPipe's
//    3D hand model, so rings keep their size and angle better as the hand turns.
//  • LIGHT_MATCH: the gold follows the room's overall brightness and colour, read
//    from the surroundings (not the hand), bounded and smoothed (light.js).

import * as THREE from 'three';
import { createPiece, attachEnvironment, stackOffsets, setBandQuality } from './jewellery.js';
import { LandmarkSmoother, OneEuroFilter } from './oneEuro.js';
import { FingerFitter } from './fit.js';
import { metalAt } from './looks.js';
import { coverLayout, layoutKey, normToScene, videoToScreen, worldToScene, orientBasis } from './mapping.js';
import { Presence } from './presence.js';
import { LightEstimator } from './light.js';

// ============================================================================
// TUNABLE CONSTANTS: adjust these to change how the jewellery sits on the hand.
// "Hand scale" = knuckle width (index knuckle to little-finger knuckle, in 3D),
// which is about 6.5 cm on an adult hand. Sizes below are fractions of it.
// ============================================================================
export const TUNING = {
  RING_POSITION: 0.40,      // centre of the ring stack: 0 = knuckle (MCP), 1 = first joint (PIP)
  FINGER_WIDTH: {           // finger diameter as a fraction of hand scale (before auto-fit)
    index: 0.27,
    middle: 0.275,
    ring: 0.26,
    little: 0.22,
  },
  RING_FIT: 1.04,           // ring inner radius ÷ finger radius (a little room)
  STACK_GAP: 0.03,          // space between stacked rings, in finger radii
  FINGER_OCCLUDER_FIT: 0.97, // invisible finger cylinder radius ÷ finger radius
  FINGER_OCCLUDER_RANGE: [-0.5, 1.15], // cylinder extent along the finger, in MCP→PIP lengths
  OCCLUDE_ALL_FINGERS: true, // hide ring parts that pass behind neighbouring fingers too
  CONTACT_SHADOW: 0.32,     // soft shadow where each ring meets the finger (0 = off)
  SHADOW_SPREAD: 2.1,       // shadow width ÷ ring width
  FINGER_TAPER: 0.92,       // occluder radius at the first joint ÷ at the knuckle (fingers taper)
  FINGER_FILL: 1.05,        // where a ring is worn, the (soft) finger fills it and bulges very slightly
                            // against the band: occluder radius ÷ ring's inside radius. Stays below
                            // every design's bead seat (≥ 1.08), so it never shows through the band.
  Z_SCALE: 1.0,             // how much MediaPipe depth (z) places pieces towards the camera
  HAND_LENGTH_TO_SCALE: 0.68, // wrist→middle knuckle length × this ≈ knuckle width (used when the hand is edge-on)

  BRACELET_POSITION: 0.22,  // how far the first bangle sits behind the wrist landmark, in hand lengths
  BRACELET_RADIUS: 0.49,    // bangle inner radius as a fraction of hand scale
  BRACELET_OVAL: 0.84,      // bangle depth ÷ width (slightly oval, like a real wrist)
  BANGLE_GAP: 0.02,         // space between stacked bangles, in bangle radii
  WRIST_HALF_WIDTH: 0.43,   // invisible wrist occluder, fractions of hand scale
  WRIST_HALF_DEPTH: 0.30,

  FADE_MS: 380,             // fade-in time when the hand (re)appears, or a piece is added
  FIT_ADJUST: [0.9, 1.1],   // bounds of the manual "Fit" control (× size)
  HOLD_MS: 250,             // tracking drops: hold the jewellery still this long…
  FADE_OUT_MS: 350,         // …then fade it out softly (never a blink)
  SCALE_SMOOTH: [1.0, 2.0], // One Euro on ring size [min cutoff Hz, beta]: no size jumps

  // ---- Look ----
  EXPOSURE: 1.45,           // Neutral tone mapping exposure (chosen side by side vs ACES)
  ENV_INTENSITY: 1.0,       // studio reflection strength
  GLOW: 0.14,               // soft glow on the brightest glints only (0 = off)
  GLOW_THRESHOLD: 8,        // HDR brightness a reflection needs before it glows
  REFLECTION_PARALLAX: 1,   // moving the hand across the frame turns reflections, as with a real lens

  // ---- Animations ----
  SLIDE_MS: 650,            // a ring added while the hand is in view slides onto the finger…
  SLIDE_DISTANCE: 0.45,     // …from this far towards the fingertip (in knuckle→joint lengths)
  BANGLE_SLIDE: 0.3,        // bangles slide down over the hand onto the wrist (in hand lengths)
  SWEEP_MS: 1100,           // when jewellery appears, a highlight sweeps across the gold…
  SWEEP_ANGLE: 0.9,         // …by turning the studio reflections this far (radians) and back

  // ---- Advanced mode (see top of file); `?classic` restores the previous behaviour ----
  SYNC_VIDEO: true,
  AUTO_FIT: true,
  AUTO_FIT_INTERVAL_MS: 100, // measure fingers about 10 times a second
  WORLD_TILT: true,
  LIGHT_MATCH: true,
  // One Euro smoothing. Speeds are measured in hand-widths per second, so the
  // behaviour is the same near or far: rock-steady when still, quick when moving.
  SMOOTH_PER_HAND: true,
  SMOOTH_MIN_CUTOFF: 1.0,   // lower = steadier when the hand is still
  SMOOTH_BETA: 3.0,         // higher = less lag when the hand moves
};

/** The previous ("classic") behaviour, for `?classic` in the link. */
export function useClassic() {
  Object.assign(TUNING, {
    SYNC_VIDEO: false, AUTO_FIT: false, WORLD_TILT: false, LIGHT_MATCH: false,
    SMOOTH_PER_HAND: false, SMOOTH_MIN_CUTOFF: 1.6, SMOOTH_BETA: 0.006, HOLD_MS: 0, FADE_OUT_MS: 0,
  });
}

// MediaPipe landmark indices: [knuckle (MCP), first joint (PIP)] for each finger.
export const FINGERS = {
  index: [5, 6],
  middle: [9, 10],
  ring: [13, 14],
  little: [17, 18],
};
const WRIST = 0;
const MIDDLE_MCP = 9;

// Scratch objects reused every frame (avoids garbage collection hiccups).
const v = () => new THREE.Vector3();
const tmpA = v(), tmpB = v(), tmpC = v(), tmpW = v(), tmpX = v(), tmpY = v(), tmpZ = v(), tmpN = v();
const tmpM = new THREE.Matrix4();
const toV = (p, out = new THREE.Vector3()) => out.set(p.x, p.y, p.z);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const xyLen = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Contact shadow: a soft dark band on the finger surface, strongest under the ring
// and fading towards the band's ends and towards the finger's edges.
const SHADOW_VERTEX = /* glsl */`
  varying float vFacing;
  varying float vAlong;
  void main() {
    vec3 n = normalize(normalMatrix * normal);
    vFacing = max(n.z, 0.0);          // 1 = facing the camera, 0 = finger edge
    vAlong = uv.y;                    // 0..1 along the finger
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const SHADOW_FRAGMENT = /* glsl */`
  uniform float uOpacity;
  varying float vFacing;
  varying float vAlong;
  void main() {
    float d = (vAlong - 0.5) * 3.2;
    float along = exp(-d * d);
    float edge = smoothstep(0.1, 0.65, vFacing);
    gl_FragColor = vec4(0.08, 0.05, 0.02, uOpacity * along * edge);
  }`;

// Glow: the jewellery alone is rendered small and in high dynamic range; only
// reflections brighter than GLOW_THRESHOLD survive, are blurred, and are added back
// softly. Ordinary gold never glows: just the brightest glints get a fine halo.
const QUAD_VERTEX = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const BLUR_FRAGMENT = /* glsl */`
  uniform sampler2D tSrc;
  uniform vec2 uDir;
  uniform float uThreshold;
  varying vec2 vUv;
  vec3 pick(vec2 uv) { return max(texture2D(tSrc, uv).rgb - uThreshold, 0.0); }
  void main() {
    vec3 sum = pick(vUv) * 0.2270270270;
    sum += (pick(vUv + uDir * 1.3846153846) + pick(vUv - uDir * 1.3846153846)) * 0.3162162162;
    sum += (pick(vUv + uDir * 3.2307692308) + pick(vUv - uDir * 3.2307692308)) * 0.0702702703;
    gl_FragColor = vec4(sum, 1.0);
  }`;
const GLOW_FRAGMENT = /* glsl */`
  uniform sampler2D tGlow;
  uniform float uStrength;
  varying vec2 vUv;
  void main() {
    vec3 g = texture2D(tGlow, vUv).rgb * uStrength;
    g = mix(g, vec3(dot(g, vec3(0.299, 0.587, 0.114))), 0.6); // mostly white light, a hint of gold
    g = g / (1.0 + g);                        // soft, never clipped
    gl_FragColor = vec4(g * vec3(1.0, 0.97, 0.9), 0.0); // alpha untouched
  }`;

/** Quality tiers: 2 = full, 1 = lighter, 0 = lightest. Chosen down quietly if the phone struggles. */
const TIERS = {
  2: { pixelRatio: 2, beadDetail: 3, glow: true, envSize: 512 },
  1: { pixelRatio: 1.5, beadDetail: 2, glow: false, envSize: 512 },
  0: { pixelRatio: 1, beadDetail: 1, glow: false, envSize: 256 },
};

export class Overlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    // Neutral tone mapping: built for accurate product colour.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = TUNING.EXPOSURE;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.tier = 2;
    this.tierLocked = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, TIERS[2].pixelRatio));

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 8000);
    this.camera.position.set(0, 0, 4000);

    this.smoother = new LandmarkSmoother(21, TUNING.SMOOTH_MIN_CUTOFF, TUNING.SMOOTH_BETA);
    this.worldSmoother = new LandmarkSmoother(21, TUNING.SMOOTH_MIN_CUTOFF, TUNING.SMOOTH_BETA);
    this.fitter = new FingerFitter();
    this.layoutKey = '';
    this.handVisible = false;
    this.lastMs = performance.now();
    this.envIntensity = TUNING.ENV_INTENSITY;
    this.envGain = 1;
    this.lightIntensity = 1;
    this.tint = [1, 1, 1];
    this.sync = false;
    this.lastHandMs = -Infinity;
    // Ring size is smoothed on its own, so it never jumps when the fit updates.
    this.sizeFilters = {};
    for (const name of [...Object.keys(FINGERS), 'bangle']) {
      this.sizeFilters[name] = new OneEuroFilter(...TUNING.SCALE_SMOOTH);
    }

    this.selection = { piece: 'ring', fingers: new Set(['ring']), styles: ['signature'], metal: 'yellow' };
    this.handAppearedAt = -Infinity;
    // Hand presence: hold through short tracking drops, then fade (see presence.js).
    this.presence = new Presence({ holdMs: TUNING.HOLD_MS, fadeOutMs: TUNING.FADE_OUT_MS, fadeInMs: TUNING.FADE_MS });
    this.presenceAlpha = 0;
    this.light = new LightEstimator();
    this.fitAdjust = 1;          // manual Fit control (bounded by TUNING.FIT_ADJUST)
    this.handedness = null;      // a lasting change suggests a different hand → refit
    this.handednessVotes = 0;    // consecutive frames reporting the other hand
    this.fitResets = 0;          // diagnostics: how often the fit was reset
    this.onFitReset = null;      // app hook: keeps the Fit slider in step with fitAdjust
    this.prevZ = {};             // last orientation per piece group (no-flip basis)
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      TUNING.SLIDE_DISTANCE = 0;
      TUNING.BANGLE_SLIDE = 0;
      TUNING.SWEEP_ANGLE = 0;      // no highlight sweep either
    }

    // --- Invisible "depth only" material: writes depth, draws no colour. -----
    // Anything of the jewellery behind these shapes (the back of a band, the far
    // side of a bangle) fails the depth test and disappears, so it looks worn.
    const occluderMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
    // A gently tapered finger: wider at the knuckle (bottom, −Y) than at the first joint (+Y).
    const cylinder = new THREE.CylinderGeometry(TUNING.FINGER_TAPER, 1, 1, 32, 1, false);
    const makeOccluder = () => {
      const m = new THREE.Mesh(cylinder, occluderMat);
      m.renderOrder = -1; // render before the jewellery
      m.visible = false;
      this.scene.add(m);
      return m;
    };
    this.shadowGeo = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true);

    // One ring stack + one finger occluder per finger; one bangle stack + wrist occluder.
    this.fingers = {};
    for (const name of Object.keys(FINGERS)) this.fingers[name] = { occluder: makeOccluder(), pieces: [] };
    this.bangles = [];
    this.wristOccluder = makeOccluder();
    this.rebuild();
  }

  async init() {
    await attachEnvironment(this.renderer, TIERS[this.tier].envSize, (env) => {
      const old = this.scene.environment;
      this.scene.environment = env;
      this.envGain = env.userData.gain ?? 1;
      this.scene.environmentIntensity = this.envIntensity * this.envGain * this.lightIntensity;
      if (old && old !== env) old.dispose();
    });
  }

  // ---------------------------------------------------------------------------
  // Quality: start at full quality; if the phone can't keep up, step down quietly.
  // ---------------------------------------------------------------------------
  /** Pins a tier (from `?quality=` in the link, for testing). */
  lockTier(tier) {
    this.tierLocked = true;
    this.applyTier(tier);
  }

  applyTier(tier) {
    this.tier = tier;
    const t = TIERS[tier];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, t.pixelRatio));
    this.layoutKey = '';            // forces a resize on the next frame
    setBandQuality(tier);
    this.allPieces().forEach((p) => p.setMaxDetail(t.beadDetail));
    if (!t.glow) this.disposeGlow();
  }

  /** One quality tier down (decided by app.js's QualityGovernor; never below 0, never when pinned). */
  stepDown() {
    if (this.tierLocked || this.tier === 0) return;
    this.applyTier(this.tier - 1);
  }

  // ---------------------------------------------------------------------------
  // Glow on the brightest glints
  // ---------------------------------------------------------------------------
  ensureGlow() {
    if (this.glow) return this.glow;
    const opts = { type: THREE.HalfFloatType, depthBuffer: true };
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const blur = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() }, uThreshold: { value: 0 } },
      vertexShader: QUAD_VERTEX, fragmentShader: BLUR_FRAGMENT, depthTest: false, depthWrite: false,
    });
    const composite = new THREE.ShaderMaterial({
      uniforms: { tGlow: { value: null }, uStrength: { value: TUNING.GLOW } },
      vertexShader: QUAD_VERTEX, fragmentShader: GLOW_FRAGMENT,
      transparent: true, depthTest: false, depthWrite: false,
      // Adds light to the colour; leaves the canvas transparency alone.
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur);
    quad.frustumCulled = false;
    const quadScene = new THREE.Scene();
    quadScene.add(quad);
    this.glow = {
      scene: new THREE.WebGLRenderTarget(1, 1, opts),
      a: new THREE.WebGLRenderTarget(1, 1, { ...opts, depthBuffer: false }),
      b: new THREE.WebGLRenderTarget(1, 1, { ...opts, depthBuffer: false }),
      blur, composite, quad, quadScene, quadCamera, w: 0, h: 0,
    };
    return this.glow;
  }

  disposeGlow() {
    if (!this.glow) return;
    const g = this.glow;
    [g.scene, g.a, g.b, g.blur, g.composite, g.quad.geometry].forEach((x) => x.dispose());
    this.glow = null;
  }

  renderGlow() {
    const g = this.ensureGlow();
    const r = this.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(1, Math.round(size.x / 3)), h = Math.max(1, Math.round(size.y / 3)); // fine halo
    if (w !== g.w || h !== g.h) {
      [g.scene, g.a, g.b].forEach((t) => t.setSize(w, h));
      g.w = w; g.h = h;
    }
    // 1. The jewellery alone (no camera picture), in HDR.
    const bgVisible = this.bg ? this.bg.visible : false;
    if (this.bg) this.bg.visible = false;
    r.setRenderTarget(g.scene);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.scene, this.camera);
    if (this.bg) this.bg.visible = bgVisible;
    // 2. Keep only the brightest glints and blur them (two passes).
    g.quad.material = g.blur;
    g.blur.uniforms.tSrc.value = g.scene.texture;
    g.blur.uniforms.uDir.value.set(1 / w, 0);
    g.blur.uniforms.uThreshold.value = TUNING.GLOW_THRESHOLD;
    r.setRenderTarget(g.a);
    r.render(g.quadScene, g.quadCamera);
    g.blur.uniforms.tSrc.value = g.a.texture;
    g.blur.uniforms.uDir.value.set(0, 1 / h);
    g.blur.uniforms.uThreshold.value = 0;
    r.setRenderTarget(g.b);
    r.render(g.quadScene, g.quadCamera);
    // 3. Add the halo on top of the finished picture.
    r.setRenderTarget(null);
    g.quad.material = g.composite;
    g.composite.uniforms.tGlow.value = g.b.texture;
    g.composite.uniforms.uStrength.value = TUNING.GLOW;
    const autoClear = r.autoClear;
    r.autoClear = false;
    r.render(g.quadScene, g.quadCamera);
    r.autoClear = autoClear;
  }

  // ---------------------------------------------------------------------------
  // Camera picture inside the 3D canvas (SYNC_VIDEO)
  // ---------------------------------------------------------------------------
  /** Prepares a full-screen plane that shows the video frame behind the jewellery. */
  attachVideo(video) {
    if (this.bg) return;
    // VideoTexture sizes itself from the video's real frame size. We still flag an
    // upload ourselves right before each render, so picture and jewellery always
    // come from the very same camera frame.
    const tex = new THREE.VideoTexture(video);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    this.videoTexture = tex;
    this.video = video;
    this.bg = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.bg.renderOrder = -10; // first of all
    this.bg.position.z = -3500;
    this.bg.visible = false;
    this.scene.add(this.bg);
  }

  /** Switches the synced camera picture on or off (off = the plain <video> shows through). */
  setSync(on) {
    this.sync = !!(on && TUNING.SYNC_VIDEO && this.bg);
    if (this.bg) this.bg.visible = this.sync;
  }

  // ---------------------------------------------------------------------------
  // Pieces
  // ---------------------------------------------------------------------------
  /** (Re)creates all ring and bangle pieces for the selected designs and metal. */
  rebuild() {
    const { styles, metal } = this.selection;
    const drop = (p) => { this.scene.remove(p.group); p.dispose(); };

    Object.values(this.fingers).forEach((slot) => {
      slot.pieces.forEach(drop);
      slot.pieces = styles.map((style, si) => {
        const p = createPiece('ring', style, metalAt(metal, si)); // Mix restarts per finger
        this.addContactShadow(p);
        return this.adopt(p);
      });
    });
    this.bangles.forEach(drop);
    this.bangles = styles.map((style, si) =>
      this.adopt(createPiece('bangle', style, metalAt(metal, si), { oval: TUNING.BRACELET_OVAL })));
  }

  adopt(piece) {
    piece.alpha = 0;
    piece.setOpacity(0);
    piece.setTint(this.tint);
    piece.setMaxDetail(TIERS[this.tier ?? 2].beadDetail);
    this.scene.add(piece.group);
    return piece;
  }

  allPieces() {
    return [...Object.values(this.fingers).flatMap((s) => s.pieces), ...this.bangles];
  }

  /** Adds a soft shadow band on the finger under a ring (child of the ring, so it follows it). */
  addContactShadow(piece) {
    if (!TUNING.CONTACT_SHADOW) return;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 } },
      vertexShader: SHADOW_VERTEX,
      fragmentShader: SHADOW_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.shadowGeo, mat);
    const r = 1 / TUNING.RING_FIT; // = finger surface, in ring units
    mesh.scale.set(r, piece.width * TUNING.SHADOW_SPREAD, r);
    piece.group.add(mesh);
    const setOpacity = piece.setOpacity;
    const dispose = piece.dispose;
    piece.setOpacity = (a) => { setOpacity(a); mat.uniforms.uOpacity.value = a * TUNING.CONTACT_SHADOW; };
    piece.dispose = () => { dispose(); mat.dispose(); };
  }

  setSelection({ piece, fingers, styles, metal }) {
    if (piece) this.selection.piece = piece;
    if (fingers) this.selection.fingers = new Set(fingers);
    const stylesChanged = styles && styles.join() !== this.selection.styles.join();
    const metalChanged = metal && metal !== this.selection.metal;
    if (stylesChanged) this.selection.styles = [...styles];
    if (metalChanged) {
      const wasMix = this.selection.metal === 'mix';
      this.selection.metal = metal;
      if (!stylesChanged && !wasMix && metal !== 'mix') {
        // Simple recolour: no need to rebuild (keeps pieces visible).
        this.allPieces().forEach((p) => p.setMetal(metal));
        return;
      }
    }
    if (stylesChanged || metalChanged) this.rebuild();
  }

  // ---------------------------------------------------------------------------
  // Geometry helpers
  // ---------------------------------------------------------------------------
  /** Recomputes the video→screen mapping. Cheap; called every frame. */
  layout(video, mirror) {
    const W = this.canvas.clientWidth || window.innerWidth;
    const H = this.canvas.clientHeight || window.innerHeight;
    const vw = video.videoWidth || W;
    const vh = video.videoHeight || H;
    const key = layoutKey(W, H, vw, vh, mirror);
    if (key !== this.layoutKey) {
      // Screen rotated, window resized or camera switched: rebuild the mapping
      // and forget smoothed positions (they were in the old coordinates).
      this.layoutKey = key;
      this.renderer.setSize(W, H, false);
      Object.values(this.sizeFilters || {}).forEach((f) => f.reset());
      Object.assign(this.camera, { left: -W / 2, right: W / 2, top: H / 2, bottom: -H / 2 });
      this.camera.updateProjectionMatrix();
      this.smoother.reset();
      this.worldSmoother.reset();
      this.prevZ = {};
    }
    this.map = { ...coverLayout(W, H, vw, vh), mirror }; // the one cover mapping (mapping.js)
    const { dw, dh } = this.map;
    if (this.bg) {
      // The synced camera picture uses exactly the same cover-fit as the <video>.
      this.bg.scale.set(dw * (mirror ? -1 : 1), dh, 1);
      this.bg.position.set((W - dw) / 2 + dw / 2 - W / 2, H / 2 - ((H - dh) / 2 + dh / 2), -3500);
    }
  }

  /** Normalized MediaPipe landmark → world point (pixels, origin at screen centre, y up). */
  toWorld(lm) {
    return normToScene(this.map, lm, this.map.mirror, TUNING.Z_SCALE);
  }

  /** Video pixel → screen pixel (for the ?debug drawing). */
  videoToScreen(x, y) {
    return videoToScreen(this.map, x, y, this.map.mirror);
  }

  /**
   * Direction from landmark i to j. x/y come from the image (exactly what you see);
   * with WORLD_TILT, the tilt towards/away from the camera comes from MediaPipe's 3D
   * hand model, which is more reliable than the image depth estimate.
   */
  direction(i, j, P, Wl, out) {
    out.subVectors(P[j], P[i]);
    if (Wl) {
      const w = tmpW.subVectors(Wl[j], Wl[i]);
      const wxy = Math.hypot(w.x, w.y);
      if (wxy > 1e-6) out.z = clamp(w.z / wxy, -4, 4) * Math.hypot(out.x, out.y);
    }
    return out;
  }

  /**
   * Builds a rotation whose Y axis follows `axis` and whose Z axis leans towards
   * `normalHint` (the palm normal), so pieces turn naturally with the hand.
   */
  basis(axis, normalHint, outQuat, key) {
    // mapping.js orientBasis: stable when degenerate, never flips frame to frame.
    const b = orientBasis([axis.x, axis.y, axis.z], [normalHint.x, normalHint.y, normalHint.z], this.prevZ[key]);
    if (!b) return outQuat;
    this.prevZ[key] = b.z;
    tmpX.fromArray(b.x); tmpY.fromArray(b.y); tmpZ.fromArray(b.z);
    tmpM.makeBasis(tmpX, tmpY, tmpZ);
    return outQuat.setFromRotationMatrix(tmpM);
  }

  /** Fades a piece in while wanted; hides it at once when not. */
  fade(piece, wanted, step) {
    piece.alpha = wanted ? Math.min(1, piece.alpha + step) : 0;
    piece.setOpacity(easeOut(piece.alpha) * this.presenceAlpha);
  }

  /** Manual Fit control: ×0.9 … ×1.1 of the measured size. */
  setFitAdjust(k) {
    this.fitAdjust = clamp(k, ...TUNING.FIT_ADJUST);
  }

  /** Forget everything learned about the current hand (new guest, other hand, Reset look). */
  resetFit({ manual = true } = {}) {
    this.fitResets++;
    this.fitter.reset();
    this.light.reset();
    Object.values(this.sizeFilters).forEach((f) => f.reset());
    if (manual) this.fitAdjust = 1;
    this.onFitReset?.();
  }

  // ---------------------------------------------------------------------------
  // Per-frame update
  // ---------------------------------------------------------------------------
  /**
   * Called once per video frame with the detection result ({ landmarks, world }) or null.
   */
  update(hand, video, mirror, nowMs) {
    const dt = Math.min(nowMs - this.lastMs, 100);
    this.lastMs = nowMs;
    this.layout(video, mirror);
    const t = nowMs / 1000;

    for (const p of this.allPieces()) p.tick(dt); // metal blends

    // Presence: hold through short drops, fade out after, fade back in (presence.js).
    const pres = this.presence.update(!!hand, nowMs);
    this.presenceAlpha = easeOut(pres.alpha);
    if (pres.appeared) {
      // The hand has (re)appeared: the jewellery fades in with a highlight sweep.
      this.handAppearedAt = nowMs;
      this.sweepStart = nowMs;
    }
    if (pres.gone) {
      // Gone for good: forget smoothed positions; start fresh next time.
      this.smoother.reset();
      this.worldSmoother.reset();
      Object.values(this.sizeFilters).forEach((f) => f.reset());
      this.prevZ = {};
    }
    this.handVisible = pres.state !== 'hidden';
    if (!hand) {
      if (TUNING.AUTO_FIT) this.fitter.update(video, null, [], nowMs);
      this.applyLight(nowMs, false);
      if (pres.state === 'hidden') this.hideAll();
      else for (const p of this.allPieces()) p.setOpacity(easeOut(p.alpha) * this.presenceAlpha); // hold / fade in place
      return;
    }
    this.lastHandMs = nowMs;
    // A different hand: MediaPipe reports the other handedness for 8 frames in a row (a
    // single flicker on an edge-on pose doesn't count). The automatic fit is measured
    // again; the guest's manual Fit setting is kept (only Reset fit / Reset look clear it).
    if (hand.handedness) {
      if (!this.handedness) this.handedness = hand.handedness;
      else if (hand.handedness !== this.handedness) {
        if (++this.handednessVotes >= 8) {
          this.handedness = hand.handedness;
          this.handednessVotes = 0;
          this.resetFit({ manual: false });
        }
      } else this.handednessVotes = 0;
    }

    // ---- Smoothed landmarks (screen pixels) ------------------------------------
    const raw = hand.landmarks.map((lm) => this.toWorld(lm));
    const rawScale = Math.max(xyLen(raw[5], raw[17]), 30);
    const P = this.smoother
      .apply(raw, t, TUNING.SMOOTH_PER_HAND ? rawScale : 1)
      .map((p) => toV(p));
    this.lastPoints = P; // read-only reference for diagnostics/tests (scene px)
    this.lastRaw = hand.landmarks; // MediaPipe's normalised landmarks for this frame (tests)

    // ---- 3D hand model (metres), turned into our axes and mirrored like the video ----
    let Wl = null;
    if (TUNING.WORLD_TILT && hand.world) {
      const conv = hand.world.map((w) => worldToScene(w, mirror));
      const unit = Math.max(Math.hypot(conv[5].x - conv[17].x, conv[5].y - conv[17].y, conv[5].z - conv[17].z), 0.02);
      Wl = this.worldSmoother.apply(conv, t, unit).map((p) => toV(p));
    }

    // ---- Hand scale --------------------------------------------------------------
    // With the 3D model we undo foreshortening: on-screen length ÷ the share of the
    // true length that lies flat to the camera. Rings keep their size as the hand turns.
    let knuckle, handLen;
    if (Wl) {
      const flat = (i, j) => {
        const w = tmpW.subVectors(Wl[j], Wl[i]);
        const l = w.length();
        return l > 1e-6 ? Math.max(Math.hypot(w.x, w.y) / l, 0.35) : 1;
      };
      knuckle = xyLen(P[5], P[17]) / flat(5, 17);
      handLen = xyLen(P[WRIST], P[MIDDLE_MCP]) / flat(WRIST, MIDDLE_MCP);
    } else {
      knuckle = P[5].distanceTo(P[17]);
      handLen = P[WRIST].distanceTo(P[MIDDLE_MCP]);
    }
    const scale = Math.max(knuckle, handLen * TUNING.HAND_LENGTH_TO_SCALE);

    // Palm normal (direction the back/front of the hand faces).
    const src = Wl || P;
    const palmNormal = v().crossVectors(tmpA.subVectors(src[5], src[WRIST]), tmpB.subVectors(src[17], src[WRIST]));

    const showRings = this.selection.piece !== 'bracelet';
    const showBangle = this.selection.piece !== 'ring';
    const fadeStep = dt / TUNING.FADE_MS;

    // Light in motion. The jewellery turns with the hand, so its reflections already
    // glide as the hand rotates. A real lens also sees an object from a slightly
    // different angle as it moves across the frame; turning the studio reflections by
    // that same angle (focal length of a phone's main camera) makes highlights travel
    // across the beads as the hand moves, too. Landmarks are smoothed, so this is smooth.
    // Plus the appearance sweep: the studio turns by SWEEP_ANGLE and eases back, so a
    // highlight glides across the gold as it appears.
    {
      const f = 0.75 * Math.max(this.map.dw, this.map.dh);
      const hc = P[MIDDLE_MCP];
      const k = TUNING.REFLECTION_PARALLAX;
      const st = (nowMs - (this.sweepStart ?? -Infinity)) / TUNING.SWEEP_MS;
      const sweep = st < 1 ? TUNING.SWEEP_ANGLE * Math.pow(1 - st, 3) : 0;
      this.scene.environmentRotation.set(Math.atan(hc.y / f) * k, -Math.atan(hc.x / f) * k + sweep, 0);
    }
    const q = new THREE.Quaternion();
    const axis = v();
    const sx = mirror ? -1 : 1;

    // ---- Auto-fit: measure the ringed fingers in the image (about 10×/s) ---------
    if (TUNING.AUTO_FIT) {
      const jobs = showRings
        ? [...this.selection.fingers].map((name) => ({
            name,
            mcp: FINGERS[name][0],
            pip: FINGERS[name][1],
            halfWidthPx: (scale * TUNING.FINGER_WIDTH[name]) / 2 / this.map.s, // screen px → video px
          }))
        : [];
      if (this.fitter.update(video, hand.landmarks, jobs, nowMs, TUNING.AUTO_FIT_INTERVAL_MS)) this.applyLight(nowMs, true);
    }

    // ---- Ring stacks ----------------------------------------------------------
    for (const [name, [mcp, pip]] of Object.entries(FINGERS)) {
      const { pieces, occluder } = this.fingers[name];
      const wanted = showRings && this.selection.fingers.has(name);

      const seg = this.direction(mcp, pip, P, Wl, tmpC);
      const segLen = seg.length();
      axis.copy(seg).normalize();
      this.basis(seg, palmNormal, q, name);

      const modelR = (scale * TUNING.FINGER_WIDTH[name]) / 2;
      const fit = TUNING.AUTO_FIT ? this.fitter.get(name) : { ratio: 1, offset: 0 };
      // Size smoothed on its own (speed measured relative to the size itself).
      const fingerR = this.sizeFilters[name].filter(modelR * fit.ratio * this.fitAdjust, t, modelR);
      const ringScale = fingerR * TUNING.RING_FIT;

      // Centre of the stack: 40% of the way from knuckle to joint, nudged sideways to
      // the finger's measured centre. (The fitter's perpendicular, mapped to screen axes.)
      const centre = v().copy(P[mcp]).addScaledVector(seg, TUNING.RING_POSITION);
      if (fit.offset) {
        const lenXY = Math.hypot(seg.x, seg.y) || 1;
        tmpN.set((sx * seg.y) / lenXY, (-sx * seg.x) / lenXY, 0);
        centre.addScaledVector(tmpN, fit.offset * modelR);
      }

      const { offsets } = stackOffsets(pieces.map((p) => p.width * ringScale), TUNING.STACK_GAP * fingerR);
      pieces.forEach((piece, i) => {
        // Added while the hand is in view (finger or design tapped): slide on from the
        // fingertip side and settle. On first appearance the ring simply fades in.
        if (wanted && !piece.wantedBefore && nowMs - this.handAppearedAt > 150) {
          piece.slide = 0;
          this.sweepStart = nowMs;
        }
        piece.wantedBefore = wanted;
        piece.slide = Math.min(1, (piece.slide ?? 1) + dt / TUNING.SLIDE_MS);
        const lift = Math.pow(1 - piece.slide, 3) * TUNING.SLIDE_DISTANCE * segLen;
        piece.group.position.copy(centre).addScaledVector(axis, offsets[i] + lift);
        piece.group.quaternion.copy(q);
        piece.group.scale.setScalar(ringScale);
        if (wanted) piece.setDetail(piece.beadRadius * ringScale); // bead radius on screen, px
        this.fade(piece, wanted, fadeStep);
      });

      // Finger occluder: a tapered cylinder along the finger segment, through the same
      // centre line. Where a ring is worn, the finger fills it exactly (as a real finger
      // does), so no part of the band's far side can peek out past the finger's edges.
      const [a, b] = TUNING.FINGER_OCCLUDER_RANGE;
      occluder.visible = showRings && (wanted || TUNING.OCCLUDE_ALL_FINGERS);
      occluder.position.copy(centre).addScaledVector(seg, (a + b) / 2 - TUNING.RING_POSITION);
      occluder.quaternion.copy(q);
      const along = (TUNING.RING_POSITION - a) / (b - a);          // ring's place on the cylinder, 0..1
      const taperAtRing = 1 + (TUNING.FINGER_TAPER - 1) * along;
      const r = wanted
        ? (ringScale * TUNING.FINGER_FILL) / taperAtRing             // the finger fills the ring, at the ring
        : fingerR * TUNING.FINGER_OCCLUDER_FIT;
      occluder.scale.set(r, Math.max(segLen * (b - a), 1), r);
    }

    // ---- Bangle stack -----------------------------------------------------------
    const dir = this.direction(WRIST, MIDDLE_MCP, P, Wl, tmpC).normalize();
    this.basis(dir, palmNormal, q, 'bangle');
    // Bracelet size and placement are visual estimates (no wrist measurement).
    const br = this.sizeFilters.bangle.filter(scale * TUNING.BRACELET_RADIUS * this.fitAdjust, t, scale * TUNING.BRACELET_RADIUS);
    // The first bangle sits at BRACELET_POSITION; the rest stack up the arm.
    const widths = this.bangles.map((p) => p.width * br);
    const { offsets, total } = stackOffsets(widths, TUNING.BANGLE_GAP * br);
    const first = v().copy(P[WRIST]).addScaledVector(dir, -handLen * TUNING.BRACELET_POSITION);
    this.bangles.forEach((piece, i) => {
      if (showBangle && !piece.wantedBefore && nowMs - this.handAppearedAt > 150) {
        piece.slide = 0;
        this.sweepStart = nowMs;
      }
      piece.wantedBefore = showBangle;
      piece.slide = Math.min(1, (piece.slide ?? 1) + dt / TUNING.SLIDE_MS);
      const lift = Math.pow(1 - piece.slide, 3) * TUNING.BANGLE_SLIDE * handLen; // from the hand side
      const along = offsets[i] - offsets[0]; // 0 for the first, growing up the arm
      piece.group.position.copy(first).addScaledVector(dir, lift - along);
      piece.group.quaternion.copy(q);
      piece.group.scale.setScalar(br); // uniform: the oval is built into the bangle, beads stay round
      if (showBangle) piece.setDetail(piece.beadRadius * br);
      this.fade(piece, showBangle, fadeStep);
    });

    this.wristOccluder.visible = showBangle;
    this.wristOccluder.quaternion.copy(q);
    const middle = (offsets[offsets.length - 1] - offsets[0]) / 2; // centre of the stack
    this.wristOccluder.position.copy(first).addScaledVector(dir, -middle);
    this.wristOccluder.scale.set(scale * TUNING.WRIST_HALF_WIDTH, handLen * 0.9 + total, scale * TUNING.WRIST_HALF_DEPTH);
  }

  /**
   * Room light → gold brightness and colour (LIGHT_MATCH). Conservative and gated
   * (light.js): uses the crop's overall exposure and colour cast, never a skin colour,
   * and eases back to neutral without confident readings.
   */
  applyLight(nowMs, fresh) {
    if (!TUNING.LIGHT_MATCH) return;
    const { intensity, tint } = this.light.update(fresh ? this.fitter.lightReading : null, nowMs);
    this.lightIntensity = intensity;
    this.scene.environmentIntensity = this.envIntensity * this.envGain * intensity;
    if (tint.some((c, i) => Math.abs(c - this.tint[i]) > 0.004)) {
      this.tint = [...tint];
      this.allPieces().forEach((p) => p.setTint(this.tint));
    }
  }

  hideAll() {
    for (const { pieces, occluder } of Object.values(this.fingers)) {
      pieces.forEach((p) => this.fade(p, false, 0));
      occluder.visible = false;
    }
    this.bangles.forEach((p) => this.fade(p, false, 0));
    this.wristOccluder.visible = false;
  }

  render() {
    if (this.sync && this.video && this.video.readyState >= 2) this.videoTexture.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    if (TUNING.GLOW > 0 && TIERS[this.tier].glow && this.handVisible) this.renderGlow();
  }

  /** Blank canvas (used when leaving the try-on, so no old frame flashes on return). */
  clear() {
    this.hideAll();
    this.presence.reset();
    this.presenceAlpha = 0;
    this.handVisible = false;
    this.smoother.reset();
    this.worldSmoother.reset();
    this.prevZ = {};
    this.setSync(false);
    this.renderer.clear();
  }
}
