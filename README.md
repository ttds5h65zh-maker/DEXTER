# Perlée en lumière: live virtual try-on (concept prototype)

A mobile web app that puts an original golden-bead ring and bangle on your hand in real time, using the phone camera.
It was built for the Meridian Digital Team's "Perlée en lumière" campaign proposal.
**This is not an official Van Cleef & Arpels experience.** The jewellery is an original 3D design inspired by golden beads.

- Four original bead designs (Signature, Beads, Twin, Lumière), each as a ring and a bangle. You can stack up to 3 designs per finger and on the wrist, in yellow, rose or white gold, or a Mix that alternates them.
- Static site: HTML, CSS and JS modules. No build step, no backend.
- Hand tracking: MediaPipe Tasks Vision `HandLandmarker` 1.2.3 (VIDEO mode, GPU with CPU fallback, one hand).
- Rendering: Three.js 0.187.0 with an orthographic camera aligned to the cover-fitted video, PBR gold lit by a CC0 photo-studio HDR (a built-in `RoomEnvironment` studio until it loads, or if it can't), and depth-only occluders that hide the back of each band.
- Privacy: everything runs on the phone. There are no analytics and no cookies, nothing is stored, and the page makes no requests to other sites (MediaPipe's built-in usage logging is patched out, and the CSP blocks other origins as a second barrier). All libraries, the model, the fonts and the HDR are hosted in this repo. The camera stops when you leave the try-on or hide the tab.

**Project documents:** requirements in [`SPEC.md`](SPEC.md), observable checks in [`ACCEPTANCE.md`](ACCEPTANCE.md), progress and test evidence (Passed / Failed / Not run) in [`STATUS.md`](STATUS.md), and every third-party file's version, source, licence and checksum in [`ASSETS.md`](ASSETS.md).

## Jewellery rendering

- **Model:** each band is lathe-turned from a millimetre cross-section, with fine rounded rims, bead seats, a gently domed centre band, softened edges and a comfort-fit inside. It's scaled so the inside diameter matches the measured finger (reference ring: Ø17.3 mm inside, Signature 4.0 mm wide, beads Ø0.84 mm). Beads are identical geodesic spheres on exact circles, with no seam or pole. Their detail rises with on-screen size, so no facets show up close and tiny beads stay cheap.
- **Gold:** bare polished metal (metalness 1, roughness 0.035 band / 0.045 beads, no clearcoat, which tested no better). Warm 18k yellow, rose and white tones were chosen side by side under **Neutral** tone mapping (built for accurate product colour). ACES was warmer but drifted towards bronze.
- **Light:** the reflection map is a real photo studio, *Studio Small 03* by [Poly Haven](https://polyhaven.com/a/studio_small_03) (CC0, 1k HDR, 1.7 MB, in `env/`). It's drawn with a gentle warm "bounce card" lift and three tiny bright lamps for a glint on every bead, and rendered at 512 px per face (a 1k panorama alone would give only 256). It downloads in the background after the hand model. Until it arrives, a built-in studio is used and then swapped out.
- Reflections turn with the hand and with its position in the frame, the way a real lens sees them.
- **Glow:** only the brightest glints get a fine halo. The jewellery is rendered alone in HDR, thresholded, blurred and added back softly.
- **Fit:** the occluder is a tapered finger shape that, where a ring is worn, fills it and bulges 5% against the band as soft skin does. Below that is a soft contact shadow. Ring size has its own smoothing.
- **Tracking drops:** the jewellery holds still for 0.25 s, then fades out over 0.35 s. If the hand returns, it fades back in from wherever it had got to.
- **Quality tiers:** full (2× resolution, glow), lighter (1.5×) and lightest (1×, simpler beads, smaller reflection map). After a 4 s warm-up, it steps down one tier quietly if it keeps rendering fewer than 80% of the frames the camera delivers for 3 s (so a camera slowed by low light isn't mistaken for a slow phone). `?quality=high|medium|low` pins a tier for testing.

## Animations

All of this is quiet and short, and respects the phone's **Reduce Motion** setting (no sliding then, only fades):

- **Ring:** when you add a finger or design while your hand is in view, the ring slides onto the finger from the fingertip side and settles. Bangles slide down over the hand onto the wrist.
- **Highlight sweep:** whenever jewellery appears, the studio reflections turn slightly and ease back, so a highlight glides across the gold.
- **Metal:** changing metal blends the colour over about half a second.
- **Landing:** the title, buttons and note rise in one after another, the gold beads pop in, a slow glint travels along them, and a soft sheen crosses *Start try-on* now and then.
- **Interface:** screens glide in, the top bar and controls settle into place, selected options get a gentle "pick", saving a look bursts a few gold beads from the heart and bumps the counter, sheets glide up with their rows one by one, and the hint breathes softly.
- **Browse:** new designs fade and scale in with a short extra turn and a highlight sweep. A metal change blends in place.

## Tracking engine

- **Frame-synced video:** the camera frame is drawn in the same WebGL canvas as the jewellery, inside a `requestVideoFrameCallback` loop, together with the ring placed from that frame's landmarks. Picture and ring are shown in step; smoothing and detection time still add a little lag on fast moves. If detection is slow (averaging over 45 ms after 30 frames), it falls back to the live `<video>`. Frame IDs, at most one detection in flight, and separate camera / tracking / render rates and pose age are reported with `?debug`.
- **Auto-fit** (`js/fit.js`): about 10 times a second, it scans across each ringed finger in a small crop of the frame and finds the finger's edges (the sharpest colour change on each side). The measured width and centre are median-filtered over time and clamped (×0.82–1.2 size, ±25% offset), so the ring follows the measured finger. Your manual **Fit** setting (±10%) is kept when the automatic fit is re-measured.
- **3D tilt:** the tilt towards or away from the camera, and the hand size, use MediaPipe's world landmarks. This corrects foreshortening when the hand turns.
- **Smoothing:** a One Euro filter with speed measured in hand-widths per second. It is steady when still and quick when moving.
- **Light matching:** the gold's brightness and colour follow the room's light, read from the surroundings (the frame minus the hand), never from skin, so it doesn't depend on skin tone. It is bounded (×0.7–1.1 brightness, ±6% tint), smoothed, ignores unreliable readings and drifts back to neutral without them. The camera picture itself is never tone-mapped, tinted or glowed.
- **`?classic`** in the link switches all of this off and restores the previous engine. **`?debug`** shows fps, detection time, the auto-fit ratios and the scan lines.
- LiDAR: browsers don't expose the iPhone's depth sensor to web pages, so the depth tilt comes from MediaPipe's 3D hand model instead.

## Run it locally (laptop webcam)

Browsers only allow the camera on `https://` or `http://localhost`, so use a local server (opening the file directly won't work):

```bash
cd DEXTER
python3 -m http.server 8000
```

Then open <http://localhost:8000> in Chrome or Safari and tap **Start try-on**.
Add `?debug` to the address (<http://localhost:8000/?debug>) to show an FPS counter.

## Tuning the fit

All placement and size factors sit at the top of [`js/overlay.js`](js/overlay.js) in `TUNING`:

| Constant | What it does |
|---|---|
| `RING_POSITION` | 0 = at the knuckle, 1 = at the first joint (default 0.40) |
| `FINGER_WIDTH` | finger diameter per finger, as a fraction of knuckle width |
| `RING_FIT` | ring inner radius ÷ finger radius |
| `STACK_GAP`, `BANGLE_GAP` | space between stacked rings / bangles |
| `CONTACT_SHADOW` | strength of the soft shadow where a ring meets the finger (0 = off) |
| `SYNC_VIDEO`, `AUTO_FIT`, `WORLD_TILT`, `LIGHT_MATCH` | the advanced engine features (all off with `?classic`) |
| `SMOOTH_MIN_CUTOFF`, `SMOOTH_BETA` | steadiness when still vs. responsiveness when moving |
| `BRACELET_POSITION`, `BRACELET_RADIUS` | where the bangle sits behind the wrist, and its size |

With `?debug`, you can also change them live from the browser console, e.g. `perlee.TUNING.RING_POSITION = 0.5`.

## Files

```
index.html             screens, import map, CSP
css/style.css          theme and animations
js/app.js              screens, controls, frame loop, debug diagnostics
js/camera.js           camera session: tokens, one cleanup path, late-answer handling
js/mapping.js          cover mapping, mirroring, orientation (pure, unit-tested)
js/frames.js           frame gate, metrics, quality governor (pure, unit-tested)
js/looks.js            designs, stacks, Mix, saved looks (pure, unit-tested)
js/presence.js         hold / fade timing when the hand is lost (pure, unit-tested)
js/lod.js              bead detail with hysteresis (pure, unit-tested)
js/light.js            bounded, smoothed room-light estimate (pure, unit-tested)
js/tracker.js          MediaPipe HandLandmarker (GPU → CPU fallback, load limits)
js/overlay.js          3D try-on: placement, occluders, glow (TUNING constants)
js/jewellery.js        original bead designs (ring + bangle), metals, studio lighting
js/fit.js              auto-fit: finger edge measurement + surroundings light reading
js/oneEuro.js          One Euro filter
js/browse.js           "Browse without camera" turntable
vendor/                three.js (MIT), MediaPipe tasks-vision + WASM (Apache-2.0, logging patched out)
models/                hand_landmarker.task (Apache-2.0, Google MediaPipe)
fonts/                 Cormorant Garamond, Jost (SIL Open Font License)
env/                   studio_small_03_1k.hdr: Poly Haven studio HDR (CC0)
qr/                    qr.png / qr.svg (ivory), qr-slide.png / qr-slide.svg (transparent, headline, no link)
tools/make_qr.py       regenerates the plain QR code for a given URL
tools/make_qr_slide.py regenerates the transparent slide version (needs fonttools + two TTF fonts)
tests/unit/            deterministic unit tests (node --test)
tests/e2e/             Playwright scripts: real MediaPipe inference on fixture photos, headless Chromium
tests/qr-verify.py     decodes every QR version
docs/evidence/         screenshots referenced from STATUS.md
```

## Tests

```bash
node --test tests/unit/*.test.mjs          # unit
node tests/e2e/journey.cjs                 # one E2E script (also lifecycle, features, failures, render, inference)
node tests/e2e/network-audit.cjs 75        # privacy: off-origin requests over 75 s
python3 -m venv .venv && .venv/bin/pip install segno pillow opencv-python-headless && .venv/bin/python tests/qr-verify.py
```

E2E runs are emulation (headless Chromium, software WebGL, a fake camera fed with photos). They are not phone verification; the physical phone checklist is in `ACCEPTANCE.md`.

## Regenerate the QR code

```bash
python3 -m venv .venv && .venv/bin/pip install segno pillow
.venv/bin/python tools/make_qr.py https://YOUR-USER.github.io/YOUR-REPO/
```
