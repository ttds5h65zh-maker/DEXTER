// Camera session (SPEC.md §5). One stream at a time, session tokens, one cleanup path.
// No DOM globals: `mediaDevices` and `video` are passed in, so it is unit-tested with fakes.
//
// Every start() gets a new token. Anything that resolves for an older token is stale:
// its tracks are stopped at once and StaleSessionError is thrown, so a late camera
// answer (user already left, or flipped again) can never leave a camera running.

export class StaleSessionError extends Error {
  constructor() { super('camera session superseded'); this.name = 'StaleSessionError'; }
}

const stopStream = (s) => { try { s?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } };

export class CameraSession {
  /**
   * @param mediaDevices navigator.mediaDevices (or a fake)
   * @param video        the <video> element (or a fake: srcObject, play(), videoWidth/Height, events)
   * @param onEnded      called when the *current* stream ends on its own (camera taken away, unplugged)
   * @param isMobile     laptops report no facing mode; they are mirrored like a selfie
   * @param timeoutMs    play / first-frame timeout (permission wait has no timeout: the user decides)
   */
  constructor({ mediaDevices, video, onEnded = () => {}, isMobile = true, timeoutMs = 8000 }) {
    Object.assign(this, { mediaDevices, video, onEnded, isMobile, timeoutMs });
    this.token = 0;
    this.stream = null;
    this.facing = 'environment';
    this.mirror = false;
    this.pending = false;
  }

  isCurrent(token) { return token === this.token && !!this.stream; }

  /** Live (not ended) tracks of the current stream. */
  liveTracks() { return this.stream ? this.stream.getTracks().filter((t) => t.readyState !== 'ended') : []; }

  /**
   * Starts (or switches to) a camera. Resolves { token, facing, mirror } once the video
   * plays with real dimensions. Rejects with the getUserMedia error, a timeout error,
   * or StaleSessionError if superseded meanwhile.
   */
  async start(facing) {
    this.release();                       // one stream at a time (some phones can't open two)
    const token = ++this.token;
    this.pending = true;
    let stream;
    try {
      stream = await this.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
    } catch (err) {
      if (token === this.token) this.pending = false;
      if (token !== this.token) throw new StaleSessionError();
      throw err;
    }
    if (token !== this.token) { stopStream(stream); throw new StaleSessionError(); }
    this.pending = false;
    this.stream = stream;

    for (const t of stream.getTracks()) {
      t.addEventListener?.('ended', () => { if (this.isCurrent(token)) this.onEnded(token); });
    }
    this.video.srcObject = stream;
    try {
      await withTimeout(Promise.resolve(this.video.play()), this.timeoutMs, 'The camera did not start playing.');
      await waitForDimensions(this.video, this.timeoutMs, () => token !== this.token);
    } catch (err) {
      if (token !== this.token) throw new StaleSessionError();
      this.release();
      throw err;
    }
    if (token !== this.token) { stopStream(stream); throw new StaleSessionError(); }

    const settings = stream.getVideoTracks()[0]?.getSettings?.() || {};
    this.facing = settings.facingMode || facing;
    this.mirror = settings.facingMode ? settings.facingMode === 'user' : (facing === 'user' || !this.isMobile);
    return { token, facing: this.facing, mirror: this.mirror };
  }

  /** The single cleanup path: supersedes any pending start, stops every track, detaches the video. */
  release() {
    this.token++;
    this.pending = false;
    stopStream(this.stream);
    this.stream = null;
    try { this.video.srcObject = null; } catch { /* ignore */ }
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(message), { name: 'TimeoutError' })), ms); }),
  ]);
}

/**
 * Resolves once the video has real dimensions. Always cleans up its listeners and
 * poll: on success, on timeout (rejects with TimeoutError) and when `cancelled()`
 * becomes true (the session was superseded; resolves so the caller sees it is stale).
 */
function waitForDimensions(video, timeoutMs, cancelled) {
  if (video.videoWidth > 0 && video.videoHeight > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let poll = null;
    const done = (fn) => {
      video.removeEventListener?.('loadedmetadata', check);
      video.removeEventListener?.('resize', check);
      clearInterval(poll);
      fn();
    };
    function check() {
      if (video.videoWidth > 0 && video.videoHeight > 0) return done(resolve);
      if (cancelled()) return done(resolve);
      if (Date.now() - started > timeoutMs) {
        return done(() => reject(Object.assign(new Error('The camera sent no picture.'), { name: 'TimeoutError' })));
      }
    }
    video.addEventListener?.('loadedmetadata', check);
    video.addEventListener?.('resize', check);
    poll = setInterval(check, 50);
  });
}
