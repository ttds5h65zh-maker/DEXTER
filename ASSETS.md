# Vendored assets

Every third-party file the site loads is served from this repository; nothing comes from a CDN at runtime. Checksums are SHA-256 of the files as committed. Re-verify with `sha256sum <file>`.

## Runtime

| File | Version | Source | Licence | Bytes | SHA-256 |
|---|---|---|---|---|---|
| `vendor/three/three.module.js` | three 0.187.0 | npm `three-0.187.0.tgz` → `build/` (byte-identical) | MIT (`vendor/three/LICENSE`) | 658,900 | `104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341` |
| `vendor/three/three.core.js` | three 0.187.0 | same package → `build/` (byte-identical) | MIT | 1,474,799 | `613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578` |
| `vendor/three/addons/RoomEnvironment.js` | three 0.187.0 | `examples/jsm/environments/` | MIT | 4,960 | `55f466192cc84298755a424c5e040345006b2ee1455589b3b54126c2ea4123f4` |
| `vendor/three/addons/HDRLoader.js` | three 0.187.0 | `examples/jsm/loaders/` | MIT | 12,079 | `0986b578f9acd14cec74e5ee85e07f45e681b40bcd229a601a0391201f9b5ff1` |
| `vendor/three/LICENSE` | three 0.187.0 | package root | — | 1,081 | `8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc` |
| `vendor/mediapipe/vision_bundle.mjs` | @mediapipe/tasks-vision 1.2.3, **patched** (see below) | npm `tasks-vision-1.2.3.tgz` | Apache-2.0 | 156,396 | `b9b551502cc00d0da98d75b1864d40bc2d44379d1883716795a614deb8956b82` |
| `vendor/mediapipe/wasm/vision_wasm_internal.js` | 1.2.3 | same package → `wasm/` (byte-identical) | Apache-2.0 | 336,624 | `2aa5fd3fdd3d8208cd7587df0bb19fb6925c4ea16a76dd025aedc1f64d6a6309` |
| `vendor/mediapipe/wasm/vision_wasm_internal.wasm` | 1.2.3 | same package → `wasm/` (byte-identical) | Apache-2.0 | 14,665,716 | `225bc06c0f51a9cf31fea0e9e0b0243e9e01fb5ef332cc1a7fa6656dbdfdaabf` |
| `models/hand_landmarker.task` | Hand Landmarker float16 v1 | `storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task` | Apache-2.0 (MediaPipe model card) | 7,819,105 | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |
| `fonts/cormorant-garamond.woff2` | Cormorant Garamond v21, latin subset, variable 300–700 | Google Fonts CSS2 API (`fonts.gstatic.com`) | OFL-1.1 (`fonts/OFL-CormorantGaramond.txt`) | 37,776 | `5d618c462b7a5b74f442e1548880086af71764d9cc7d35c16ab45353da934621` |
| `fonts/cormorant-garamond-italic.woff2` | same, italic | same | OFL-1.1 | 23,660 | `c80b489f34b4bb27a716682b8f8a5c3efec50fb8156e1088a43ed206003b6951` |
| `fonts/jost.woff2` | Jost v20, latin subset, variable | same | OFL-1.1 (`fonts/OFL-Jost.txt`) | 26,588 | `235d8f8964bfdf105fc0c3e4c77b5e70f31bee1dad611d59318b5f2a5cb64d90` |
| `fonts/OFL-CormorantGaramond.txt` | — | `github.com/google/fonts/ofl/cormorantgaramond/OFL.txt` | — | 4,387 | `60700d351cac4650c51f3f9db318d2a420f8b45052dba2715eb5fec41f0f6956` |
| `fonts/OFL-Jost.txt` | — | `github.com/google/fonts/ofl/jost/OFL.txt` | — | 4,384 | `1af3438a4d5f0ed2bdbc5751a5a67ebf6d537334161184b7fbb68503ef0ea0c5` |
| `env/studio_small_03_1k.hdr` | "Studio Small 03", 1k Radiance HDR | Poly Haven (polyhaven.com/a/studio_small_03), via the `pmndrs/drei-assets` mirror at commit `456060a2` (identical on `master`) | CC0 | 1,680,234 | `29267a4aa8c10de26cae758e4e3c4daadde88673798666ad657724bab7224a35` |

npm tarball integrity:
- `@mediapipe/tasks-vision@1.2.3`: `sha512-sxJyfhbN+EamexhaaCmUlw7v8vWWMum7VDsORe6d4c8Dk/xlI4qiIgoSw9cE9hpvYhVRRVLIA8y605FbqWkNeQ==`
- `three@0.187.0`: `sha512-Qiu7R+Cmh8CstZsY1uJOSWnVlfo7ZtNLV7mF8Jltk3LB3AtDu9cRZlcnRKkAk8Y4z6KKw35z7Y7Urd7jWY8etA==`

### Completeness for the chosen versions
- three 0.187.0's `three.module.js` imports `./three.core.js`; both are vendored. The addons import only `'three'`, which the import map resolves.
- tasks-vision 1.2.3 resolves `vision_wasm_internal.js/.wasm` from the configured folder (not module mode). This release ships no non-SIMD build, so WebAssembly SIMD is required (Safari/iOS 16.4+, Chrome 91+). See SPEC.md A4 for the CSP's `'wasm-unsafe-eval'` assumption. The GPU→CPU fallback uses the same files.
- The hand model is fetched once and passed as `modelAssetBuffer`, so no model URL is resolved by MediaPipe.
- If the HDR fails to load, the code falls back to `RoomEnvironment` (vendored).

### Patch to `vision_bundle.mjs`
- **Original SHA-256:** `62f43681f6ff5aa396299a3d88735e7b334f3ede4f564b3a1487f7f30aea9ea2`.
- **What the original does:** it creates a usage logger for every task. The logger queues usage statistics (task type, running mode, inference timings) and POSTs them to `https://odml.pa.googleapis.com/v1/log` every 60 s and on close. This was observed in `tests/e2e/network-audit.cjs` before the patch (1 attempted POST after about 60 s).
- **The patch:**
  - It changes only the logger constructor: it sets `this.error` and starts no timer. The existing code then queues nothing and sends nothing.
  - The trailing `//# sourceMappingURL` comment is also removed (2026-11-24), because the `.map` file isn't vendored. Undoing these two changes gives a file byte-identical to the npm original (verified).
  - A notice at the top of the file records the change, as Apache-2.0 §4(b) requires.
  - The page's CSP (`connect-src 'self'`) blocks the endpoint as a second barrier.

## Test fixtures (not loaded by the site)

| File | Source | Licence | Bytes | SHA-256 |
|---|---|---|---|---|
| `tests/fixtures/right_hands.jpg` | Google MediaPipe test assets (`storage.googleapis.com/mediapipe-assets/right_hands.jpg`) | **Not stated per file.** Used by the Apache-2.0 MediaPipe test suite. Flagged; to be replaced by the presenter's own photos. | 54,887 | `4b5134daa4cb60465535239535f9f74c2842aba3aa5fd30bf04ef5678f93d87f` |
| `tests/fixtures/woman_hands.jpg` | Google MediaPipe task assets (`storage.googleapis.com/mediapipe-tasks/hand_landmarker/woman_hands.jpg`) | **Not stated per file.** Flagged as above. | 67,719 | `70cbeb38e198c9862202e0979c21a99b40ca980d3e7b250176c85b1636a40f12` |

Derived fixtures (mirrored, darkened or recoloured copies, and synthetic motion) are generated at test time from these files and are not committed.
