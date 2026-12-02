// Loss/recovery timing (SPEC.md §7): hold, fade out, fade back in from where it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Presence } from '../../js/presence.js';

function run(p, frames) {
  return frames.map(([seen, t]) => ({ t, ...p.update(seen, t) }));
}

test('first sight: "appeared" once, then fades in over FADE_IN', () => {
  const p = new Presence({ holdMs: 250, fadeOutMs: 350, fadeInMs: 380 });
  const r = run(p, [[true, 0], [true, 100], [true, 200], [true, 300], [true, 400], [true, 500]]);
  assert.equal(r[0].appeared, true);
  assert.ok(r.slice(1).every((x) => !x.appeared));
  assert.equal(r[0].alpha, 0);
  assert.ok(r[3].alpha > 0.7 && r[3].alpha < 0.8);
  assert.equal(r[5].alpha, 1);
});

test('a drop shorter than HOLD keeps the jewellery exactly as it was', () => {
  const p = new Presence();
  for (let t = 0; t <= 1000; t += 33) p.update(true, t);
  const before = p.alpha;
  const r = run(p, [[false, 1100], [false, 1200], [true, 1233]]);
  assert.equal(r[0].state, 'holding');
  assert.equal(r[1].alpha, before);
  assert.equal(r[2].appeared, false);
});

test('a longer drop holds for 250 ms, then fades out over 350 ms, then reports "gone" once', () => {
  const p = new Presence({ holdMs: 250, fadeOutMs: 350, fadeInMs: 380 });
  for (let t = 0; t <= 1000; t += 33) p.update(true, t);
  const out = [];
  for (let t = 1033; t <= 1700; t += 33) out.push({ t, ...p.update(false, t) });
  const holding = out.filter((x) => x.state === 'holding');
  assert.ok(holding.every((x) => x.alpha === 1) && holding.at(-1).t < 1000 + 250 + 33);
  const fading = out.filter((x) => x.state === 'fading');
  for (let i = 1; i < fading.length; i++) assert.ok(fading[i].alpha < fading[i - 1].alpha);
  const goneAt = out.findIndex((x) => x.gone);
  assert.ok(goneAt > 0);
  assert.equal(out.filter((x) => x.gone).length, 1);
  const tGone = out[goneAt].t - 1000;
  assert.ok(tGone >= 250 + 350 - 40 && tGone <= 250 + 350 + 70, `gone after ${tGone} ms`);
});

test('the hand returning mid-fade fades back in from the current level (no blink, no "appeared")', () => {
  const p = new Presence({ holdMs: 250, fadeOutMs: 350, fadeInMs: 380 });
  for (let t = 0; t <= 1000; t += 33) p.update(true, t);
  let last;
  for (let t = 1033; t <= 1400; t += 33) last = p.update(false, t);
  assert.equal(last.state, 'fading');
  const mid = last.alpha;
  const back = p.update(true, 1433);
  assert.equal(back.appeared, false);
  assert.ok(back.alpha >= mid && back.alpha < 1);
});

test('classic mode (no hold, no fade-out) hides on the first missed frame', () => {
  const p = new Presence({ holdMs: 0, fadeOutMs: 0, fadeInMs: 380 });
  for (let t = 0; t <= 1000; t += 33) p.update(true, t);
  const r = p.update(false, 1033);
  assert.equal(r.state, 'hidden');
  assert.equal(r.gone, true);
});
