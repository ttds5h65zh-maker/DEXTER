// Bead detail level from on-screen size (SPEC.md §7). Pure; unit-tested.
// Levels 0–3 map to geodesic spheres of 180 / 500 / 980 / 1,620 triangles.
// The quality tier caps the level. Hysteresis (±15% around each threshold) stops
// a bead hovering at a threshold from switching detail every frame.

export const LOD_THRESHOLDS = [2, 5, 12]; // bead radius in CSS px between levels 0|1, 1|2, 2|3
const H = 0.15;

export function chooseDetail(prev, beadPx, cap = 3) {
  let level = LOD_THRESHOLDS.filter((t) => beadPx >= t).length; // level without hysteresis
  if (prev >= 0 && prev <= 3 && level !== prev) {
    // Only move past a threshold once clearly beyond it.
    if (level > prev && beadPx < LOD_THRESHOLDS[prev] * (1 + H)) level = prev;
    else if (level < prev && beadPx > LOD_THRESHOLDS[prev - 1] * (1 - H)) level = prev;
  }
  return Math.max(0, Math.min(cap, level));
}
