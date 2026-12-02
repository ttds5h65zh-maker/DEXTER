// Frame bookkeeping (SPEC.md §6): increasing frame IDs, at most one inference in flight,
// and separate rolling metrics. Pure; unit-tested with a fake clock.

/**
 * Gate for processing camera frames. begin() returns a frame ticket or null if an
 * inference is still in flight (that frame is skipped, never queued).
 */
export class FrameGate {
  constructor() {
    this.nextId = 1;
    this.lastT = -Infinity;
    this.busy = null;
    this.skipped = 0;
  }

  begin(t, session, layout) {
    if (this.busy) { this.skipped++; return null; }
    const ts = Math.max(t, this.lastT + 1e-3);     // strictly increasing timestamps
    this.lastT = ts;
    this.busy = { id: this.nextId++, t: ts, session, layout };
    return this.busy;
  }

  end(frame) {
    if (this.busy && frame && this.busy.id === frame.id) this.busy = null;
  }

  /** True if a result belongs to the current session and layout (otherwise drop it). */
  static fresh(frame, session, layout) {
    return !!frame && frame.session === session && frame.layout === layout;
  }
}

/**
 * Rolling-window rates and durations, measured separately:
 *  camera     frames the camera delivered (from requestVideoFrameCallback metadata)
 *  tracking   inferences that completed
 *  render     frames rendered to the screen
 *  inference  ms per inference
 *  poseAge    ms from the frame's presentation to the end of rendering its pose
 */
export class Metrics {
  constructor(windowMs = 2000) {
    this.windowMs = windowMs;
    this.events = { camera: [], tracking: [], render: [] };
    this.samples = { inference: [], poseAge: [] };
  }

  mark(kind, t) { this.events[kind].push(t); this.trim(t); }
  sample(kind, t, value) { this.samples[kind].push([t, value]); this.trim(t); }

  trim(now) {
    const min = now - this.windowMs;
    for (const k in this.events) while (this.events[k].length && this.events[k][0] < min) this.events[k].shift();
    for (const k in this.samples) while (this.samples[k].length && this.samples[k][0][0] < min) this.samples[k].shift();
  }

  rate(kind, now) {
    this.trim(now);
    const e = this.events[kind];
    if (e.length < 2) return 0;
    return ((e.length - 1) * 1000) / Math.max(e[e.length - 1] - e[0], 1);
  }

  mean(kind, now) {
    this.trim(now);
    const s = this.samples[kind];
    return s.length ? s.reduce((a, [, v]) => a + v, 0) / s.length : 0;
  }

  snapshot(now) {
    return {
      cameraFps: this.rate('camera', now),
      trackingHz: this.rate('tracking', now),
      renderFps: this.rate('render', now),
      inferenceMs: this.mean('inference', now),
      poseAgeMs: this.mean('poseAge', now),
    };
  }
}

/**
 * Quality governor (SPEC.md §7): steps the quality tier down only when the phone can't
 * keep up with its camera, i.e. it renders clearly fewer frames than the camera delivers
 * (render < 80% of camera fps) for 3 s, after a 4 s warm-up. Comparing against the
 * camera's own rate means a camera that slows down in low light is not mistaken for a
 * slow phone, and the long first frame (model just loaded) is ignored.
 */
export class QualityGovernor {
  constructor({ warmupMs = 4000, windowMs = 3000, ratio = 0.8, minCameraFps = 10 } = {}) {
    Object.assign(this, { warmupMs, windowMs, ratio, minCameraFps });
    this.start(0);
  }

  start(now) { this.t0 = now; this.badSince = null; }

  /** Returns true when the tier should step down (then waits a fresh warm-up). */
  update(now, cameraFps, renderFps) {
    if (now - this.t0 < this.warmupMs) return false;
    const behind = cameraFps >= this.minCameraFps && renderFps < this.ratio * cameraFps;
    if (!behind) { this.badSince = null; return false; }
    if (this.badSince === null) this.badSince = now;
    if (now - this.badSince < this.windowMs) return false;
    this.start(now);
    return true;
  }
}
