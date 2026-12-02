# Status

- **Live URL:** https://ttds5h65zh-maker.github.io/DEXTER/. It serves this branch only once GitHub Pages points at `claude/keen-davinci-i91lhv`. As of 2 Dec 2026, Pages still serves another session's branch (`claude/charming-allen-36gbc5`), so the link does **not** show the try-on until the owner switches it.
- **Tested commit:** see "Handoff" at the bottom.
- **Known-good commits:** `c048cef` (before this hardening pass; the owner phone-tested `534c1ae`/`e2e2d1f`); `e106670` (hardening pass, first verified state).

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
| AC-07 | Passed (headless) | `lifecycle`: hidden → 0 tracks + Resume; no auto-restart; Resume → 1 stream, 1 loop |
| AC-08 | Passed (headless) | `lifecycle`: 10 mixed cycles, max 1 live stream, 0 duplicate frame processing |
| AC-09 | Passed (unit + headless) | `camera.test`: stale stream stopped; `lifecycle`: late answer after Browse → issued 1, live 0 |
| AC-10 | Passed (headless) | `failures`: NotAllowed / NotFound / NotReadable → titles + Try again + Browse |
| AC-11 | Passed (headless) | `failures`: Instagram UA → banner, message, Copy link, 0 camera requests, Browse opens |
| AC-12 | Passed (headless) | `failures`: model 404 → Browse renders |
| AC-13 | Passed (headless) | `failures`: model 404 → clear message, loader hidden, camera released; 25 s slow model → "Still preparing…" + Browse at 10 s |
| AC-14 | Passed (headless) | `failures`: `WEBGL_lose_context` → message, camera released; Restart → fresh context, tracking resumes |
| AC-15 | Passed (unit + headless) | `camera.test`; `lifecycle`: track `ended` → cleanup + "The camera stopped…" |
| AC-16 | Passed (headless) | `lifecycle`: "Waiting for camera access…" card with Browse |
| AC-20 | Passed (unit) | `mapping.test`: 4 stage/source shapes × 2 mirror modes vs an independent CSS model; invertible |
| AC-21 | Passed (unit + headless) | `mapping.test`; `inference`: Right/Left handedness; both hands placed correctly in both camera modes |
| AC-22 | Passed (unit + headless) | `frames.test`; `lifecycle`: frame IDs advance, 0 duplicates |
| AC-23 | Passed (headless) | `lifecycle`: camera/tracking/render rates, inference ms and pose age reported separately |
| AC-24 | Passed (unit + headless) | `camera.test` tokens; `lifecycle`: `setOptions` → `setGraph` (graph rebuilt) on the real library |
| AC-25 | Passed (unit) | `mapping.test`: degenerate basis keeps the previous Z; sign flips suppressed |
| AC-30 | Passed (unit + headless) | `looks.test`; `features`: badges 1-2-3, "Choose up to 3.", badge 1 nearest the knuckle (36.6 < 45.5 < 52.2 px) |
| AC-31 | Passed (headless) | `features`: identical ordered stacks on ring, middle and bracelet |
| AC-32 | Passed (unit + headless) | `looks.test`; `features`: f2ba66 / eda889 / e9e8e4 on every stack |
| AC-33 | Passed (unit + headless) | `features`: no duplicates; restore applies piece, designs, fingers, metal |
| AC-34 | Passed (headless) | `features`: defaults, empty shortlist, Fit 1.0, no second model request, tracking still running |
| AC-35 | Passed (headless) | `features`: compact → expanded → compact |
| AC-36 | Passed (headless) | `features`: 1.1 at +10, clamps 5 → 1.1, reset → 1 |
| AC-37 | Passed (headless) | `features`: exact text; advisor thank-you; 0 requests |
| AC-40 | Passed (headless) | `render`: uniform group and instance scales (anisotropy 0); band depth/width 0.84 |
| AC-41 | Passed (unit) | `frames-lod-light.test`: thresholds, tier cap, ±15% hysteresis |
| AC-42 | Passed (headless) | `render`: synced vs native video, mean diff 1.6 (background) and 1.1 (skin) out of 255 |
| AC-43 | Passed (headless) | `render`: visible ring glows (control, mean 1.3); a ring hidden behind its finger → diff 0 in 3 frozen-scene runs |
| AC-44 | Passed (headless) | `failures`: HDR 404 → built-in studio (gain 0.75), no notice |
| AC-45 | Passed (headless) | `failures`: fonts 404 → fallback fonts, tracking runs |
| AC-46 | Passed (unit) | `frames-lod-light.test`: bounds, smoothing, gating, neutral fallback, whole-crop input |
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
| AC-82 | Passed (headless) | `features`: reduced motion → slide distance 0 |

## Performance (headless only; not a device measurement)
Software WebGL in a container, quality tier "low": camera about 3 fps, tracking about 2.8 Hz, inference about 250 ms, pose age about 280 ms. This measures the test machine, not a phone. AC-72 needs the device session (record the device, OS/browser, tier, pieces and duration).

## Limitations and open items
1. **Deployment:** the owner must point Pages at `claude/keen-davinci-i91lhv`. The deployed smoke test (AC-62) can then run from any machine with access to github.io (blocked from this environment).
2. **Physical devices** (AC-70/71/72) are pending.
3. **Fixtures:** the test photos are Google MediaPipe test assets without a per-file licence (ASSETS.md). Replace them with the presenter's own hand photos or a short clip when available. The "moving clip" is synthetic motion of a still photo, not real hand motion.
4. **Frame association:** detection and rendering run in the same callback with no `await`, and the synced video is uploaded in that callback. Browsers don't guarantee that this is the exact frame inference saw, so the synchronisation is close, not provably frame-exact.
5. **CSP:** `'wasm-unsafe-eval'` is assumed supported (iOS 16.4+, Chrome 95+). MediaPipe 1.2.3 needs WebAssembly SIMD anyway.
6. **Bracelet** placement and size are visual estimates (no wrist measurement).
7. **Separate repository:** deferred by the owner. DEXTER is shared with another project, and that is how Pages was taken over.
