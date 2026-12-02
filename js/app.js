// Perlée en lumière: app shell (requirements: SPEC.md).
// Screens, camera lifecycle, controls and the per-frame tracking loop.
//
// Lifecycle invariants (SPEC.md §5): at most one camera stream (camera.js), one inference
// owner (tracker.js) and one processing loop (loopToken). stopTryOn() is the single,
// repeatable cleanup path for exit, background, failure and restart.
// Privacy: the camera starts only from a tap; frames never leave the device; nothing is
// stored; the shortlist lives in memory only.

import { METALS, STYLES } from './jewellery.js';
import { loadTracker, detect, delegateUsed, detectMs, trackerReady, resetTracking, recover, setLoadLimits } from './tracker.js';
import { CameraSession, StaleSessionError } from './camera.js';
import { FrameGate, Metrics, QualityGovernor } from './frames.js';
import { layoutKey } from './mapping.js';
import {
  DEFAULT_LOOK, toggleDesign, toggleFinger, makeLook, addLook, restoreLook, lookKey, describeLook,
} from './looks.js';

const $ = (sel) => document.querySelector(sel);
const PARAMS = new URLSearchParams(location.search);
const DEBUG = PARAMS.has('debug');       // metrics + fit scan lines (diagnostics only)
const CLASSIC = PARAMS.has('classic');   // previous engine: no synced video, auto-fit, 3D tilt, light matching
const HAS_RVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const cloneLook = (l) => ({ piece: l.piece, styles: [...l.styles], fingers: [...l.fingers], metal: l.metal });
const state = { screen: 'landing', ...cloneLook(DEFAULT_LOOK), facing: 'environment', expanded: false };
let shortlist = [];          // memory only
let overlay = null;          // created on first try-on (needs WebGL)
let browser = null;          // created on first Browse
let wakeLock = null;

// In-app browsers (WhatsApp, Instagram, LinkedIn, Snapchat, Facebook…) usually block the
// camera, so a matching user agent shows the "open in Safari or Chrome" message straight
// away; browsers without getUserMedia get the same message from the capability check.
const UA = navigator.userAgent || '';
const IN_APP = /WhatsApp|Instagram|LinkedInApp|Snapchat|FBAN|FBAV|FB_IAB|Line\/|MicroMessenger|TikTok|musical_ly|BytedanceWebview/i.test(UA);
const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(UA) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(UA));

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------
function show(screen, { push = true } = {}) {
  if (state.screen === screen) return;
  document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('is-active', el.id === screen));
  playEntrance(screen);
  const prev = state.screen;
  state.screen = screen;
  if (prev === 'tryon') stopTryOn();
  if (prev === 'browse' && browser) browser.stop();
  closeSheets();
  syncHeart();
  // The phone's Back button returns to the landing screen instead of leaving the site.
  if (push && screen !== 'landing') history.pushState({ screen }, '');
}

window.addEventListener('popstate', () => show('landing', { push: false }));

/** Replays a screen's entrance animations (see .is-entering in the CSS). */
function playEntrance(id) {
  document.querySelectorAll('.screen.is-entering').forEach((el) => el.classList.remove('is-entering'));
  const el = document.getElementById(id);
  void el.offsetWidth;
  el.classList.add('is-entering');
}

function goHome() {
  if (history.state && history.state.screen) history.back();
  else show('landing', { push: false });
}

// ---------------------------------------------------------------------------
// Notice dialog + toast
// ---------------------------------------------------------------------------
function showNotice({ title, text, primary, secondary }) {
  $('#notice-title').textContent = title;
  $('#notice-text').textContent = text;
  const p = $('#notice-primary');
  const s = $('#notice-secondary');
  p.textContent = primary.label;
  p.onclick = primary.action;
  s.hidden = !secondary;
  if (secondary) { s.textContent = secondary.label; s.onclick = secondary.action; }
  $('#notice').hidden = false;
}
function hideNotice() { $('#notice').hidden = true; }
const browseAction = { label: 'Browse without camera', action: () => { hideNotice(); openBrowse(); } };

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2200);
}

async function copyLink() {
  const url = location.origin + location.pathname;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const ta = document.createElement('textarea');   // older in-app browsers
    ta.value = url;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
  }
  toast('Link copied. Paste it in Safari or Chrome');
}

