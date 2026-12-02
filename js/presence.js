// Hand presence: how the jewellery appears, holds through tracking drops and fades.
// Pure state machine driven by (handSeen, now); unit-tested with a fake clock.
//
//   hidden ──hand──▶ visible ──no hand──▶ holding (HOLD) ──▶ fading (FADE_OUT) ──▶ hidden
//      ▲                ▲  │                  │ hand                 │ hand
//      └────────────────┼──┘                  └──────────────────────┘ (fades back in
//                       └───────────────────────────────────────────── from where it was)
//
// `alpha` is the global visibility of the jewellery (0..1), eased by the caller.
// `appeared` is true on the update where the hand comes back after being hidden
// (start of a fresh appearance); `gone` is true when it finally reaches hidden, which is
// when smoothing filters and fits should be reset.
export class Presence {
  constructor({ holdMs = 250, fadeOutMs = 350, fadeInMs = 380 } = {}) {
    Object.assign(this, { holdMs, fadeOutMs, fadeInMs });
    this.reset();
  }

  reset() {
    this.state = 'hidden';
    this.alpha = 0;
    this.lastSeen = -Infinity;
    this.lastT = null;
  }

  update(handSeen, now) {
    const dt = this.lastT === null ? 0 : Math.max(0, Math.min(now - this.lastT, 100));
    this.lastT = now;
    let appeared = false;
    let gone = false;

    if (handSeen) {
      if (this.state === 'hidden') appeared = true;
      this.state = 'visible';
      this.lastSeen = now;
      this.alpha = this.fadeInMs > 0 ? Math.min(1, this.alpha + (appeared ? 0 : dt / this.fadeInMs)) : 1;
      if (appeared && this.fadeInMs === 0) this.alpha = 1;
    } else if (this.state !== 'hidden') {
      const since = now - this.lastSeen;
      if (since < this.holdMs) {
        this.state = 'holding';                       // keep exactly as it was
      } else if (this.fadeOutMs > 0 && this.alpha > 0) {
        this.state = 'fading';
        this.alpha = Math.max(0, this.alpha - dt / this.fadeOutMs);
      } else {
        this.alpha = 0;
      }
      if (this.alpha <= 0 && since >= this.holdMs) {
        this.state = 'hidden';
        gone = true;
      }
    }
    return { state: this.state, alpha: this.alpha, appeared, gone };
  }
}
