# Acceptance checks

Each check is observable and names its evidence. Results live in `STATUS.md` as **Passed**, **Failed** or **Not run**. "Unit" means `node --test tests/unit/*.test.mjs` (file names in backticks). "E2E" means the Playwright scripts in `tests/e2e`, which run **real MediaPipe inference** on fixture images in headless Chromium (software WebGL). E2E is emulation, never physical-device evidence. "Phone" means the physical checklist below.

## Core journey
| ID | Check | Evidence |
|---|---|---|
| AC-01 | Landing shows title, "Try on the golden beads", Start try-on, Browse without camera, privacy note, footer; no camera request before tapping Start | E2E `journey` |
| AC-02 | Tapping Start requests video only (`audio: false`), rear camera preferred | E2E `journey` |
| AC-03 | Defaults: Ring · Signature · ring finger · yellow gold | E2E `journey` |
| AC-04 | With a hand in view, the Signature ring renders on the ring finger, between knuckle and first joint | E2E `inference` |
| AC-05 | Flip switches to the front camera; video and overlay mirrored exactly once; the ring stays on the same finger | Unit `mapping` + E2E `inference` |
| AC-06 | Exit stops every camera track and the processing loop | E2E `lifecycle` |
| AC-07 | Hidden page: zero live tracks while hidden; returning shows Resume camera (plus Browse) and does not restart the camera by itself; resuming starts exactly one loop | E2E `lifecycle` |
| AC-08 | 10 cycles of start/stop, flip and background/resume: at most 1 live stream at any moment (sampled every 25 ms) and exactly one loop start per (re)start; flipping while the model is still loading still ends in a working try-on | E2E `lifecycle` |
| AC-09 | Exiting while permission is pending: tracks from the late answer are stopped immediately | Unit `camera` + E2E `lifecycle` |
| AC-10 | Permission denied / no camera / camera busy each give a clear message plus Try again and Browse | E2E `failures` |
| AC-11 | In-app browser user agent shows "Open this page in Safari or Chrome" with Copy link; Browse still opens | E2E `failures` |
| AC-12 | Browse works when the hand model cannot load | E2E `failures` |
| AC-13 | Model failure shows a clear message with recovery and releases the camera at once; a slow download offers Browse after 10 s; a stalled download gives up with its own message (stall limit 30 s, overall ceiling 180 s; shortened in tests via `?debug&stall=`) | E2E `failures` |
| AC-14 | WebGL context loss → clear message → Restart works | E2E `failures` |
| AC-15 | A camera track ending unexpectedly → cleanup + Resume camera | E2E `lifecycle` |
| AC-16 | Browse stays reachable while camera permission is pending | E2E `lifecycle` |

## Coordinates and timing
| ID | Check | Evidence |
|---|---|---|
| AC-20 | Cover mapping correct for wider and taller sources (horizontal and vertical offsets) and invertible; with real inference, every landmark lands within 3 px of where the browser draws that point of the `<video>` (computed independently from its CSS) | Unit `mapping` + E2E `inference` |
| AC-21 | Mirroring applied once; left and right hands land on the right fingers in both camera modes | Unit `mapping` + E2E `inference` |
| AC-22 | Frame IDs strictly increase; at most one inference in flight; busy frames skipped, never queued | Unit `frames-lod-light` + E2E `lifecycle` |
| AC-23 | Camera fps, tracking rate, inference ms, render rate and pose age reported separately (`?debug`) | Unit `frames-lod-light` + E2E `lifecycle` |
| AC-24 | After a camera switch or source-size change, no result from the old session is applied, and every new camera session resets MediaPipe's tracking state | Unit `camera` + E2E `lifecycle` |
| AC-25 | Degenerate orientation (finger pointing at the camera) gives no sudden 180° flip | Unit `mapping` |
| AC-26 | Quality steps down only after a 4 s warm-up, when rendering stays below 80% of the camera's own frame rate for 3 s; one tier at a time, never below the lowest | Unit `frames-lod-light` + E2E `lifecycle` |