function showInAppNotice() {
  showNotice({
    title: 'Open this page in Safari or Chrome',
    text: 'This in-app browser can’t use the camera. Tap the ··· or share menu and choose “Open in browser”, or copy the link and paste it into Safari or Chrome.',
    primary: { label: 'Copy link', action: copyLink },
    secondary: browseAction,
  });
}

function showCameraError(err) {
  const name = err && err.name;
  let title = 'The camera could not start';
  let text = 'Please try again. You can also browse the pieces in 3D without the camera.';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    title = 'Camera access is off';
    text = 'To try on the pieces, allow camera access for this page in your browser settings, then tap Try again.';
  } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    title = 'No camera found';
    text = 'This device doesn’t seem to have a camera available. You can still browse the pieces in 3D.';
  } else if (name === 'NotReadableError' || name === 'AbortError') {
    title = 'The camera is busy';
    text = 'Another app may be using the camera. Close it, then tap Try again.';
  } else if (name === 'TimeoutError') {
    title = 'The camera didn’t start';
    text = 'The camera sent no picture. Tap Try again; if it keeps happening, close other apps that use the camera.';
  }
  showNotice({ title, text, primary: { label: 'Try again', action: () => { hideNotice(); startTryOn(); } }, secondary: browseAction });
}

function showTrackerError(err) {
  const slow = err && err.name === 'TimeoutError';
  showNotice({
    title: slow ? 'Hand tracking didn’t finish loading' : 'Hand tracking could not start',
    text: slow
      ? 'The download stopped or is very slow. Check the connection and tap Try again. You can still browse the pieces in 3D.'
      : 'This browser couldn’t run the try-on. Try again, or use the latest Safari or Chrome. You can still browse the pieces in 3D.',
    primary: { label: 'Try again', action: () => { hideNotice(); startTryOn(); } },
    secondary: browseAction,
  });
}

// ---------------------------------------------------------------------------
// Camera session
// ---------------------------------------------------------------------------
const video = $('#video');
const cam = new CameraSession({
  mediaDevices: navigator.mediaDevices,
  video,
  isMobile: IS_MOBILE,
  onEnded: () => {               // the camera stopped on its own (another app, unplugged…)
    if (state.screen !== 'tryon') return;
    stopTryOn();
    $('#resume-text').textContent = 'The camera stopped. It may be in use by another app.';
    $('#resume').hidden = false;
  },
});

async function updateFlipButton() {
  try {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    $('#flip-btn').hidden = cams.length < 2;
  } catch { /* keep the button */ }
}

// ---------------------------------------------------------------------------
// Loader (never endless: after 10 s it offers Browse; after 60 s it asks)
// ---------------------------------------------------------------------------
let loaderTimers = [];
function showLoader(text = 'Preparing the try-on…') {
  hideLoader();
  $('#loader-text').textContent = text;
  $('#loader-browse').hidden = true;
  $('#loader').hidden = false;
  loaderTimers.push(setTimeout(() => {
    $('#loader-text').textContent = 'Still preparing. This can take a moment on mobile data.';
    $('#loader-browse').hidden = false;
  }, 10000));
  loaderTimers.push(setTimeout(() => {
    showNotice({
      title: 'This is taking longer than expected',
      text: 'The hand tracking is still downloading. You can keep waiting or browse the pieces in 3D meanwhile.',
      primary: { label: 'Keep waiting', action: hideNotice },
      secondary: browseAction,
    });
  }, 60000));
}
function hideLoader() {
  loaderTimers.forEach(clearTimeout);
  loaderTimers = [];
  $('#loader').hidden = true;
}

