// AC-30, AC-31, AC-32, AC-33: design limits and order, Mix, saved looks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LOOK, toggleDesign, toggleFinger, stackPlan, metalAt, makeLook, addLook, restoreLook, lookKey,
  describeLook, MSG_MAX, MSG_MIN_DESIGN, MSG_MIN_FINGER,
} from '../../js/looks.js';

test('defaults: Ring, Signature, ring finger, yellow gold', () => {
  assert.deepEqual({ ...DEFAULT_LOOK }, { piece: 'ring', styles: ['signature'], fingers: ['ring'], metal: 'yellow' });
});

test('designs: selection order is stack order; a 4th keeps the selection and says "Choose up to 3."', () => {
  let s = ['signature'];
  s = toggleDesign(s, 'lumiere').styles;
  s = toggleDesign(s, 'beads').styles;
  assert.deepEqual(s, ['signature', 'lumiere', 'beads']);
  const r = toggleDesign(s, 'twin');
  assert.deepEqual(r.styles, ['signature', 'lumiere', 'beads']);
  assert.equal(r.message, MSG_MAX);
  assert.equal(MSG_MAX, 'Choose up to 3.');
});

test('designs: removing keeps the order of the rest; the last one cannot be removed', () => {
  assert.deepEqual(toggleDesign(['a', 'b', 'c'], 'b').styles, ['a', 'c']);
  const r = toggleDesign(['a'], 'a');
  assert.deepEqual(r.styles, ['a']);
  assert.equal(r.message, MSG_MIN_DESIGN);
});

test('fingers: anatomical order, at least one kept', () => {
  assert.deepEqual(toggleFinger(['ring'], 'index').fingers, ['index', 'ring']);
  assert.equal(toggleFinger(['ring'], 'ring').message, MSG_MIN_FINGER);
});

test('stack plan: badge 1 first (nearest the finger base), same plan for every finger and the bracelet', () => {
  const plan = stackPlan(['twin', 'signature'], 'rose');
  assert.deepEqual(plan, [{ style: 'twin', metal: 'rose', badge: 1 }, { style: 'signature', metal: 'rose', badge: 2 }]);
});

test('Mix cycles yellow → rose → white in stack order and restarts for every stack', () => {
  const plan = stackPlan(['a', 'b', 'c'], 'mix');
  assert.deepEqual(plan.map((p) => p.metal), ['yellow', 'rose', 'white']);
  // Restart: the plan is per stack, so finger 2 and the bracelet start at yellow again.
  assert.equal(stackPlan(['a'], 'mix')[0].metal, 'yellow');
  assert.equal(metalAt('mix', 3), 'yellow');
  assert.equal(metalAt('white', 2), 'white');
});

test('saved looks: configuration only, normalised, no duplicates', () => {
  const look = makeLook({ piece: 'ring', styles: ['beads'], fingers: ['ring', 'index'], metal: 'mix' });
  assert.deepEqual(Object.keys(look).sort(), ['fingers', 'metal', 'piece', 'styles']);
  assert.deepEqual(look.fingers, ['index', 'ring']);
  let { list, added } = addLook([], look);
  assert.equal(added, true);
  ({ list, added } = addLook(list, makeLook({ piece: 'ring', styles: ['beads'], fingers: ['index', 'ring'], metal: 'mix' })));
  assert.equal(added, false);
  assert.equal(list.length, 1);
  assert.notEqual(lookKey(look), lookKey(makeLook({ ...look, metal: 'rose' })));
});

test('bracelet looks have no fingers; Browse looks are "both" with no fingers', () => {
  assert.deepEqual(makeLook({ piece: 'bracelet', styles: ['a'], fingers: ['ring'], metal: 'yellow' }).fingers, []);
  assert.deepEqual(makeLook({ piece: 'ring', styles: ['a'], fingers: ['ring'], metal: 'yellow' }, 'browse'),
    { piece: 'both', styles: ['a'], fingers: [], metal: 'yellow' });
});

test('restoring a look applies every setting; a look without fingers keeps the current fingers', () => {
  const cur = { piece: 'ring', styles: ['signature'], fingers: ['ring'], metal: 'yellow' };
  assert.deepEqual(restoreLook({ piece: 'both', styles: ['twin', 'beads'], fingers: ['middle'], metal: 'rose' }, cur),
    { piece: 'both', styles: ['twin', 'beads'], fingers: ['middle'], metal: 'rose' });
  assert.deepEqual(restoreLook({ piece: 'both', styles: ['twin'], fingers: [], metal: 'white' }, cur).fingers, ['ring']);
});

test('description reads naturally', () => {
  const d = describeLook({ piece: 'ring', styles: ['signature', 'beads'], fingers: ['middle', 'ring'], metal: 'mix' },
    (k) => ({ signature: 'Signature', beads: 'Beads' })[k], () => 'Mixed golds');
  assert.equal(d.name, 'Ring stack');
  assert.equal(d.detail, 'Signature + Beads · Mixed golds · Middle & ring fingers');
});
