# CLAUDE.md

Static mobile web app: a live virtual try-on for golden-bead jewellery (concept prototype). No build step; served as-is by GitHub Pages under `/DEXTER/`.

- **Requirements:** `SPEC.md`. **Checks:** `ACCEPTANCE.md`. **Progress and evidence:** `STATUS.md`. **Third-party files:** `ASSETS.md`.
- **Branch:** `claude/keen-davinci-i91lhv` (GitHub Pages must point at it).

## Layout
- `index.html`, `css/style.css`: screens and styles. The CSP meta tag pins the import-map hash; recompute it if the import map changes.
- `js/app.js`: UI glue. `js/camera.js`: camera session (tokens, single cleanup). `js/mapping.js`: coordinate maps.
- `js/looks.js`: design, stack, Mix and look rules. `js/presence.js`: hold/fade timing. `js/tracker.js`: MediaPipe.
- `js/overlay.js`: 3D try-on. `js/jewellery.js`: models, materials, studio. `js/fit.js`: auto-fit and light. `js/browse.js`: turntable.
- `vendor/`, `models/`, `fonts/`, `env/`: self-hosted assets. Never swap in a CDN. `vision_bundle.mjs` is patched (see ASSETS.md).

## Commands
- Unit: `node --test tests/unit/*.test.mjs`
- E2E (real inference, headless Chromium): `node tests/e2e/<name>.cjs`. Each test starts its own server at `/DEXTER/`.
- Privacy audit: `node tests/e2e/network-audit.cjs 75`
- QR: `.venv` with `segno pillow opencv-python-headless`, then `python tests/qr-verify.py`

## Rules
- Pure logic goes in small modules with unit tests. Diagnostics stay behind `?debug`.
- Never report emulation as phone verification. Update STATUS.md with evidence after every stage.
- No new runtime dependencies or off-origin requests. Ask before any global install.