## Customisation
| ID | Check | Evidence |
|---|---|---|
| AC-30 | Up to 3 designs; selection order = badge order; badge 1 nearest the finger base; a 4th tap shows "Choose up to 3." and keeps the selection; at least 1 always selected | Unit `looks` + E2E `features` |
| AC-31 | The same ordered stack on every selected finger; the bracelet uses the same designs | Unit `looks` + E2E `features` |
| AC-32 | Mix = yellow, rose, white in stack order, restarting per finger and for the bracelet | Unit `looks` |
| AC-33 | Saved looks store configuration only; no duplicates; tapping a look restores every setting | E2E `features` |
| AC-34 | Reset look restores the defaults and clears the automatic fit, the manual Fit (slider back to 0) and the shortlist, without reloading the model | E2E `features` |
| AC-35 | Compact panel at start; Customise expands to full controls and collapses again | E2E `features` |
| AC-36 | Adjust fit is bounded (±10%) and resets; a different hand re-measures the automatic fit but keeps the guest's Fit setting and the slider in sync | E2E `features` |
| AC-37 | Booking sheet text and the advisor thank-you; no network request | E2E `features` + `network-audit` |

## Rendering
| ID | Check | Evidence |
|---|---|---|
| AC-40 | Bangle beads stay spherical on the oval path (uniform instance scale) | Unit-style E2E `render` |
| AC-41 | Bead detail follows on-screen size with hysteresis and never exceeds the tier cap | Unit `frames-lod-light` |
| AC-42 | The synced camera image matches the native video's colours (mean abs. difference ≤ 3/255), rear and front (mirrored) camera | E2E `render` |
| AC-43 | A piece fully behind an occluder produces no glow | E2E `render` |
| AC-44 | Missing HDR → built-in studio, no error shown | E2E `failures` |
| AC-45 | Missing font → fallback font, app works | E2E `failures` |
| AC-46 | Light matching is bounded, smoothed and confidence-gated, with a neutral fallback; it reads the surroundings, not the hand, so a darker hand gives the same estimate | Unit `frames-lod-light` + E2E `inference` |

## Privacy
| ID | Check | Evidence |
|---|---|---|
| AC-50 | Zero attempted off-origin requests (page and workers) over more than 60 s of tracking, exit, and error recovery | E2E `network-audit` + `failures` |
| AC-51 | CSP present; no violations in any E2E run | all E2E |
| AC-52 | No cookies, localStorage, sessionStorage, IndexedDB or service worker after a full journey | E2E `features` |
| AC-53 | Camera frames are never uploaded or persisted and never used for thumbnails | code review + AC-50 |

## Deployment and handoff
| ID | Check | Evidence |
|---|---|---|
| AC-60 | All URLs work under the `/DEXTER/` subpath | every E2E run (server mirrors the subpath) |
| AC-61 | Refresh lands on the landing screen; browser Back returns from Try-on/Browse to the landing screen | E2E `journey` |
| AC-62 | Deployed HTTPS smoke test: page, modules, WASM, model, fonts and HDR load from the same origin | `tests/e2e/smoke-deployed.cjs` |
| AC-63 | Every QR version decodes to the canonical URL (PNG, rasterised SVGs, transparent art on ivory, sage and white); integer module scaling; quiet zone kept; text outside it | `tests/qr-verify.py` |

## Real inference coverage
| ID | Check | Evidence |
|---|---|---|
| AC-80 | Hand found and jewellery placed on: right hand, left (mirrored) hand, portrait, landscape, low light, coloured background, max stack (3 designs × 4 fingers + bracelet) | E2E `inference` |
| AC-81 | Synthetic motion (translating and rotating the photo): tracking continues, the ring follows | E2E `inference` |
| AC-82 | Reduced motion: no slide-on or highlight sweep (fades only); Browse does not spin by itself | E2E `features` |

## Physical phone checklist (AC-70 iPhone Safari, AC-71 Android Chrome)
Record the device, OS/browser, camera, quality tier shown by `?debug`, selected pieces and test duration.
1. Scan the QR → page opens in the browser (not an in-app view). Landing reads well.
2. Start try-on → permission prompt → rear camera. Hand up → ring on the ring finger within about 1 s.
3. Flip to the front camera → mirrored; the ring is on the correct finger. Flip back.
4. Customise → every finger, stacking 3 designs, all metals including Mix, Bracelet and Both with the wrist visible.
5. Move the hand slowly and quickly. Note lag versus jitter separately. With `?debug`, note camera fps, tracking rate, inference ms and pose age.
6. Hide the hand → the ring holds briefly, then fades. Show it → fades in.
7. Lock the phone or switch apps → return → Resume camera works; the camera light was off while away.
8. Heart → shortlist → tap a look to restore it → Book a boutique visit → Speak to an advisor.
9. Reset look → defaults, shortlist empty.
10. Landscape, low light, a busy or coloured background.
11. Browse without camera → designs and metals.
12. Leave it running 3 minutes: no slowdown and no heat warnings (note the quality tier).

AC-72: a performance report from that session.
