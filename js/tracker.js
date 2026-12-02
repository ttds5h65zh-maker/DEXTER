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
  loading = (async () => {
    fileset ||= await FilesetResolver.forVisionTasks(WASM_PATH);
    if (!modelBuffer) {
      const res = await fetch(MODEL_PATH);
      if (!res.ok) throw Object.assign(new Error(`Hand model unavailable (HTTP ${res.status}).`), { name: 'ModelLoadError' });
      modelBuffer = new Uint8Array(await res.arrayBuffer());
    }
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
  loading.then(() => { loading = null; }, () => { loading = null; });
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