// ---------------------------------------------------------------------------
// Try-on
// ---------------------------------------------------------------------------
async function startTryOn() {
  if (IN_APP) { showInAppNotice(); return; }
  if (!navigator.mediaDevices?.getUserMedia) { showInAppNotice(); return; } // capability check

  show('tryon');
  $('#resume').hidden = true;
  $('#hint').hidden = true;
  $('#cam-wait').hidden = false;               // Browse stays reachable while permission is pending

  // getUserMedia is called synchronously inside start(), so it stays tied to the tap (iOS).
  let session;
  try {
    session = await cam.start(state.facing);
  } catch (err) {
    $('#cam-wait').hidden = true;
    if (err instanceof StaleSessionError) return;   // user left or restarted meanwhile
    console.warn('[Perlée] camera error', err);
    if (state.screen === 'tryon') goHome();
    showCameraError(err);
    return;
  }
  $('#cam-wait').hidden = true;
  state.facing = session.facing;
  video.classList.toggle('mirrored', session.mirror);
  updateFlipButton();
  requestWakeLock();

  if (!trackerReady()) showLoader();
  try {
    await ensureOverlay();
    await loadTracker();
  } catch (err) {
    if (state.screen !== 'tryon') return;           // the guest already left; cleanup ran then
    console.error('[Perlée] tracking could not start', err);
    stopTryOn();                                    // single cleanup path: camera off behind the message
    showTrackerError(err);
    return;
  }
  hideLoader();
  // The camera may have been flipped while loading (new session token): carry on with
  // whichever stream is current. If a flip is mid-switch, the flip starts the loop.
  if (state.screen !== 'tryon' || !cam.stream) return;
  startLoop();
}

/** The single cleanup path: loop, camera, wake lock, overlay, loader and hints. */
function stopTryOn() {
  stopLoop();
  cam.release();
  releaseWakeLock();
  hideLoader();
  overlay?.clear();
  $('#hint').hidden = true;
  $('#cam-wait').hidden = true;
  clearDebug();
  trackKey = null;
  lastPresented = -1;
}

async function ensureOverlay() {
  if (overlay) return overlay;
  const { Overlay, TUNING, useClassic } = await import('./overlay.js');
  if (CLASSIC) useClassic();
  const canvas = $('#overlay');
  const o = new Overlay(canvas);
  o.attachVideo(video);
  const q = { high: 2, medium: 1, low: 0 }[PARAMS.get('quality')]; // testing: pin a tier
  if (q !== undefined) o.lockTier(q);
  await o.init();
  o.setSelection(state);
  o.onFitReset = () => { $('#fit-range').value = String(Math.round((o.fitAdjust - 1) * 100)); };
  o.setFitAdjust(1 + Number($('#fit-range').value) / 100);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); onDisplayLost(); }, { once: true });
  overlay = o;
  if (DEBUG) Object.assign(window.perlee, { overlay, TUNING });
  return overlay;
}

/** WebGL context lost: clean up, swap in a fresh canvas, offer Restart. */
function onDisplayLost() {
  stopTryOn();
  try { overlay?.videoTexture?.dispose(); } catch { /* ignore */ }   // cancels its frame-callback chain
  try { overlay?.renderer.dispose(); } catch { /* ignore */ }
  overlay = null;
  const old = $('#overlay');
  old.replaceWith(old.cloneNode(false));
  showNotice({
    title: 'The 3D view was interrupted',
    text: 'Your phone paused the 3D display (this can happen when it is busy). Tap Restart to continue.',
    primary: { label: 'Restart', action: () => { hideNotice(); if (state.screen === 'tryon') startTryOn(); else openBrowse(); } },
    secondary: browseAction,
  });
}

async function onTrackerFailure(err) {
  console.warn('[Perlée] tracking failed, restarting it', err);
  stopLoop();
  overlay?.clear();
  showLoader('Restarting hand tracking…');
  try {
    await recover();
  } catch (err2) {
    stopTryOn();                                    // single cleanup path
    showTrackerError(err2);
    return;
  }
  hideLoader();
  if (state.screen === 'tryon' && cam.stream) startLoop();
}

// ---------------------------------------------------------------------------
// Per-frame loop: one chain at a time (loopToken), one inference at a time (FrameGate)
// ---------------------------------------------------------------------------
const gate = new FrameGate();
const metrics = new Metrics();
const governor = new QualityGovernor();
const diag = { duplicateFrames: 0, loopStarts: 0, trackingResets: 0, tierSteps: 0 };
let loopToken = 0, rvfcId = null, rafId = null, lastVideoTime = -1;
let trackKey = null, resetting = false, framesSeen = 0, syncAllowed = true, lastPresented = -1, lastHandSeen = 0;

