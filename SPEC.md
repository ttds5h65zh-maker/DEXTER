# Perlée en lumière: specification

The single source of requirements. Observable checks are in `ACCEPTANCE.md`; progress and evidence in `STATUS.md`; vendored asset provenance in `ASSETS.md`.

## 1. Purpose and definition of done
A reliable live-presentation experience. A guest scans the QR code on the slide (or is handed the presenter's phone), understands the page, taps **Start try-on**, sees the default ring on their hand, customises it, and understands the idea of going from a shortlist to a boutique visit.

**Priorities, in order:** camera lifecycle → alignment → responsive tracking → privacy → a usable Browse. Every requested feature is a tracked requirement; visual refinements come incrementally.

**Done means:** every check in `ACCEPTANCE.md` is marked Passed, Failed or Not run, with evidence. Headless emulation is never reported as physical-device verification.

## 2. Constraints
- **Static site:** HTML, CSS and JS modules, with no production build and no backend. Local test and generation tools are allowed (project-local, or the Python venv). Ask before any global install.
- **Original jewellery designs** inspired by golden beads. No Van Cleef & Arpels logos, product photos or copied product designs. The landing footer reads: "Concept prototype by Meridian Digital Team for the Perlée en lumière proposal. Not an official Van Cleef & Arpels experience."
- **Pinned and self-hosted runtime dependencies** (see `ASSETS.md`). No CDN substitution, placeholder model or missing asset.
- **Hosting:** GitHub Pages at `https://ttds5h65zh-maker.github.io/DEXTER/` (repository subpath). All asset URLs are relative. *Deviation:* the brief asks for a separate repository; the owner chose to keep DEXTER for now (decided 2 Dec 2026). Pages must point at branch `claude/keen-davinci-i91lhv`.

## 3. Privacy
- The camera starts only from an explicit tap. No audio is requested.
- **Zero app-initiated off-origin requests**, in normal operation and in error recovery. This includes attempted requests and worker activity.
- MediaPipe 1.2.3 ships a usage logger that POSTs to `odml.pa.googleapis.com` every 60 s and on close. It is disabled by a documented patch (see `ASSETS.md`), and a Content Security Policy blocks it as a second barrier.
- CSP (meta tag): `default-src 'self'`; scripts from self plus the hash of the inline import map; `'wasm-unsafe-eval'` for the WASM runtime; `connect-src 'self'`; images self, `data:` and `blob:`; no objects; `base-uri 'none'`.
- **Camera frames are never recorded, uploaded or persisted, and never used for thumbnails.** The auto-fit and light estimate read a small in-memory crop and discard it.
- **No persistence of user data:** no cookies, localStorage, IndexedDB or service worker. The shortlist lives in memory only. Ordinary HTTP caching of public static assets is fine.
- The landing privacy note: "The camera only starts when you tap. Everything is processed on your phone. Nothing is recorded, uploaded or stored."

## 4. Screens and interactions
- **Landing:** the title "Perlée *en lumière*", "Try on the golden beads", **Start try-on**, **Browse without camera**, the privacy note and the footer. It renders instantly; the hand model loads in the background.
- **Try-on:**
  - Full-screen camera, rear preferred (not mandatory), with a flip button to the front camera (mirrored).
  - Top bar: Back, title, flip.
  - The calm hint "Hold up your hand, fingers relaxed and slightly apart" appears when no hand is seen.
- **Control panel:**
  - **Compact initially:** Metal row plus a **Customise** toggle. **Expanded** adds Piece (Ring / Bracelet / Both), Designs, Fingers, **Fit** (bounded size adjustment, ±10%) and **Reset look**.
  - The heart button and the **My shortlist** button (with a count) sit above the panel.
  - In landscape the panel is on the right edge.
- **Defaults:** Ring, Signature, ring finger, yellow gold.
- **Designs:**
  - Up to 3 distinct designs; selection order is stacking order, shown as badges 1–3.
  - Badge 1 sits nearest the finger base, and for bracelets nearest the hand.
  - A 4th tap keeps the current selection and shows "Choose up to 3." At least one design always stays selected.
  - The same ordered stack applies to every selected finger and to the bracelet.
- **Mix:** cycles yellow → rose → white in stack order, restarting for each finger's stack and for the bracelet stack.
- **Shortlist:**
  - The heart saves the current configuration (piece, designs, fingers, metal). Duplicates are not saved. A product-only thumbnail is optional and not implemented.
  - Tapping a saved look restores every setting.
  - The **Book a boutique visit** sheet reads: "In the live experience, your shortlist goes to a boutique advisor who prepares these pieces for your visit." **Speak to an advisor** shows a thank-you making clear that nothing was sent.
- **Reset look** (for the next guest on the presenter's phone): restores the defaults, clears the auto-fit and Adjust fit, and clears the shortlist. The model is not reloaded.
- **Browse without camera:**
  - A product-shot turntable on ivory with the selected design stack and the bangle stack. Drag to spin. Designs and Metal controls, plus the heart and shortlist.
  - It works without the hand model and stays reachable while camera permission is pending or has failed.
- **Errors:**
  - Permission denied, no camera, camera busy, interrupted stream, failed switch, model failure, WebGL context loss: each gets a clear message with recovery actions (Try again or Restart, plus Browse). Loading never hangs indefinitely: the loader offers Browse after 10 s; a model download that receives no bytes for 30 s is abandoned, and the whole load (model, WASM runtime, graph) gives up after 180 s, each with a clear "didn’t finish loading" message. Any failure releases the camera at once.
  - In-app browsers (detected by user agent, as a hint alongside capability checks) get "Open this page in Safari or Chrome" with **Copy link**. Browse stays available.
- **Navigation:** the phone's Back button returns to the landing screen (History API). A refresh lands on the landing screen. No server rewrites.
- **Hidden URL options** (diagnostics only; they never change production behaviour without the parameter): `?debug` shows metrics and fit scan lines; `?classic` switches off the advanced tracking features; `?quality=high|medium|low` pins a quality tier.

## 5. Camera and application lifecycle
- At most **one** active camera stream, **one** inference owner and **one** scheduled processing loop.
- Each start or flip gets a **session token**. Tracks returned by an obsolete request are stopped immediately. Results from a previous session, orientation or source size are rejected, and MediaPipe's temporal state is reset on such a change.
- Frames are processed only once the video is playing with valid dimensions.
- **One repeatable cleanup path** for exit, backgrounding, camera switch and failure: cancel the frame callbacks, stop all tracks, detach the video, release the wake lock and clear the overlay.
- Returning from the background requires the visible **Resume camera** action.
- Wake Lock is best effort; a rejection or release never breaks anything.

## 6. Coordinate spaces and frame timing
| Space | Units | Notes |
|---|---|---|
| Video frame | source pixels (videoWidth × videoHeight) | auto-fit samples here |
| Normalised landmarks | 0..1 of the video frame, z relative | MediaPipe output; used for screen anchoring |
| World landmarks | metres, hand-centred | only *differences* are used (orientation, foreshortening) |
| Screen / CSS | CSS px, origin top-left | `object-fit: cover` mapping (`js/mapping.js`) |
| Scene | CSS px, origin centre, y up, z towards viewer | orthographic camera; 1 unit = 1 CSS px |
| Jewellery | inside radius = 1 | millimetre specs in `js/jewellery.js` |

- **Cover mapping:** s = max(W/vw, H/vh); offsetX = (W − vw·s)/2; offsetY = (H − vh·s)/2. Device pixels exist only inside the renderer.
- **Mirroring is applied exactly once per layer:** CSS `scaleX(-1)` on the `<video>`, a negative x scale on the synced video plane, and x → W − x for landmarks.
- **Frame timing:**
  - Frames get increasing IDs and timestamps. At most one inference runs at a time; busy frames are skipped, never queued.
  - Detection and rendering run in the same callback with no `await` between them. In synced mode the camera image is uploaded in that same callback. This is an *association by callback*, not a guarantee that the browser presents the identical frame, so it is not called "perfect synchronisation".
  - The loop is driven by `requestVideoFrameCallback`, with a `requestAnimationFrame` plus `currentTime` fallback.
- **Metrics, measured separately:** camera frame rate, tracking update rate, inference duration, completed render rate, and pose age (the end of rendering that frame's pose minus the frame's capture time where the browser reports it, otherwise its presentation time).

## 7. Jewellery, fit and rendering
- **Design data:** millimetre dimensions in one table (`SPECS` in `js/jewellery.js`); the ring inside is Ø17.3 mm, the bangle inside Ø58 mm. Geometry is normalised to inside radius = 1 and labelled as such. Each piece reports its full axial envelope (`width`) for stacking.
- **Beads:** identical geodesic spheres. On oval bangles, bead centres follow the oval path and the beads stay spherical; the group is never scaled non-uniformly.
- **Detail:** bead detail follows on-screen size, with hysteresis, capped by the quality tier. Geometry is cached.
- **Placement:**
  - The ring stack is centred 40% of the way from MCP to PIP, oriented by world-landmark differences, with a stable fallback for degenerate bases.
  - Size comes from knuckle width and hand length, foreshortening-corrected, plus auto-fit (clamped 0.82–1.2) and Adjust fit (±10%).
  - Fitting resets when the likely hand identity changes (a handedness change, or the hand gone for over 1.5 s).
  - Bracelet placement and size are visual estimates.
- **Occlusion:** depth-only tapered finger cylinders (filling a worn ring at 1.05× its inside radius) and an oval wrist occluder. A soft contact shadow sits under each ring.
- **Smoothing:** One Euro on landmarks (speed in hand-widths per second), a separate filter on ring size, and hold 250 ms then fade 350 ms when tracking drops.
- **Look:**
  - Neutral tone mapping, exposure 1.45, bare polished metal (roughness 0.035 / 0.045).
  - Golds: yellow #F2BA66, rose #EDA889, white #E9E8E4.
  - Lighting is Poly Haven "Studio Small 03" (1k, CC0) with a warm lift and glint lamps, rendered into a 512 px PMREM. Argument order checked against three r187: `fromScene(scene, sigma, near, far, { size })`. The built-in studio is the fallback.
  - Stones are an artistic approximation: flat-shaded lathe brilliant, IOR 2.42, slight iridescence, no transmission or dispersion.
- **Camera image protection:** the synced video plane is not tone-mapped, exposed, tinted or glowed. Verified by comparing pixels against the native video.
- **Glow:** jewellery only, with depth occluders present, thresholded on linear HDR before tone mapping. Hidden jewellery produces no glow.
- **Room light matching:** conservative, based on the overall exposure and grey-world colour of the surroundings (the whole frame minus the hand's bounding box, so skin tone has no influence), never an assumed skin colour. Bounded (intensity ×0.7–1.1, tint ±6%), temporally smoothed, confidence-gated, falling back to neutral when there is too little surrounding area or the reading is clipped.
- **Quality tiers:** high (pixel ratio 2, glow, 512 px), medium (1.5, 512), low (1, 256). Unless a tier is pinned (`?quality=`), the app steps down one tier when it renders fewer than 80% of the frames its camera delivers for 3 s, after a 4 s warm-up (and a fresh warm-up after each step). Comparing against the camera's own rate means a camera slowed by low light is not taken for a slow phone; below 10 camera fps nothing is judged.
- **Animations:** subtle, respecting `prefers-reduced-motion` (fades only).

## 8. Verification layers
1. **Deterministic unit tests** (`node --test tests/unit`): mapping, mirroring, stack and Mix order, design limits, lifecycle tokens and cleanup, smoothing resets, loss and recovery timing.
2. **Real MediaPipe inference** on the fixtures (`tests/e2e`): both hands, orientations, low light, coloured background, maximum stack, synthetic motion of a still photo, lifecycle stress, failure injection, privacy audit.
3. **Physical devices** (iPhone Safari, Android Chrome) using the checklist in `ACCEPTANCE.md`.

Fixtures and diagnostics stay out of production behaviour. Mocked tracking is never reported as real inference.

## 9. Assumptions and decisions
- A1. The newest instructions win over earlier conflicting ones. That covers the compact panel, Reset look, Adjust fit and restoring looks, which supersede "no new buttons or layout changes", and hold-then-fade, which supersedes "hide instantly".
- A2. Reset look also clears the shortlist, because it is meant for the next guest.
- A3. The optional product-only thumbnail is not implemented; looks are shown as text with a metal swatch.
- A4. Target browsers: iOS Safari 16.4+ and current Chrome. MediaPipe 1.2.3 ships only a WebAssembly SIMD build (Safari 16.4+, Chrome 91+). The CSP's `'wasm-unsafe-eval'` source is assumed supported by these browsers (per MDN's compatibility data: Chrome 97+, Safari 16+; not re-verified on devices). A browser that ignored it would block WASM compilation, which shows the "Hand tracking could not start" message with Browse. Older browsers are out of scope.
- A5. Test images are Google MediaPipe test assets with no per-file licence stated. They are flagged in `ASSETS.md`; to be replaced by the presenter's own hand photos or video when provided.
