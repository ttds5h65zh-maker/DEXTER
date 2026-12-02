// Look rules (SPEC.md §4): defaults, design limits, stacking order, Mix metals,
// saved-look identity. Pure functions, unit-tested; labels are passed in.

export const DEFAULT_LOOK = Object.freeze({ piece: 'ring', styles: ['signature'], fingers: ['ring'], metal: 'yellow' });
export const MAX_DESIGNS = 3;
export const FINGER_ORDER = ['index', 'middle', 'ring', 'little'];
export const MIX_ORDER = ['yellow', 'rose', 'white'];
export const MSG_MAX = 'Choose up to 3.';
export const MSG_MIN_DESIGN = 'Keep at least one design';
export const MSG_MIN_FINGER = 'Keep at least one finger';

/**
 * Taps a design. Selection order is stacking order (badge 1 = nearest the finger base).
 * A 4th design keeps the current selection and returns MSG_MAX; at least one stays.
 */
export function toggleDesign(styles, key) {
  const i = styles.indexOf(key);
  if (i >= 0) {
    if (styles.length === 1) return { styles: [...styles], message: MSG_MIN_DESIGN };
    return { styles: styles.filter((s) => s !== key), message: null };
  }
  if (styles.length >= MAX_DESIGNS) return { styles: [...styles], message: MSG_MAX };
  return { styles: [...styles, key], message: null };
}

/** Taps a finger; at least one finger stays selected. Result is in anatomical order. */
export function toggleFinger(fingers, key) {
  const has = fingers.includes(key);
  if (has && fingers.length === 1) return { fingers: [...fingers], message: MSG_MIN_FINGER };
  const next = has ? fingers.filter((f) => f !== key) : [...fingers, key];
  return { fingers: FINGER_ORDER.filter((f) => next.includes(f)), message: null };
}

/** Metal of the i-th piece in a stack. Mix cycles yellow → rose → white, from 0 for every stack. */
export function metalAt(choice, i) {
  return choice === 'mix' ? MIX_ORDER[i % MIX_ORDER.length] : choice;
}

/**
 * The stack worn on each selected finger (and, with the same designs, the bracelet):
 * [{ style, metal, badge }] with badge 1 first (nearest the finger base / the hand).
 */
export function stackPlan(styles, metal) {
  return styles.map((style, i) => ({ style, metal: metalAt(metal, i), badge: i + 1 }));
}

/** The look as saved/restored: configuration only, normalised for comparison. */
export function makeLook({ piece, styles, fingers, metal }, screen = 'tryon') {
  if (screen === 'browse') return { piece: 'both', styles: [...styles], fingers: [], metal };
  return {
    piece,
    styles: [...styles],
    fingers: piece === 'bracelet' ? [] : FINGER_ORDER.filter((f) => fingers.includes(f)),
    metal,
  };
}

export const lookKey = (l) => `${l.piece}|${l.fingers.join(',')}|${l.styles.join('+')}|${l.metal}`;

/** Adds a look unless an identical one is saved. Returns { list, added }. */
export function addLook(list, look) {
  if (list.some((l) => lookKey(l) === lookKey(look))) return { list, added: false };
  return { list: [...list, look], added: true };
}

/** The settings to apply when a saved look is selected (Browse looks keep the current fingers). */
export function restoreLook(look, current) {
  return {
    piece: look.piece,
    styles: [...look.styles],
    fingers: look.fingers.length ? [...look.fingers] : [...current.fingers],
    metal: look.metal,
  };
}

function listWords(words) {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} & ${words[words.length - 1]}`;
}

/** Human description: { name, detail }. */
export function describeLook(l, styleLabel, metalLabel) {
  const labels = l.styles.map(styleLabel);
  const stacked = labels.length > 1;
  const one = labels[0];
  const name = l.piece === 'bracelet' ? (stacked ? 'Bangle stack' : `${one} bangle`)
    : l.piece === 'ring' ? (stacked ? 'Ring stack' : `${one} ring${l.fingers.length > 1 ? 's' : ''}`)
    : (stacked ? 'Ring & bangle stack' : `${one} ring & bangle`);
  let detail = (stacked ? `${labels.join(' + ')} · ` : '') + metalLabel(l.metal);
  if (l.fingers.length) {
    const f = listWords(l.fingers);
    detail += ` · ${f.charAt(0).toUpperCase() + f.slice(1)} finger${l.fingers.length > 1 ? 's' : ''}`;
  }
  return { name, detail };
}