function startLoop() {
  stopLoop();
  const token = ++loopToken;
  diag.loopStarts++;
  framesSeen = 0;
  lastPresented = -1;
  governor.start(performance.now());
  if (HAS_RVFC && !CLASSIC) {
    const onFrame = (now, meta) => {
      if (token !== loopToken) return;
      rvfcId = video.requestVideoFrameCallback(onFrame);
      processFrame(performance.now(), meta);
    };
    rvfcId = video.requestVideoFrameCallback(onFrame);
  } else {
    const tick = () => {
      if (token !== loopToken) return;
      rafId = requestAnimationFrame(tick);
      if (video.currentTime === lastVideoTime) return;   // only new camera frames
      lastVideoTime = video.currentTime;
      processFrame(performance.now(), null);
    };
    rafId = requestAnimationFrame(tick);
  }
}

function stopLoop() {
  loopToken++;
  if (rvfcId !== null) { try { video.cancelVideoFrameCallback?.(rvfcId); } catch { /* ignore */ } rvfcId = null; }
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
}

const loopActive = () => rvfcId !== null || rafId !== null;

/** Synced mode draws the camera picture in the 3D canvas; on slow phones keep the live <video>. */
function syncDisplay() {
  if (framesSeen === 30 && detectMs > 45) syncAllowed = false;
  const want = syncAllowed && !CLASSIC && trackerReady();
  if (overlay.sync !== want) overlay.setSync(want);
}

function processFrame(now, meta) {
  if (!overlay || !cam.stream || video.readyState < 2 || !video.videoWidth) return;

  // Camera frames (from the frame callback's metadata where available).
  if (meta && typeof meta.presentedFrames === 'number') {
    if (meta.presentedFrames === lastPresented) { diag.duplicateFrames++; return; }
    const d = lastPresented < 0 ? 1 : Math.min(meta.presentedFrames - lastPresented, 10);
    lastPresented = meta.presentedFrames;
    for (let i = 0; i < d; i++) metrics.mark('camera', now);
  } else {
    metrics.mark('camera', now);
  }

  // A new camera session (start, resume, flip), orientation or source size: drop
  // MediaPipe's tracking state from the old picture before using any result.
  const stage = $('#overlay');
  const key = `${layoutKey(stage.clientWidth, stage.clientHeight, video.videoWidth, video.videoHeight, cam.mirror)}#${cam.token}`;
  if (key !== trackKey) {
    trackKey = key;
    if (gate.nextId > 1 && trackerReady()) {      // nothing to forget before the first inference ever
      resetting = true;
      diag.trackingResets++;
      overlay.clear();
      resetTracking().catch(() => {}).finally(() => { resetting = false; });
    }
  }
  if (!trackerReady()) return;
  if (resetting) { syncDisplay(); overlay.update(null, video, cam.mirror, now); overlay.render(); return; }

  const frame = gate.begin(now, cam.token, key);
  if (!frame) return;                                  // an inference is in flight: skip, never queue
  let hand;
  const t0 = performance.now();
  try {
    hand = detect(video, frame.t);
  } catch (err) {
    gate.end(frame);
    onTrackerFailure(err);
    return;
  }
  gate.end(frame);
  const t1 = performance.now();
  metrics.sample('inference', t1, t1 - t0);
  metrics.mark('tracking', t1);
  framesSeen++;
  // Detection and rendering stay in this one callback (no await in between). A result
  // that no longer matches the session or layout is dropped.
  if (!FrameGate.fresh(frame, cam.token, trackKey)) return;

  syncDisplay();
  overlay.update(hand, video, cam.mirror, now);
  overlay.render();
  const t2 = performance.now();
  metrics.mark('render', t2);
  // Pose age: from camera capture where the browser reports it, else from presentation.
  const shownAt = meta ? (meta.captureTime ?? meta.presentationTime ?? meta.expectedDisplayTime) : now;
  if (shownAt) metrics.sample('poseAge', t2, Math.max(0, t2 - shownAt));
  // Quality: step down only if the phone keeps falling behind its own camera.
  if (!overlay.tierLocked && overlay.tier > 0) {
    const m = metrics.snapshot(t2);
    if (governor.update(t2, m.cameraFps, m.renderFps)) { overlay.stepDown(); diag.tierSteps++; }
  }
  updateHint(hand, now);
  if (DEBUG) debugFrame(t2);
}

