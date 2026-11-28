# Perlée en lumière: live virtual try-on (concept prototype)

A mobile web app that puts an original golden-bead ring and bangle on your hand in real time, using the phone camera.
It was built for the Meridian Digital Team's "Perlée en lumière" campaign proposal.
**This is not an official Van Cleef & Arpels experience.** The jewellery is an original 3D design inspired by golden beads.

- Four original bead designs (Signature, Beads, Twin, Lumière), each as a ring and a bangle. You can stack up to 3 designs per finger and on the wrist, in yellow, rose or white gold, or a Mix that alternates them.
- Static site: HTML, CSS and JS modules. No build step, no backend.
- Hand tracking: MediaPipe Tasks Vision `HandLandmarker` 1.2.3 (VIDEO mode, GPU with CPU fallback, one hand).
- Rendering: Three.js 0.187.0 with an orthographic camera aligned to the cover-fitted video, PBR gold lit by `RoomEnvironment`, and depth-only occluders that hide the back of each band.
- Privacy: everything runs on the phone. There are no analytics and no cookies, and the page makes no requests to other sites. All libraries, the model and the fonts are hosted in this repo. The camera stops when you leave the try-on or hide the tab.

## Tracking engine

- **Frame-synced video:** the camera frame is drawn in the same WebGL canvas as the jewellery, inside a `requestVideoFrameCallback` loop, so the ring can't lag or slide off the finger. On slow devices (detection > 45 ms) it falls back to the live `<video>`.
- **Auto-fit** (`js/fit.js`): about 10 times a second, it scans across each ringed finger in a small crop of the frame and finds the finger's edges (the sharpest colour change on each side). The measured width and centre are median-filtered over time and clamped (±20% size, ±25% offset), so the ring hugs the actual finger.
- **3D tilt:** the tilt towards or away from the camera, and the hand size, use MediaPipe's world landmarks. This corrects foreshortening when the hand turns.
- **Smoothing:** a One Euro filter with speed measured in hand-widths per second. It is steady when still and quick when moving.
- **Light matching:** the gold's brightness and colour follow the room's light, measured from the skin.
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
index.html             screens + import map
css/style.css          theme
js/app.js              screens, camera, controls, frame loop
js/tracker.js          MediaPipe HandLandmarker (GPU → CPU fallback)
js/overlay.js          video↔screen mapping, ring/bangle placement, occluders (TUNING constants)
js/jewellery.js        original bead designs (ring + bangle), metals, studio lighting
js/fit.js              auto-fit: finger edge measurement + room light estimate
js/oneEuro.js          One Euro filter
js/browse.js           "Browse without camera" product-shot turntable
vendor/                three.js (MIT), MediaPipe tasks-vision + WASM (Apache-2.0)
models/                hand_landmarker.task (Apache-2.0, Google MediaPipe)
fonts/                 Cormorant Garamond, Jost (SIL Open Font License)
qr/                    qr.png / qr.svg (ivory), qr-slide.png / qr-slide.svg (transparent, headline, no link)
tools/make_qr.py       regenerates the plain QR code for a given URL
tools/make_qr_slide.py regenerates the transparent slide version (needs fonttools + two TTF fonts)
```

## Regenerate the QR code

```bash
python3 -m venv .venv && .venv/bin/pip install segno pillow
.venv/bin/python tools/make_qr.py https://YOUR-USER.github.io/YOUR-REPO/
```
