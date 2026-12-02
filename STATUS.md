# Status

- **Live URL:** https://ttds5h65zh-maker.github.io/DEXTER/. It serves this branch only once GitHub Pages points at `claude/keen-davinci-i91lhv`. As of 2 Dec 2026, Pages still serves another session's branch (`claude/charming-allen-36gbc5`), so the link does **not** show the try-on until the owner switches it.
- **Tested commit:** see "Handoff" at the bottom.
- **Known-good commits:** `c048cef` (before this hardening pass; the owner phone-tested `534c1ae`/`e2e2d1f`); `e106670` (hardening pass, first verified state); `3ff02f5` (before the review fixes).

## Stage log
| Date | Stage | Result |
|---|---|---|
| 2026-12-02 | SPEC, ACCEPTANCE, ASSETS, CLAUDE docs | written |
| 2026-12-02 | Privacy audit | **Found**: MediaPipe 1.2.3 usage logger POSTs to `odml.pa.googleapis.com` after ~60 s (the live build has had this since launch). Patched + CSP; re-audited clean |
| 2026-12-02 | Pure modules + unit tests (mapping, looks, presence, camera, frames, lod, light) | 46/46 pass |
| 2026-12-02 | Lifecycle hardening, frame gating, metrics, failure recovery | E2E lifecycle 14/14, failures 21/21 |
| 2026-12-02 | Features (compact panel, Choose up to 3, restore/reset look, Fit, Mix restart) | E2E features 20/20 |
| 2026-12-02 | Rendering (oval-path beads, LOD hysteresis, light matching, colour fidelity, glow occlusion) | E2E render 8/8 |
| 2026-12-02 | Real inference (both hands, both cameras, landscape, low light, coloured backgrounds, max stack, motion) | E2E inference (see AC-80/81) |
| 2026-12-02 | QR verification; slide QR regenerated with a full 4-module quiet zone | all versions decode |
| 2026-12-02 | Independent read-only review against SPEC/ACCEPTANCE (see below); 12 code findings fixed, evidence strengthened, docs corrected | unit 50/50; E2E journey 16/16, lifecycle 20/20, features 22/22, failures 24/24, render 9/9, inference 44/44; network audit 0 off-origin; QR 16/16 |