// The calm hint appears after a short moment without a hand (no flicker on brief losses).
function updateHint(hand, now) {
  if (hand) lastHandSeen = now;
  const hidden = !!hand || (lastHandSeen && now - lastHandSeen < 600);
  const el = $('#hint');
  if (el.hidden !== hidden) el.hidden = hidden;
}

// Wake Lock is best effort: refusal or release never matters.
async function requestWakeLock() {
  try {
    const lock = await navigator.wakeLock?.request('screen');
    if (!lock) return;
    // The try-on may have ended while the request was pending: don't keep that lock.
    if (state.screen !== 'tryon' || !cam.stream) { lock.release().catch(() => {}); return; }
    releaseWakeLock();
    wakeLock = lock;
  } catch { /* best effort */ }
}
function releaseWakeLock() {
  try { wakeLock?.release()?.catch?.(() => {}); } catch { /* ignore */ }
  wakeLock = null;
}

// Hidden page: everything stops; coming back needs the visible "Resume camera".
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.screen === 'tryon' && (cam.stream || cam.pending)) {
    stopTryOn();
    $('#resume-text').textContent = 'The camera paused while you were away.';
    $('#resume').hidden = false;
  }
  if (document.hidden && browser) browser.stop();
  if (!document.hidden && state.screen === 'browse' && browser) browser.start();
});
window.addEventListener('pagehide', () => { if (state.screen === 'tryon') stopTryOn(); });

// ---------------------------------------------------------------------------
// ?debug: metrics and the auto-fit scan lines
// ---------------------------------------------------------------------------
let debugCtx = null, debugShown = 0;
function debugFrame(now) {
  drawDebug();
  if (now - debugShown < 1000) return;
  debugShown = now;
  const m = metrics.snapshot(now);
  const fits = state.fingers.map((f) => {
    const g = overlay.fitter.get(f);
    return `${f} ×${g.ratio.toFixed(2)} ${g.offset >= 0 ? '+' : ''}${g.offset.toFixed(2)} (${g.samples})`;
  });
  const el = $('#fps');
  el.hidden = false;
  el.textContent = [
    `camera ${m.cameraFps.toFixed(1)} fps · tracking ${m.trackingHz.toFixed(1)} Hz`,
    `render ${m.renderFps.toFixed(1)} fps · inference ${m.inferenceMs.toFixed(0)} ms`,
    `pose age ${m.poseAgeMs.toFixed(0)} ms · ${delegateUsed} · tier ${overlay.tier}`,
    `${video.videoWidth}×${video.videoHeight} · ${CLASSIC ? 'classic' : overlay.sync ? 'synced' : 'live video'}`,
    `light ×${overlay.lightIntensity.toFixed(2)}`,
    ...fits,
  ].join('\n');
}

function drawDebug() {
  if (!debugCtx) {
    const c = document.createElement('canvas');
    c.id = 'debug-canvas';
    Object.assign(c.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: 2 });
    $('#tryon').appendChild(c);
    debugCtx = c.getContext('2d');
  }
  const c = debugCtx.canvas;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (c.width !== c.clientWidth * dpr) { c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr; }
  debugCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  debugCtx.clearRect(0, 0, c.width, c.height);
  if (!overlay.handVisible) return;
  for (const d of overlay.fitter.debug) {
    const at = (s) => overlay.videoToScreen(d.cx + d.nx * s, d.cy + d.ny * s);
    const line = (s0, s1, colour, width) => {
      const [x0, y0] = at(s0), [x1, y1] = at(s1);
      debugCtx.strokeStyle = colour; debugCtx.lineWidth = width;
      debugCtx.beginPath(); debugCtx.moveTo(x0, y0); debugCtx.lineTo(x1, y1); debugCtx.stroke();
    };
    const dot = (s, colour) => {
      const [x, y] = at(s);
      debugCtx.fillStyle = colour;
      debugCtx.beginPath(); debugCtx.arc(x, y, 4, 0, Math.PI * 2); debugCtx.fill();
    };
    line(-2.1 * d.w0, 2.1 * d.w0, 'rgba(255,255,255,.7)', 1);
    line(-d.w0 - 0.15 * d.w0, -d.w0 + 0.15 * d.w0, '#e33', 3);
    line(d.w0 - 0.15 * d.w0, d.w0 + 0.15 * d.w0, '#e33', 3);
    const colour = d.accepted ? '#2ecc71' : '#f5a623';
    if (d.left !== null) dot(-d.left, colour);
    if (d.right !== null) dot(d.right, colour);
  }
}
function clearDebug() {
  if (debugCtx) debugCtx.clearRect(0, 0, debugCtx.canvas.width, debugCtx.canvas.height);
}

