/**
 * Node tests for structure item step-reveal (core/structureReveal.ts).
 * Run: npx esbuild tests/structure-reveal.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/structure-reveal.test.mjs
 *      node --test /tmp/structure-reveal.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceSubStep,
  arrowUnit,
  childUnit,
  fullSubSteps,
  hasSubStepAdvance,
  hasSubStepRetreat,
  initialSubSteps,
  itemUnit,
  labelUnit,
  normalizeReveal,
  retreatSubStep,
  revealOf,
  revealUnits,
  sampleClickReveal,
  sampleStaggerReveal,
  staggerTotalMs,
  subStepProgress,
} from '../src/core/structureReveal';
import { defaultStructure, normalizeStructure } from '../src/core/structures';
import { sampleProject } from '../src/core/project';
import type { StructureConfig } from '../src/core/types';

const cfg = (partial: Partial<StructureConfig>): StructureConfig => ({
  kind: 'flow',
  title: 'T',
  items: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
    { id: 'c', label: 'C' },
  ],
  ...partial,
});

test('defaults: absent reveal = all; new builder structures stagger 250ms', () => {
  assert.equal(revealOf(cfg({})).mode, 'all');
  const fresh = defaultStructure('cycle');
  assert.deepEqual(fresh.reveal, { mode: 'stagger', staggerMs: 250, effect: 'fade' });
  // Existing saved structure without reveal normalizes unchanged (no reveal key).
  const old = normalizeStructure({ kind: 'flow', title: 'Old', items: cfg({}).items });
  assert.equal(old?.reveal, undefined);
});

test('normalizeReveal clamps, defaults, and rejects unknown modes', () => {
  assert.equal(normalizeReveal(undefined), undefined);
  assert.deepEqual(normalizeReveal({ mode: 'all', staggerMs: 999 }), { mode: 'all' });
  assert.deepEqual(normalizeReveal({ mode: 'stagger', staggerMs: 99999, effect: 'pop' }), {
    mode: 'stagger',
    staggerMs: 5000,
    effect: 'pop',
  });
  assert.deepEqual(normalizeReveal({ mode: 'click-steps' }), {
    mode: 'click-steps',
    staggerMs: 250,
    effect: 'fade',
  });
  const warnings: string[] = [];
  assert.equal(normalizeReveal({ mode: 'explode' }, warnings), undefined);
  assert.match(warnings[0], /unknown reveal mode/);
  assert.equal(normalizeReveal({ mode: 'stagger', effect: 'spin' }, warnings)?.effect, 'fade');
  assert.equal(normalizeReveal({ mode: 'stagger', order: 'reverse' })?.order, 'reverse');
  assert.equal(normalizeReveal('nope', warnings), undefined);
  // Round-trips through normalizeStructure.
  const round = normalizeStructure({
    ...cfg({}),
    reveal: { mode: 'click-steps', effect: 'draw', order: 'reverse' },
  });
  assert.deepEqual(round?.reveal, {
    mode: 'click-steps',
    staggerMs: 250,
    effect: 'draw',
    order: 'reverse',
  });
});

test('unit order per kind: title first, arrows after endpoints', () => {
  assert.deepEqual(revealUnits(cfg({})), [
    'title',
    itemUnit('a'),
    arrowUnit(0),
    itemUnit('b'),
    arrowUnit(1),
    itemUnit('c'),
  ]);
  const cycle = cfg({ kind: 'cycle' });
  assert.deepEqual(revealUnits(cycle), [
    'title',
    'center',
    itemUnit('a'),
    arrowUnit(0),
    itemUnit('b'),
    arrowUnit(1),
    itemUnit('c'),
    arrowUnit(2),
  ]);
  // Pyramid builds bottom→top (items stored top→bottom).
  assert.deepEqual(revealUnits(cfg({ kind: 'pyramid' })), [
    'title',
    itemUnit('c'),
    itemUnit('b'),
    itemUnit('a'),
  ]);
  // Reverse order flips items but keeps the title first.
  assert.deepEqual(
    revealUnits(cfg({ kind: 'pyramid', reveal: { mode: 'stagger', order: 'reverse' } })),
    ['title', itemUnit('a'), itemUnit('b'), itemUnit('c')],
  );
  // Radial: center, then branch arrow/node/chips per branch.
  const radial = cfg({
    kind: 'radial',
    items: [
      { id: 'a', label: 'A', children: ['a1', 'a2'] },
      { id: 'b', label: 'B', children: ['b1'] },
    ],
  });
  assert.deepEqual(revealUnits(radial), [
    'title',
    'center',
    arrowUnit(0),
    itemUnit('a'),
    childUnit('a', 0),
    childUnit('a', 1),
    arrowUnit(1),
    itemUnit('b'),
    childUnit('b', 0),
  ]);
  // Comparison: column then its rows; VS last.
  const comparison = cfg({
    kind: 'comparison',
    items: [
      { id: 'a', label: 'A', children: ['a1'] },
      { id: 'b', label: 'B', children: ['b1', 'b2'] },
    ],
  });
  assert.deepEqual(revealUnits(comparison), [
    'title',
    itemUnit('a'),
    childUnit('a', 0),
    itemUnit('b'),
    childUnit('b', 0),
    childUnit('b', 1),
    'vs',
  ]);
  // Venn: circles, then labels+traits, then overlap.
  const venn = cfg({
    kind: 'venn',
    items: [
      { id: 'a', label: 'A', children: ['a1'] },
      { id: 'b', label: 'B' },
    ],
  });
  assert.deepEqual(revealUnits(venn), [
    'title',
    itemUnit('a'),
    itemUnit('b'),
    labelUnit('a'),
    childUnit('a', 0),
    labelUnit('b'),
    'overlap',
  ]);
  // Timeline line after title; hidden title drops the title unit.
  assert.deepEqual(revealUnits(cfg({ kind: 'timeline' })).slice(0, 2), ['title', 'line']);
  assert.equal(
    revealUnits(cfg({ options: { showTitle: false } }))[0],
    itemUnit('a'),
  );
});

test('stagger sampling is sequential and completes', () => {
  const config = cfg({ reveal: { mode: 'stagger', staggerMs: 200, effect: 'fade' } });
  const at0 = sampleStaggerReveal(config, 0);
  assert.equal(at0.get('title'), 0);
  assert.equal(at0.get(itemUnit('a')), 0);
  const mid = sampleStaggerReveal(config, 500);
  // Units: title@0, a@200, arrow@400, b@600 — title done, a mid, b pending.
  assert.equal(mid.get('title'), 1);
  assert.ok((mid.get(itemUnit('a')) ?? 0) > 0 && (mid.get(itemUnit('a')) ?? 1) < 1);
  assert.equal(mid.get(itemUnit('b')), 0);
  const done = sampleStaggerReveal(config, staggerTotalMs(config));
  assert.ok([...done.values()].every((p) => p === 1));
});

test('click sampling: shown units in, newest eases, rest hidden', () => {
  const config = cfg({ reveal: { mode: 'click-steps', effect: 'pop' } });
  const two = sampleClickReveal(config, 2, 0);
  assert.equal(two.get('title'), 1);
  assert.equal(two.get(itemUnit('a')), 0); // newest, just started
  assert.equal(two.get(arrowUnit(0)), 0);
  const settled = sampleClickReveal(config, 2, 1000);
  assert.equal(settled.get(itemUnit('a')), 1);
  assert.equal(settled.get(itemUnit('b')), 0);
  // Clamps.
  assert.ok([...sampleClickReveal(config, 99, 1000).values()].every((p) => p === 1));
  assert.ok([...sampleClickReveal(config, 0, 1000).values()].every((p) => p === 0));
});

test('sub-step machine: queue order, advance/retreat, progress', () => {
  const queue = [
    { objectId: 's1', title: 'One', total: 3 },
    { objectId: 's2', title: 'Two', total: 2 },
  ];
  let state = initialSubSteps(queue);
  assert.deepEqual(state.counts, { s1: 1, s2: 1 });
  assert.equal(hasSubStepAdvance(state), true);
  assert.equal(hasSubStepRetreat(state), false);
  assert.deepEqual(subStepProgress(state), { shown: 2, total: 5, active: queue[0] });

  let step = advanceSubStep(state);
  assert.equal(step.revealedId, 's1');
  state = step.state;
  step = advanceSubStep(state);
  assert.equal(step.revealedId, 's1'); // s1 completes before s2 starts
  state = step.state;
  step = advanceSubStep(state);
  assert.equal(step.revealedId, 's2');
  state = step.state;
  assert.equal(hasSubStepAdvance(state), false);
  assert.equal(advanceSubStep(state).revealedId, null);

  // Retreat unreveals from the last entry first.
  let back = retreatSubStep(state);
  assert.equal(back.hiddenId, 's2');
  state = back.state;
  back = retreatSubStep(state);
  assert.equal(back.hiddenId, 's1');
  state = back.state;
  back = retreatSubStep(state);
  state = back.state;
  assert.equal(hasSubStepRetreat(state), false);
  assert.equal(retreatSubStep(state).hiddenId, null);
  assert.deepEqual(state.counts, { s1: 1, s2: 1 });

  assert.deepEqual(fullSubSteps(queue).counts, { s1: 3, s2: 2 });
  assert.equal(hasSubStepAdvance(fullSubSteps(queue)), false);
  assert.equal(hasSubStepRetreat(fullSubSteps(queue)), true);
});

test('sample Explore DNS toggles showcase click-steps', () => {
  const project = sampleProject();
  const toggles = project.pages
    .flatMap((pg) => pg.objects)
    .find((o) => o.type === 'structure');
  assert.ok(toggles);
  const config = normalizeStructure(toggles.properties.structure);
  assert.equal(config?.reveal?.mode, 'click-steps');
  assert.equal(revealUnits(config!).length, 4); // title + 3 toggles
});
