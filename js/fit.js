// Auto-fit: measures each ringed finger's real width and centre in the camera image,
// and reads the room's light from the surroundings (never from the hand) so the gold
// can match the scene (see readSurroundings and light.js).
//
// How it works (about 10 times a second, entirely on the device):
//  1. Copy a small, downscaled crop of the current video frame around the hand.
//  2. For each ringed finger, scan across the finger near the ring position.
//     The finger's own colour is the reference; walking outwards, the finger's
//     edge is where the colour clearly changes (background or the gap between fingers).
//  3. Compare the measured width with the model's estimate. The ratio (and the small
//     sideways offset of the finger's true centre) is smoothed over time and used by
//     the overlay, so rings hug *your* finger rather than an average one.
// Measurements that look unreliable (low contrast, implausible width) are ignored,
// and corrections are clamped, so a bad frame can never make a ring jump.

const CROP_MAX = 220;            // crop is downscaled so its longest side is at most this
const SCAN_T = 0.6;              // where to measure along the finger (0 = knuckle, 1 = first joint)
const SAMPLES = 81;              // samples across the finger
const SCAN_HALF = 2.1;           // scan ± this many expected half-widths
const MIN_CONTRAST = 16;         // minimum colour step (×3 per sample) to accept an edge
const RATIO_LIMITS = [0.82, 1.2]; // never correct the width by more than this
const OFFSET_LIMIT = 0.25;       // never shift the centre by more than this × half-width
const HISTORY = 7;               // median over this many accepted measurements
const RESET_AFTER_MS = 1500;     // forget the fit when the hand is gone this long (new person)

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export class FingerFitter {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.fingers = {};           // name -> { ratio, offset, ratios[], offsets[] }
    this.lightReading = null; // { meanRGB, clipped } of the latest crop, for light.js
    this.lastRun = 0;
    this.lastSeen = 0;
    this.debug = [];             // scan lines and edges for ?debug drawing (normalized video coords)
  }

  reset() {
    this.fingers = {};
    this.lightReading = null; // { meanRGB, clipped } of the latest crop, for light.js
  }

  /** Current correction for a finger: width ratio and centre offset (× half-width). */
  get(name) {
    const f = this.fingers[name];
    return f ? { ratio: f.ratio, offset: f.offset, samples: f.ratios.length } : { ratio: 1, offset: 0, samples: 0 };
  }

  /**
   * @param video      the <video> element (current frame)
   * @param landmarks  raw normalized landmarks for this frame, or null
   * @param jobs       [{ name, mcp, pip, halfWidthPx }] fingers to measure; halfWidthPx = model
   *                   estimate of the finger's half-width in *video* pixels
   * @param nowMs      timestamp
   * @param interval   minimum ms between measurements
   */
  update(video, landmarks, jobs, nowMs, interval = 100) {
    if (!landmarks) {
      if (nowMs - this.lastSeen > RESET_AFTER_MS) this.reset();
      return false;
    }
    this.lastSeen = nowMs;
    if (nowMs - this.lastRun < interval || !video.videoWidth) return false;
    this.lastRun = nowMs;

    const vw = video.videoWidth, vh = video.videoHeight;
    const px = landmarks.map((p) => ({ x: p.x * vw, y: p.y * vh }));

    // ---- 1. Crop around the hand -------------------------------------------
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of px) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const pad = 0.18 * Math.max(x1 - x0, y1 - y0);
    x0 = clamp(Math.floor(x0 - pad), 0, vw - 1); y0 = clamp(Math.floor(y0 - pad), 0, vh - 1);
    x1 = clamp(Math.ceil(x1 + pad), x0 + 1, vw); y1 = clamp(Math.ceil(y1 + pad), y0 + 1, vh);
    const bw = x1 - x0, bh = y1 - y0;
    const k = Math.min(1, CROP_MAX / Math.max(bw, bh));
    const cw = Math.max(8, Math.round(bw * k)), ch = Math.max(8, Math.round(bh * k));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    let data;
    try {
      this.ctx.drawImage(video, x0, y0, bw, bh, 0, 0, cw, ch);
      data = this.ctx.getImageData(0, 0, cw, ch).data;
    } catch {
      return false; // frame not ready, or the browser refused the read
    }

    // Colour at a video-pixel position (nearest pixel in the crop), as [r, g, b].
    const colour = (vx, vy) => {
      const cx = clamp(Math.round((vx - x0) * k), 0, cw - 1);
      const cy = clamp(Math.round((vy - y0) * k), 0, ch - 1);
      const i = (cy * cw + cx) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    };

    // ---- 2. Measure each finger -------------------------------------------
    this.debug = [];
    for (const job of jobs) {
      const a = px[job.mcp], b = px[job.pip];
      let dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 4 || job.halfWidthPx < 2) continue;
      dx /= len; dy /= len;
      const nx = -dy, ny = dx;           // perpendicular to the finger (video space)
      const w0 = job.halfWidthPx;
      const cx = a.x + (b.x - a.x) * SCAN_T, cy = a.y + (b.y - a.y) * SCAN_T;

      // Average three parallel scan lines to reduce noise.
      const profile = [];
      for (let i = 0; i < SAMPLES; i++) {
        const s = (i / (SAMPLES - 1) * 2 - 1) * SCAN_HALF * w0;
        let r = 0, g = 0, bl = 0;
        for (const u of [-0.35 * w0, 0, 0.35 * w0]) {
          const c = colour(cx + nx * s + dx * u, cy + ny * s + dy * u);
          r += c[0]; g += c[1]; bl += c[2];
        }
        profile.push([r / 3, g / 3, bl / 3, s]);
      }

      // Colour profile in a brightness/colour space, lightly smoothed. Colour (chroma)
      // counts more than brightness, because shading changes mostly brightness.
      const ycc = profile.map(([r, g, bl]) => [
        0.299 * r + 0.587 * g + 0.114 * bl,
        1.5 * (-0.169 * r - 0.331 * g + 0.5 * bl),
        1.5 * (0.5 * r - 0.419 * g - 0.081 * bl),
      ]);
      const sm = ycc.map((_, i) => {
        const a2 = ycc[Math.max(0, i - 1)], b2 = ycc[i], c2 = ycc[Math.min(ycc.length - 1, i + 1)];
        return [0, 1, 2].map((ch2) => (a2[ch2] + 2 * b2[ch2] + c2[ch2]) / 4);
      });

      // Edge strength = how sharply the colour changes at each sample. Gradual shading
      // across the round finger gives small values; a real edge (finger against the
      // background, or the crease between touching fingers) gives a sharp peak.
      const grad = sm.map((_, i) => {
        if (i === 0 || i === SAMPLES - 1) return 0;
        const a2 = sm[i - 1], c2 = sm[i + 1];
        return Math.hypot(c2[0] - a2[0], c2[1] - a2[1], c2[2] - a2[2]) / 2;
      });
      const mid = (SAMPLES - 1) / 2;
      const step = (SAMPLES - 1) / (2 * SCAN_HALF);          // samples per half-width
      const noise = median(grad.slice(Math.round(mid - 0.45 * step), Math.round(mid + 0.45 * step) + 1));

      const edge = (dir) => {
        // Search the plausible band (0.55–1.5 half-widths). The finger's own edge is the
        // first strong peak walking outwards (a second peak further out is the neighbour).
        const from = Math.round(mid + dir * 0.55 * step);
        const to = Math.round(mid + dir * 1.5 * step);
        const idx = [];
        for (let i = from; dir > 0 ? i <= to : i >= to; i += dir) idx.push(i);
        const peak = Math.max(...idx.map((i) => grad[i]));
        if (peak < Math.max(MIN_CONTRAST / 3, 3 * noise)) return null;
        for (const i of idx) {
          if (grad[i] >= 0.6 * peak && grad[i] >= grad[i - 1] && grad[i] >= grad[i + 1]) {
            // Sub-sample accuracy: fit a parabola through the peak and its neighbours.
            const den = grad[i - 1] - 2 * grad[i] + grad[i + 1];
            const delta = den < 0 ? clamp((0.5 * (grad[i - 1] - grad[i + 1])) / den, -0.5, 0.5) : 0;
            return Math.abs((i + delta - mid) / step) * w0;
          }
        }
        return null;
      };
      const right = edge(1), left = edge(-1);
      const dbg = { name: job.name, cx, cy, nx, ny, w0, left, right, vw, vh };
      this.debug.push(dbg);
      if (right === null || left === null) continue;

      const ratio = (left + right) / (2 * w0);
      if (ratio < 0.6 || ratio > 1.6) continue; // implausible: probably merged with a neighbour
      const offset = (right - left) / 2 / w0;   // + = true centre lies towards +perpendicular
      dbg.accepted = true;

      const f = this.fingers[job.name] || (this.fingers[job.name] = { ratio: 1, offset: 0, ratios: [], offsets: [] });
      f.ratios.push(ratio); f.offsets.push(offset);
      if (f.ratios.length > HISTORY) { f.ratios.shift(); f.offsets.shift(); }
      // Robust: median of recent measurements, then ease towards it.
      const ease = f.ratios.length < 3 ? 0.5 : 0.3;
      f.ratio += (clamp(median(f.ratios), ...RATIO_LIMITS) - f.ratio) * ease;
      f.offset += (clamp(median(f.offsets), -OFFSET_LIMIT, OFFSET_LIMIT) - f.offset) * ease;
    }

    // ---- 3. Room light reading ---------------------------------------------
    // The whole camera frame at very low resolution, *excluding the hand*, so the
    // reading never depends on skin tone: the average colour of the surroundings and
    // how much of them is clipped. light.js turns it into a conservative, smoothed,
    // confidence-gated estimate. If the hand fills the frame, there is no reading.
    this.lightReading = this.readSurroundings(video, x0, y0, x1, y1);
    return true;
  }

  /** Mean colour and clipped share of the frame outside the hand box (video px). */
  readSurroundings(video, hx0, hy0, hx1, hy1) {
    const vw = video.videoWidth, vh = video.videoHeight;
    const LW = 64, LH = Math.max(8, Math.round((64 * vh) / vw));
    if (!this.lightCanvas) {
      this.lightCanvas = document.createElement('canvas');
      this.lightCtx = this.lightCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (this.lightCanvas.width !== LW || this.lightCanvas.height !== LH) { this.lightCanvas.width = LW; this.lightCanvas.height = LH; }
    let data;
    try {
      this.lightCtx.drawImage(video, 0, 0, LW, LH);
      data = this.lightCtx.getImageData(0, 0, LW, LH).data;
    } catch {
      return null;
    }
    const kx = LW / vw, ky = LH / vh;
    const bx0 = Math.floor(hx0 * kx) - 1, by0 = Math.floor(hy0 * ky) - 1;
    const bx1 = Math.ceil(hx1 * kx) + 1, by1 = Math.ceil(hy1 * ky) + 1;
    let R = 0, G = 0, B = 0, n = 0, clipped = 0;
    for (let y = 0; y < LH; y++) {
      for (let x = 0; x < LW; x++) {
        if (x >= bx0 && x <= bx1 && y >= by0 && y <= by1) continue; // the hand: skipped
        const i = (y * LW + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        R += r; G += g; B += b; n++;
        if (Math.max(r, g, b) >= 250 || Math.max(r, g, b) <= 5) clipped++;
      }
    }
    if (n < LW * LH * 0.2) return null;   // the hand fills the frame: nothing to read
    return { meanRGB: [R / n, G / n, B / n], clipped: clipped / n };
  }
}