// ---------------------------------------------------------------------------
// Browse without camera (works without the hand model)
// ---------------------------------------------------------------------------
async function openBrowse() {
  show('browse');
  try {
    if (!browser) {
      const { BrowseViewer } = await import('./browse.js');
      const canvas = $('#browse-canvas');
      browser = new BrowseViewer(canvas);
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        browser?.stop();
        browser = null;
        canvas.replaceWith(canvas.cloneNode(false));
        if (state.screen === 'browse') { toast('Restarting the 3D view'); openBrowse(); }
      }, { once: true });
    }
    if (DEBUG) window.perlee.browser = browser;
    browser.setLook(state);
    if (state.screen === 'browse') browser.start();
  } catch (err) {
    console.error('[Perlée] browse failed', err);
    toast('The 3D view isn’t available in this browser');
  }
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------
function buildSwatches() {
  document.querySelectorAll('[data-group="metal"]').forEach((group) => {
    group.innerHTML = '';
    for (const [key, metal] of Object.entries(METALS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.value = key;
      b.setAttribute('aria-label', metal.label);
      b.innerHTML = `<i class="swatch-${key}"></i><span>${metal.short}</span>`;
      group.appendChild(b);
    }
  });
}

function buildDesigns() {
  document.querySelectorAll('[data-group="styles"]').forEach((group) => {
    group.innerHTML = '';
    for (const [key, style] of Object.entries(STYLES)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.value = key;
      b.textContent = style.label;
      group.appendChild(b);
    }
  });
}

function setExpanded(on) {
  state.expanded = on;
  $('#controls-more').hidden = !on;
  $('#reset-look').hidden = !on;
  const b = $('#customise-btn');
  b.setAttribute('aria-expanded', String(on));
  b.textContent = on ? 'Done' : 'Customise';
}

function syncControls() {
  const pressed = (sel, fn) => document.querySelectorAll(sel).forEach((b) => b.setAttribute('aria-pressed', String(fn(b.dataset.value))));
  pressed('[data-group="piece"] button', (v) => v === state.piece);
  pressed('[data-group="fingers"] button', (v) => state.fingers.includes(v));
  pressed('[data-group="metal"] button', (v) => v === state.metal);
  document.querySelectorAll('[data-group="styles"]').forEach((group) => {
    group.classList.toggle('is-stacked', state.styles.length > 1);
    group.querySelectorAll('button').forEach((b) => {
      const i = state.styles.indexOf(b.dataset.value);
      b.setAttribute('aria-pressed', String(i >= 0));
      b.dataset.order = i >= 0 ? i + 1 : '';        // badge 1 = nearest the finger base
    });
  });
  $('#browse-names').textContent = state.styles.map((k) => STYLES[k].label).join('  ·  ');
  $('[data-group="fingers"]').classList.toggle('is-disabled', state.piece === 'bracelet');
  overlay?.setSelection(state);
  browser?.setLook(state);
  syncHeart();
}

// ---------------------------------------------------------------------------
// My shortlist + boutique visit (demo only; memory only; nothing is sent)
// ---------------------------------------------------------------------------
const currentLook = () => makeLook(state, state.screen);
const styleLabel = (k) => STYLES[k].label;
const metalLabel = (k) => METALS[k].label;

function syncHeart() {
  const saved = shortlist.some((l) => lookKey(l) === lookKey(currentLook()));
  document.querySelectorAll('.heart-btn').forEach((b) => b.setAttribute('aria-pressed', String(saved)));
  document.querySelectorAll('[data-count]').forEach((el) => {
    if (el.textContent === String(shortlist.length)) return;
    el.textContent = shortlist.length;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  });
}

function toggleLook(btn) {
  const look = currentLook();
  const { list, added } = addLook(shortlist, look);
  if (!added) {
    shortlist = shortlist.filter((l) => lookKey(l) !== lookKey(look));
    toast('Removed from My shortlist');
  } else {
    shortlist = list;
    toast('Saved to My shortlist');
    btn.classList.remove('pop');
    void btn.offsetWidth;
    btn.classList.add('pop');
    burst(btn);
  }
  syncHeart();
}

/** A small burst of gold beads from the heart when a look is saved. */
function burst(btn) {
  const b = document.createElement('span');
  b.className = 'burst';
  for (let i = 0; i < 8; i++) {
    const dot = document.createElement('i');
    dot.style.setProperty('--a', `${i * 45 + 22}deg`);
    b.appendChild(dot);
  }
  btn.appendChild(b);
  setTimeout(() => b.remove(), 800);
}

function renderShortlist() {
  const list = $('#look-list');
  list.innerHTML = '';
  for (const look of shortlist) {
    const { name, detail } = describeLook(look, styleLabel, metalLabel);
    const li = document.createElement('li');
    li.innerHTML = `<button class="look-restore" type="button" data-action="restore-look">
        <i class="look-swatch swatch-${look.metal}"></i>
        <span class="look-text"><span class="look-name"></span><span class="look-detail"></span></span>
      </button>
      <button class="look-remove" type="button" data-action="remove-look" aria-label="Remove">×</button>`;
    li.querySelector('.look-name').textContent = name;
    li.querySelector('.look-detail').textContent = detail;
    li.querySelector('.look-restore').dataset.key = lookKey(look);
    li.querySelector('.look-restore').setAttribute('aria-label', `Wear this look: ${name}, ${detail}`);
    li.querySelector('.look-remove').dataset.key = lookKey(look);
    li.style.setProperty('--i', list.children.length);
    list.appendChild(li);
  }
  $('#shortlist-empty').hidden = shortlist.length > 0;
}

function openSheet(id) { closeSheets(); $(id).hidden = false; }
function closeSheets() { $('#shortlist-sheet').hidden = true; $('#booking-sheet').hidden = true; }

function openBooking() {
  $('#booking-text').textContent =
    'In the live experience, your shortlist goes to a boutique advisor who prepares these pieces for your visit.';
  $('#advisor-btn').hidden = false;
  openSheet('#booking-sheet');
}

function speakToAdvisor() {
  $('#booking-text').textContent =
    'Thank you. In the live experience, an advisor would now reach out to arrange your visit. This is a demo, so nothing has been sent.';
  $('#advisor-btn').hidden = true;
}

['#shortlist-sheet', '#booking-sheet'].forEach((id) => {
  $(id).addEventListener('click', (e) => { if (e.target === e.currentTarget) closeSheets(); });
});

/** Reset look: for the next guest on the presenter's phone. The model stays loaded. */
function resetLook() {
  Object.assign(state, cloneLook(DEFAULT_LOOK));
  shortlist = [];
  $('#fit-range').value = '0';
  overlay?.resetFit({ manual: true });
  setExpanded(false);
  closeSheets();
  syncControls();
  toast('Ready for the next guest');
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const group = btn.parentElement?.dataset.group;

  if (group === 'piece') {
    state.piece = btn.dataset.value;
  } else if (group === 'fingers') {
    const r = toggleFinger(state.fingers, btn.dataset.value);
    if (r.message) { toast(r.message); return; }
    state.fingers = r.fingers;
  } else if (group === 'styles') {
    const r = toggleDesign(state.styles, btn.dataset.value);
    if (r.message) { toast(r.message); return; }    // e.g. "Choose up to 3."
    state.styles = r.styles;
  } else if (group === 'metal') {
    state.metal = btn.dataset.value;
  } else {
    const action = btn.dataset.action;
    if (action === 'home') goHome();
    if (action === 'browse') { hideNotice(); openBrowse(); }
    if (action === 'copy-link') copyLink();
    if (action === 'resume') startTryOn();
    if (action === 'save-look') toggleLook(btn);
    if (action === 'open-shortlist') { renderShortlist(); openSheet('#shortlist-sheet'); }
    if (action === 'restore-look') {
      const look = shortlist.find((l) => lookKey(l) === btn.dataset.key);
      if (look) {
        Object.assign(state, restoreLook(look, state));
        closeSheets();
        syncControls();
        toast('Look restored');
      }
    }
    if (action === 'remove-look') {
      shortlist = shortlist.filter((l) => lookKey(l) !== btn.dataset.key);
      renderShortlist();
      syncHeart();
    }
    if (action === 'book-visit') openBooking();
    if (action === 'speak-advisor') speakToAdvisor();
    if (action === 'close-sheet') closeSheets();
    if (action === 'customise') setExpanded(!state.expanded);
    if (action === 'reset-look') resetLook();
    if (action === 'reset-fit') { $('#fit-range').value = '0'; overlay?.resetFit({ manual: true }); toast('Fit reset'); }
    return;
  }
  syncControls();
});

