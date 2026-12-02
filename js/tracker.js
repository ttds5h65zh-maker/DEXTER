// Hand tracking with MediaPipe Tasks Vision HandLandmarker (pinned 1.2.3, self-hosted,
// usage logging patched out: see ASSETS.md). Runs fully on the device.
//
// One inference owner: this module holds the only HandLandmarker. detect() is synchronous
// (VIDEO mode), so at most one inference is ever in flight.

import { FilesetResolver, HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';

const WASM_PATH = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_PATH = new URL('../models/hand_landmarker.task', import.meta.url).href;

const OPTIONS = {
  runningMode: 'VIDEO',
  numHands: 1,
  minHandDetectionConfidence: 0.5,
  minHandPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

// Loading limits: a download that receives no bytes for STALL_MS is aborted; the whole
// load (model + WASM runtime + graph) gives up after CEILING_MS. Slow but progressing
// downloads (mobile data) are allowed to finish. Tests may shorten these (?debug only).
const LIMITS = { stallMs: 30000, ceilingMs: 180000 };
export function setLoadLimits(l) { Object.assign(LIMITS, l); }

const timeoutError = (message) => Object.assign(new Error(message), { name: 'TimeoutError' });

/** Fetches a file, aborting if no bytes arrive for LIMITS.stallMs. */
async function fetchWithStallTimeout(url) {
  const ctrl = new AbortController();
  let timer;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), LIMITS.stallMs); };
  arm();
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw Object.assign(new Error(`Hand model unavailable (HTTP ${res.status}).`), { name: 'ModelLoadError' });
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  } catch (err) {
    if (ctrl.signal.aborted) throw timeoutError('The hand model download stalled.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

let landmarker = null;
let loading = null;
let fileset = null;
let modelBuffer = null;
let consecutiveErrors = 0;
export let delegateUsed = null;
/** Average time one detection takes (ms). */
export let detectMs = 0;

/** Starts loading once; later calls return the same promise. A failed load can be retried. */
export function loadTracker({ preferCpu = false } = {}) {
  if (landmarker) return Promise.resolve(landmarker);
  if (loading) return loading;
  const work = (async () => {
    fileset ||= await FilesetResolver.forVisionTasks(WASM_PATH);
    modelBuffer ||= await fetchWithStallTimeout(MODEL_PATH);
    // GPU first (fast on phones); CPU if WebGL isn't usable or the GPU path failed before.
    for (const delegate of preferCpu ? ['CPU'] : ['GPU', 'CPU']) {
      try {
        landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: modelBuffer, delegate },
          ...OPTIONS,
        });
        delegateUsed = delegate;
        consecutiveErrors = 0;
        return landmarker;
      } catch (err) {
        console.warn(`[Perlée] ${delegate} delegate failed`, err);
      }
    }
    throw Object.assign(new Error('Hand tracking could not start on this device.'), { name: 'TrackerInitError' });
  })();
  let ceiling;
  loading = Promise.race([
    work,
    new Promise((_, reject) => { ceiling = setTimeout(() => reject(timeoutError('Hand tracking took too long to load.')), LIMITS.ceilingMs); }),
  ]).finally(() => clearTimeout(ceiling));
  loading.then(() => { loading = null; }, () => { loading = null; });
  work.catch(() => {}); // a load abandoned by the ceiling must not surface as unhandled
  return loading;
}

export const trackerReady = () => !!landmarker;

/**
 * Forgets MediaPipe's frame-to-frame tracking state (call after a camera switch, an
 * orientation change or a new source size). setOptions() makes the task runner build
 * a fresh graph (setGraph), so no landmark from the previous picture is carried over.
 */
export async function resetTracking() {
  if (landmarker) await landmarker.setOptions({ numHands: OPTIONS.numHands });
}

/**
 * Runs detection on the current video frame (synchronous).
 * Returns { landmarks, world, handedness } for one hand, or null if none.
 * Throws TrackerFailure after repeated errors (e.g. lost GPU context): the caller can
 * then recover() and continue on the CPU.
 */
export function detect(video, timestampMs) {
  if (!landmarker) return null;
  const t0 = performance.now();
  let result;
  try {
    result = landmarker.detectForVideo(video, timestampMs);
    consecutiveErrors = 0;
  } catch (err) {
    if (++consecutiveErrors >= 3) throw Object.assign(new Error(err?.message || 'Tracking failed'), { name: 'TrackerFailure' });
    return null;
  }
  const took = performance.now() - t0;
  detectMs = detectMs ? detectMs * 0.9 + took * 0.1 : took;
  if (!result.landmarks || !result.landmarks.length) return null;
  return {
    landmarks: result.landmarks[0],
    world: result.worldLandmarks?.[0] || null,
    handedness: result.handedness?.[0]?.[0]?.categoryName || null,
  };
}

/** Drops the current landmarker and builds a new one (CPU after a GPU failure). */
export async function recover() {
  const wasGpu = delegateUsed === 'GPU';
  try { landmarker?.close(); } catch { /* ignore */ }
  landmarker = null;
  return loadTracker({ preferCpu: wasGpu });
}