## Acceptance results
"Headless" = Chromium with software WebGL and real MediaPipe inference on fixture images. That is emulation, **not** physical-device evidence. Commands are in `CLAUDE.md`.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Passed (headless) | `journey`: texts exact; 0 camera requests before Start |
| AC-02 | Passed (headless) | `journey`: 1 request, `audio:false`, `facingMode ideal environment` |
| AC-03 | Passed (headless) | `journey`: ring · signature · ring · yellow |
| AC-04 | Passed (headless) | `journey`, `inference`: ring visible; stack centre at t = 0.40 of MCP→PIP, 0.2 ring-radii off-axis, nearest finger = ring |
| AC-05 | Passed (headless) | `inference`: front camera placement correct; picture pixel-mirrored (see run log) |
| AC-06 | Passed (headless) | `lifecycle`: 0 live tracks, loop stopped after exit |
| AC-07 | Passed (headless) | `lifecycle`: hidden → 0 tracks + Resume (with Browse); no auto-restart; Resume → 1 stream, exactly +1 loop start |
| AC-08 | Passed (headless) | `lifecycle`: 10 mixed cycles, max 1 live stream sampled every 25 ms throughout, exactly +10 loop starts, 0 duplicate frames; flip during an 8 s model load → 1 live stream, front camera, hand tracked |
| AC-09 | Passed (unit + headless) | `camera.test`: stale stream stopped; `lifecycle`: late answer after Browse → issued 1, live 0 |
| AC-10 | Passed (headless) | `failures`: NotAllowed / NotFound / NotReadable → titles + Try again + Browse |
| AC-11 | Passed (headless) | `failures`: Instagram UA → banner, message, Copy link, 0 camera requests, Browse opens |
| AC-12 | Passed (headless) | `failures`: model 404 → Browse renders |
| AC-13 | Passed (headless) | `failures`: model 404 → clear message, loader hidden, camera released before any tap; 25 s slow model → "Still preparing…" + Browse at 10 s; stalled model (stall limit 4 s via `?debug&stall=4`) → "Hand tracking didn’t finish loading", 0 live tracks |
| AC-14 | Passed (headless) | `failures`: `WEBGL_lose_context` → message, camera released; Restart → fresh context, tracking resumes |
| AC-15 | Passed (unit + headless) | `camera.test`; `lifecycle`: track `ended` → cleanup + "The camera stopped…" |
| AC-16 | Passed (headless) | `lifecycle`: "Waiting for camera access…" card with Browse |
| AC-20 | Passed (unit + headless) | `mapping.test`: 4 stage/source shapes × 2 mirror modes vs an independent CSS model; invertible. `inference`: in all 11 real-inference scenes (portrait 720×1280 and landscape 1280×720, both cameras), all 21 landmarks within 0.11–0.51 px of where the browser draws them, computed from the `<video>`'s CSS (object-fit, object-position, transform) |
| AC-21 | Passed (unit + headless) | `mapping.test`; `inference`: Right/Left handedness; both hands placed correctly in both camera modes |
| AC-22 | Passed (unit + headless) | `frames-lod-light.test`; `lifecycle`: frame IDs advance, 0 duplicates |
| AC-23 | Passed (unit + headless) | `frames-lod-light.test`; `lifecycle`: camera 2.7 fps, tracking 2.7 Hz, render 2.7 fps, inference 268 ms, pose age 290 ms, reported separately |
| AC-24 | Passed (unit + headless) | `camera.test` tokens; `lifecycle`: `setOptions` → `setGraph` (graph rebuilt) on the real library; tracking reset on Resume and on every one of the 10 cycles |
| AC-26 | Passed (unit + headless) | `frames-lod-light.test`: warm-up, low-light camera, 3 s window, brief dips. `lifecycle` (unpinned): no step during warm-up; a forced step-down decision lowers 2 → 1 → 0 and stops, tracking continues. Headless can't stand in for a slow phone, so the decision itself is forced there |
| AC-25 | Passed (unit) | `mapping.test`: degenerate basis keeps the previous Z; sign flips suppressed |
| AC-30 | Passed (unit + headless) | `looks.test`; `features`: badges 1-2-3, "Choose up to 3.", badge 1 nearest the knuckle (36.6 < 45.5 < 52.2 px) |
| AC-31 | Passed (headless) | `features`: identical ordered stacks on ring, middle and bracelet |
| AC-32 | Passed (unit + headless) | `looks.test`; `features`: f2ba66 / eda889 / e9e8e4 on every stack |
| AC-33 | Passed (unit + headless) | `features`: no duplicates; restore applies piece, designs, fingers, metal |
| AC-34 | Passed (headless) | `features`: defaults, empty shortlist, automatic fit reset, Fit 1.0 and slider 0, no second model request, tracking still running |
| AC-35 | Passed (headless) | `features`: compact → expanded → compact |
| AC-36 | Passed (headless) | `features`: 1.1 at +10, clamps 5 → 1.1, reset → 1; mirrored picture → Right→Left handedness, automatic fit re-measured, Fit stays 1.08 and slider 8 |
| AC-37 | Passed (headless) | `features`: exact text; advisor thank-you; 0 requests |
| AC-40 | Passed (headless) | `render`: uniform group and instance scales (anisotropy 0); band depth/width 0.84 |
| AC-41 | Passed (unit) | `frames-lod-light.test`: thresholds, tier cap, ±15% hysteresis |
| AC-42 | Passed (headless) | `render`: synced vs native video, mean diff 1.6 (background) and 1.1 (skin) out of 255; front camera 1.6 and 1.2 |
| AC-43 | Passed (headless) | `render`: visible ring glows (control, mean 1.3); a ring hidden behind its finger → diff 0 in 3 frozen-scene runs |
| AC-44 | Passed (headless) | `failures`: HDR 404 → built-in studio (gain 0.75), no notice |
| AC-45 | Passed (headless) | `failures`: fonts 404 → fallback fonts, tracking runs |
| AC-46 | Passed (unit + headless) | `frames-lod-light.test`: bounds, smoothing, gating, neutral fallback. `inference`: same scene with the hand darkened to 55% → intensity 1.077 vs 1.077, tint Δ 0.000 (both confident) |
| AC-50 | Passed (headless) | `network-audit 75`: 0 off-origin attempts (before the patch: 1 × POST odml.pa.googleapis.com/v1/log). Also 0 in every other suite, including all failure paths |
| AC-51 | Passed (headless) | CSP present; 0 violations in every suite |
| AC-52 | Passed (headless) | `features`: no cookies, local/session storage, IndexedDB or service worker |
| AC-53 | Passed (review + AC-50) | frames are read only into the in-memory fit crop (`fit.js`); nothing uploaded, stored or used for thumbnails |
| AC-60 | Passed (headless) | every suite serves the site under `/DEXTER/` |
| AC-61 | Passed (headless) | `journey`: Back from Try-on/Browse → landing (camera off); refresh → landing, no camera request |
| AC-62 | **Not run** | `tests/e2e/smoke-deployed.cjs` is ready. Blocked: Pages serves another branch, and this environment's network policy refuses `*.github.io` |
| AC-63 | Passed (URL deployment pending) | `qr-verify.py`: qr.png 23 px/module, qr-slide.png 26 px/module, 4-module quiet zones clear, all 16 renders decode (PNG, Chromium-rasterised SVGs, transparent art on ivory, sage, white). Re-check once the URL is live |
| AC-70 | **Not run** | iPhone Safari: needs the physical checklist in ACCEPTANCE.md |
| AC-71 | **Not run** | Android Chrome: same |
| AC-72 | **Not run** | device performance report; headless numbers below are not representative |
| AC-80 | Passed (headless) | `inference`: right and left hands, front camera, landscape, 45% light, red and sage backgrounds, 3 × 4 + bracelet; every stack on its own finger |
| AC-81 | Passed (headless) | `inference`: synthetic motion of a still photo, 32/32 samples tracked and on the ring finger |
| AC-82 | Passed (headless) | `features`: reduced motion → ring slide, bangle slide and highlight sweep 0; Browse spin and environment turn stay 0 after 3 s |