$('#fit-range').addEventListener('input', (e) => overlay?.setFitAdjust(1 + Number(e.target.value) / 100));
$('#start-btn').addEventListener('click', startTryOn);
$('#browse-btn').addEventListener('click', openBrowse);

let flipping = false;
$('#flip-btn').addEventListener('click', async () => {
  if (flipping || !cam.stream) return;
  flipping = true;
  const prev = state.facing;
  const next = prev === 'user' ? 'environment' : 'user';
  stopLoop();
  overlay?.clear();
  try {
    await cam.start(next);
    if (cam.facing !== next) toast('Only one camera is available');
  } catch (err) {
    if (err instanceof StaleSessionError) { flipping = false; return; }
    toast('Could not switch camera');
    try {
      await cam.start(prev);                          // go back to the camera that worked
    } catch (err2) {
      flipping = false;
      if (err2 instanceof StaleSessionError) return;
      stopTryOn();
      goHome();
      showCameraError(err2);
      return;
    }
  }
  flipping = false;
  if (state.screen !== 'tryon') return;
  state.facing = cam.facing;
  video.classList.toggle('mirrored', cam.mirror);
  // If loading is still in progress, startTryOn() starts the loop when it finishes.
  if (trackerReady() && overlay && $('#loader').hidden) startLoop(); // new session key → MediaPipe reset
});

