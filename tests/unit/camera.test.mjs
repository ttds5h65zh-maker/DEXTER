// AC-06, AC-09, AC-15, AC-24: one stream, session tokens, single cleanup, stale answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraSession, StaleSessionError } from '../../js/camera.js';

// ---- fakes ------------------------------------------------------------------
class FakeTrack {
  constructor(facing) { this.readyState = 'live'; this.facing = facing; this.listeners = {}; }
  stop() { this.readyState = 'ended'; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  fire(type) { this.readyState = 'ended'; (this.listeners[type] || []).forEach((f) => f()); }
  getSettings() { return { facingMode: this.facing }; }
}
class FakeStream {
  constructor(facing) { this.tracks = [new FakeTrack(facing)]; }
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks; }
}
function fakeDevices() {
  const issued = [];
  const pending = [];
  return {
    issued,
    pending,
    constraints: [],
    getUserMedia(c) {
      this.constraints.push(c);
      return new Promise((resolve, reject) => pending.push({
        resolve: () => { const s = new FakeStream(c.video.facingMode.ideal); issued.push(s); resolve(s); },
        reject: (name) => reject(Object.assign(new Error(name), { name })),
      }));
    },
  };
}
function fakeVideo({ dims = true } = {}) {
  return {
    srcObject: null, videoWidth: 0, videoHeight: 0, listeners: {},
    play() { if (dims) { this.videoWidth = 1280; this.videoHeight = 720; } return Promise.resolve(); },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    removeEventListener() {},
  };
}
const live = (streams) => streams.flatMap((s) => s.tracks).filter((t) => t.readyState === 'live').length;
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---- tests ------------------------------------------------------------------
test('requests video only, rear preferred; resolves with facing and no mirror on a phone', async () => {
  const md = fakeDevices(); const cam = new CameraSession({ mediaDevices: md, video: fakeVideo() });
  const p = cam.start('environment'); await tick(); md.pending[0].resolve();
  const r = await p;
  assert.equal(md.constraints[0].audio, false);
  assert.equal(md.constraints[0].video.facingMode.ideal, 'environment');
  assert.deepEqual([r.facing, r.mirror], ['environment', false]);
  assert.equal(live(md.issued), 1);
});

test('release() is the single cleanup path: stops all tracks and detaches the video', async () => {
  const md = fakeDevices(); const video = fakeVideo(); const cam = new CameraSession({ mediaDevices: md, video });
  const p = cam.start('environment'); await tick(); md.pending[0].resolve(); await p;
  cam.release();
  assert.equal(live(md.issued), 0);
  assert.equal(video.srcObject, null);
  cam.release(); // repeatable
  assert.equal(live(md.issued), 0);
});

test('leaving while permission is pending: the late stream is stopped at once (AC-09)', async () => {
  const md = fakeDevices(); const cam = new CameraSession({ mediaDevices: md, video: fakeVideo() });
  const p = cam.start('environment'); await tick();
  cam.release();                       // user tapped Back before answering the prompt
  md.pending[0].resolve();             // …then the permission answer arrives
  await assert.rejects(p, StaleSessionError);
  assert.equal(live(md.issued), 0);
});

test('flipping twice quickly: only the last stream survives', async () => {
  const md = fakeDevices(); const cam = new CameraSession({ mediaDevices: md, video: fakeVideo() });
  const a = cam.start('environment'); await tick();
  const b = cam.start('user'); await tick();
  md.pending[0].resolve(); md.pending[1].resolve();
  await assert.rejects(a, StaleSessionError);
  const r = await b;
  assert.equal(r.mirror, true);
  assert.equal(live(md.issued), 1);
});

test('switching releases the old stream before asking for the new one (one stream at a time)', async () => {
  const md = fakeDevices(); const cam = new CameraSession({ mediaDevices: md, video: fakeVideo() });
  const a = cam.start('environment'); await tick(); md.pending[0].resolve(); await a;
  const b = cam.start('user'); await tick();
  assert.equal(live(md.issued), 0, 'old stream stopped before the new request resolves');
  md.pending[1].resolve(); await b;
  assert.equal(live(md.issued), 1);
});

test('tokens: results of an older session are recognisably stale (AC-24)', async () => {
  const md = fakeDevices(); const cam = new CameraSession({ mediaDevices: md, video: fakeVideo() });
  const a = cam.start('environment'); await tick(); md.pending[0].resolve(); const ra = await a;
  const b = cam.start('user'); await tick(); md.pending[1].resolve(); const rb = await b;
  assert.equal(cam.isCurrent(ra.token), false);
  assert.equal(cam.isCurrent(rb.token), true);
});

test('a track ending on its own notifies once, only for the current session (AC-15)', async () => {
  const md = fakeDevices(); const ended = [];
  const cam = new CameraSession({ mediaDevices: md, video: fakeVideo(), onEnded: (t) => ended.push(t) });
  const a = cam.start('environment'); await tick(); md.pending[0].resolve(); const ra = await a;
  const b = cam.start('user'); await tick(); md.pending[1].resolve(); const rb = await b;
  md.issued[0].tracks[0].fire('ended');   // old session: ignored
  md.issued[1].tracks[0].fire('ended');   // current: reported
  assert.deepEqual(ended, [rb.token]);
  assert.notEqual(ra.token, rb.token);
});

test('permission errors propagate with their name; nothing is left running', async () => {
  const md = fakeDevices(); const cam = new CameraSession({ mediaDevices: md, video: fakeVideo() });
  const p = cam.start('environment'); await tick(); md.pending[0].reject('NotAllowedError');
  await assert.rejects(p, (e) => e.name === 'NotAllowedError');
  assert.equal(live(md.issued), 0);
  assert.equal(cam.pending, false);
});

test('a camera that never sends a picture times out and is released (no endless loading)', async () => {
  const md = fakeDevices();
  const cam = new CameraSession({ mediaDevices: md, video: fakeVideo({ dims: false }), timeoutMs: 50 });
  const p = cam.start('environment'); await tick(); md.pending[0].resolve();
  await assert.rejects(p, (e) => e.name === 'TimeoutError');
  assert.equal(live(md.issued), 0);
});

test('laptops (no facing mode reported) are mirrored like a selfie', async () => {
  const md = fakeDevices();
  md.getUserMedia = function (c) { const s = new FakeStream(undefined); s.tracks[0].getSettings = () => ({}); this.issued.push(s); return Promise.resolve(s); };
  const cam = new CameraSession({ mediaDevices: md, video: fakeVideo(), isMobile: false });
  const r = await cam.start('environment');
  assert.equal(r.mirror, true);
});
