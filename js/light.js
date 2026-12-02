// Room-light matching (SPEC.md §7). Pure; unit-tested.
// Conservative by design: it never assumes a skin colour. It uses the whole hand crop
// (skin and background together), i.e. the scene's overall exposure and its grey-world
// colour cast. Phones auto-expose, so only clearly dark scenes dim the gold.
//
// Confidence gating: a reading counts only when the crop is valid and not
// saturated or black. Results are smoothed over time and fall back to neutral
// (intensity 1, no tint) when there have been no confident readings for a while.

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export const LIGHT_LIMITS = { intensity: [0.7, 1.1], tint: [0.94, 1.06] };

export class LightEstimator {
  constructor({ ease = 0.15, staleMs = 2000 } = {}) {
    Object.assign(this, { ease, staleMs });
    this.reset();
  }

  reset() {
    this.intensity = 1;
    this.tint = [1, 1, 1];
    this.lastConfident = -Infinity;
    this.confident = false;
  }

  /**
   * @param reading { meanRGB: [r,g,b] 0–255, clipped: share of pixels at ≥250 or ≤5 } or null
   * @param now     ms
   */
  update(reading, now) {
    let targetI = 1, targetT = [1, 1, 1];
    const ok = reading && reading.meanRGB && reading.clipped < 0.4;
    if (ok) {
      const [r, g, b] = reading.meanRGB;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      // Mid-grey (≈118) is normal exposure; only darker scenes dim the gold (gently).
      targetI = clamp(Math.sqrt(Math.max(luma, 1) / 118), ...LIGHT_LIMITS.intensity);
      const m = (r + g + b) / 3 || 1;
      targetT = [r / m, g / m, b / m].map((c) => clamp(1 + (c - 1) * 0.35, ...LIGHT_LIMITS.tint));
      this.lastConfident = now;
    } else if (now - this.lastConfident < this.staleMs) {
      return this.result(true);            // brief gap: keep the current estimate
    }
    this.confident = !!ok;
    this.intensity += (targetI - this.intensity) * this.ease;
    this.tint = this.tint.map((c, i) => c + (targetT[i] - c) * this.ease);
    return this.result(this.confident);
  }

  result(confident) {
    return { intensity: this.intensity, tint: [...this.tint], confident };
  }
}