// ---------------------------------------------------------------------------
// Boot: the landing screen at once, then the model in the background.
// ---------------------------------------------------------------------------
buildSwatches();
buildDesigns();
setExpanded(false);
playEntrance('landing');
syncControls();
history.replaceState(null, '');
if (IN_APP) $('#inapp-banner').hidden = false;
if (DEBUG) {
  // Tests only: shorter loading limits (?debug&stall=5&ceiling=20, seconds).
  const stall = Number(PARAMS.get('stall')), ceiling = Number(PARAMS.get('ceiling'));
  if (stall || ceiling) setLoadLimits({ ...(stall && { stallMs: stall * 1000 }), ...(ceiling && { ceilingMs: ceiling * 1000 }) });
  window.perlee = {
    governor,
    // Tests: headless detection is slow (~250 ms), which trips the slow-phone fallback to the
    // plain <video> after 30 frames. This re-allows the synced picture (until the next start).
    allowSync: () => { syncAllowed = true; },
    diag: () => ({
      liveTracks: cam.liveTracks().length,
      pending: cam.pending,
      session: cam.token,
      loopActive: loopActive(),
      loopStarts: diag.loopStarts,
      duplicateFrames: diag.duplicateFrames,
      trackingResets: diag.trackingResets,
      tierSteps: diag.tierSteps,
      lastFrameId: gate.nextId - 1,
      skippedFrames: gate.skipped,
      metrics: metrics.snapshot(performance.now()),
      tracker: { ready: trackerReady(), delegate: delegateUsed },
      state: { ...state, fingers: [...state.fingers], styles: [...state.styles] },
      shortlist: shortlist.length,
    }),
  };
}

const warmUp = () => {
  loadTracker()
    .catch((e) => console.warn('[Perlée] preload failed', e))
    .then(() => import('./jewellery.js'))          // then the studio lighting (1.7 MB)
    .then((m) => m.loadStudio());
};
if ('requestIdleCallback' in window) requestIdleCallback(warmUp, { timeout: 1200 });
else setTimeout(warmUp, 400);