## Independent review (2 Dec 2026)
A read-only reviewer checked the code and evidence against SPEC.md and ACCEPTANCE.md. Findings and outcomes:

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | Flipping the camera while the model loads could leave no loop running | Flip restarts the loop once the tracker is ready and the loader is gone | `lifecycle` AC-08 flip-during-loading |
| 2 | After a tracker failure the camera could stay live | Load failure and failed recovery stop the try-on (camera released) before the message | `failures` AC-13 "released before any tap" |
| 3 | The model load had no timeout | Stall limit (30 s without bytes) and overall ceiling (180 s), with their own message | `failures` AC-13 stalled download |
| 4 | Quality step-down used frame interval, which mistakes a low-light camera for a slow phone and reacts to the first slow frame | `QualityGovernor`: render < 80% of camera fps for 3 s after a 4 s warm-up | unit + `lifecycle` AC-26 |
| 5 | Light matching read the hand crop, so it depended on skin tone | Reads the whole frame minus the hand box; null under 20% coverage | `inference` AC-46 skin-tone pair |
| 6 | A hand change reset the Fit value without updating the slider | Hand change re-measures only the automatic fit; resets notify the slider | `features` AC-36 |
| 7 | MediaPipe's tracking state was not reset for a new camera session | Track key includes the session token | `lifecycle` AC-24 |
| 8 | Browse could start spinning after being left while it was still loading | `wanted` flag checked after `ready` | code review (no dedicated test) |
| 9 | The wake lock could be kept after leaving the try-on | Released if the try-on has ended when it resolves | code review (headless has no wake lock) |
| 10 | The old `VideoTexture` kept its frame-callback chain after a context loss | Disposed on display loss | `failures` AC-14 restart |
| 11 | The Resume card had no Browse | Browse added | `lifecycle` AC-07 |
| 12 | Reduced motion still swept highlights and spun Browse | Sweep 0, no auto-spin | `features` AC-82 |
| — | Evidence gaps: AC-20 unit-only, AC-42 rear-only, AC-46 unit-only, AC-08 sampled only at cycle ends | E2E checks added (see the rows above) | |
| — | Docs: README claimed the ring "can't lag", light "measured from the skin", `RoomEnvironment` lighting and a 22 fps rule; ACCEPTANCE named missing test files; SPEC pose age, step-down and browser versions out of date | Corrected | README, ACCEPTANCE, SPEC, ASSETS, `overlay.js` header |

Unresolved: AC-62 (deployed smoke test) and AC-70/71/72 (phones); see Limitations.

## Performance (headless only; not a device measurement)
Software WebGL in a container, quality tier "low": camera about 3 fps, tracking about 2.7 Hz, inference about 230–270 ms, pose age about 250–290 ms. Headless detection is slow enough to trip the slow-phone fallback to the plain `<video>` after 30 frames; `render` re-allows the synced picture with a `?debug` hook for its comparisons. This measures the test machine, not a phone. AC-72 needs the device session (record the device, OS/browser, tier, pieces and duration).

## Limitations and open items
1. **Deployment:** the owner must point Pages at `claude/keen-davinci-i91lhv`. The deployed smoke test (AC-62) can then run from any machine with access to github.io (blocked from this environment).
2. **Physical devices** (AC-70/71/72) are pending.
3. **Fixtures:** the test photos are Google MediaPipe test assets without a per-file licence (ASSETS.md). Replace them with the presenter's own hand photos or a short clip when available. The "moving clip" is synthetic motion of a still photo, not real hand motion.
4. **Frame association:** detection and rendering run in the same callback with no `await`, and the synced video is uploaded in that callback. Browsers don't guarantee that this is the exact frame inference saw, so the synchronisation is close, not provably frame-exact.
5. **CSP:** `'wasm-unsafe-eval'` is assumed supported by the target browsers (SPEC A4; MDN lists Chrome 97+, Safari 16+; not verified on devices). MediaPipe 1.2.3 needs WebAssembly SIMD anyway (Safari 16.4+, Chrome 91+).
6. **Bracelet** placement and size are visual estimates (no wrist measurement).
7. **Separate repository:** deferred by the owner. DEXTER is shared with another project, and that is how Pages was taken over.

## Handoff
- **Tested code:** `render` ran on exactly this code (`c21c5b5` plus this note). Journey, lifecycle, failures and the network audit ran on `8f7d783`, which differs only by the `?debug`-only `allowSync` hook. Features and inference ran just before that commit, which added `governor` under `?debug` and reworded the `overlay.js` header comment. Unit tests and QR don't load `app.js`. None of these differences changes what a guest sees.
- **Next steps for the owner:** switch Pages to `claude/keen-davinci-i91lhv`; run `node tests/e2e/smoke-deployed.cjs` from a machine that can reach github.io (AC-62); run the phone checklist on an iPhone and an Android phone (AC-70/71/72); optionally supply your own hand photos to replace the fixtures.
