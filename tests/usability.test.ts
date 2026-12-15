/**
 * Node tests for the usability slice: panel layout, zoom/pinch math,
 * command fuzzy matching + recents.
 * Run: npx esbuild tests/usability.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/usability.test.mjs
 *      node --test /tmp/usability.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PANEL_LAYOUT,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  applyPanelDrop,
  clampPanelPosition,
  clampPanelWidth,
  dropTargetForX,
  isOverlayViewport,
  parsePanelLayout,
  resetPanelLayout,
  resizePanel,
  serializePanelLayout,
  togglePanel,
} from '../src/core/panelLayout';
import {
  MAX_SCALE,
  MIN_SCALE,
  pinchView,
  wheelGesture,
  zoomAtPoint,
  zoomToScaleAtPoint,
} from '../src/core/viewport';
import {
  fuzzyScore,
  parseRecentCommands,
  pushRecentCommand,
  rankCommands,
  recentCommandList,
  type Command,
} from '../src/core/commands';

/* ---------------- panel layout ---------------- */

test('panel defaults + reset are independent copies', () => {
  const a = resetPanelLayout();
  assert.deepEqual(a, DEFAULT_PANEL_LAYOUT);
  a.left.width = 999;
  assert.equal(DEFAULT_PANEL_LAYOUT.left.width, 248);
  assert.equal(resetPanelLayout().left.width, 248);
});

test('panel width clamps to min/max', () => {
  assert.equal(clampPanelWidth(10), PANEL_MIN_WIDTH);
  assert.equal(clampPanelWidth(9999), PANEL_MAX_WIDTH);
  assert.equal(clampPanelWidth(300.6), 301);
  assert.equal(resizePanel(DEFAULT_PANEL_LAYOUT.right, 100).width, PANEL_MIN_WIDTH);
});

test('drop zones: edges dock, middle floats', () => {
  assert.deepEqual(dropTargetForX(10, 1000), { mode: 'docked', dock: 'left' });
  assert.deepEqual(dropTargetForX(990, 1000), { mode: 'docked', dock: 'right' });
  assert.deepEqual(dropTargetForX(500, 1000), { mode: 'floating' });
  assert.deepEqual(dropTargetForX(160, 1000), { mode: 'docked', dock: 'left' });
  assert.deepEqual(dropTargetForX(161, 1000), { mode: 'floating' });
});

test('applyPanelDrop docks/floats and clamps position on-screen', () => {
  const vp = { width: 1200, height: 800 };
  const docked = applyPanelDrop(DEFAULT_PANEL_LAYOUT.left, 1150, { x: 900, y: 100 }, vp);
  assert.equal(docked.mode, 'docked');
  assert.equal(docked.dock, 'right');
  assert.equal(docked.visible, true);
  const floated = applyPanelDrop(DEFAULT_PANEL_LAYOUT.left, 600, { x: 5000, y: -50 }, vp);
  assert.equal(floated.mode, 'floating');
  assert.ok(floated.x <= vp.width - 160 && floated.x >= 0);
  assert.equal(floated.y, 0);
  assert.deepEqual(clampPanelPosition({ x: -5, y: 9999 }, 300, vp), { x: 0, y: 752 });
});

test('toggle + overlay breakpoint', () => {
  const layout = togglePanel(resetPanelLayout(), 'left');
  assert.equal(layout.left.visible, false);
  assert.equal(layout.right.visible, true);
  assert.equal(isOverlayViewport(834), true); // iPad portrait
  assert.equal(isOverlayViewport(1024), true);
  assert.equal(isOverlayViewport(1280), false);
  assert.equal(isOverlayViewport(0), false);
});

test('panel layout persistence round-trips and repairs junk', () => {
  const layout = resetPanelLayout();
  layout.left = { visible: false, mode: 'floating', dock: 'right', width: 400, x: 111, y: 222 };
  assert.deepEqual(parsePanelLayout(serializePanelLayout(layout)), layout);
  assert.deepEqual(parsePanelLayout(null), resetPanelLayout());
  assert.deepEqual(parsePanelLayout('not json'), resetPanelLayout());
  const repaired = parsePanelLayout(
    JSON.stringify({ left: { visible: 'yes', mode: 'sideways', dock: 'up', width: 5000, x: 'a' } }),
  );
  assert.equal(repaired.left.visible, true);
  assert.equal(repaired.left.mode, 'docked');
  assert.equal(repaired.left.dock, 'left');
  assert.equal(repaired.left.width, PANEL_MAX_WIDTH);
  assert.deepEqual(repaired.right, DEFAULT_PANEL_LAYOUT.right);
});

/* ---------------- zoom / pinch ---------------- */

const worldUnder = (view: { x: number; y: number; scale: number }, pt: { x: number; y: number }) => ({
  x: (pt.x - view.x) / view.scale,
  y: (pt.y - view.y) / view.scale,
});

test('zoomAtPoint keeps the anchored world point fixed', () => {
  const view = { x: 40, y: 30, scale: 1 };
  const pt = { x: 500, y: 300 };
  const before = worldUnder(view, pt);
  const zoomed = zoomAtPoint(view, pt, 1.6);
  assert.equal(zoomed.scale, 1.6);
  const after = worldUnder(zoomed, pt);
  assert.ok(Math.abs(after.x - before.x) < 1e-9);
  assert.ok(Math.abs(after.y - before.y) < 1e-9);
  // Zooming back out by the inverse returns to the original view.
  const back = zoomAtPoint(zoomed, pt, 1 / 1.6);
  assert.ok(Math.abs(back.x - view.x) < 1e-9 && Math.abs(back.scale - 1) < 1e-9);
});

test('zoom clamps to consistent limits', () => {
  const view = { x: 0, y: 0, scale: 2.9 };
  assert.equal(zoomAtPoint(view, { x: 10, y: 10 }, 4).scale, MAX_SCALE);
  assert.equal(zoomAtPoint({ x: 0, y: 0, scale: 0.2 }, { x: 0, y: 0 }, 0.1).scale, MIN_SCALE);
  assert.equal(zoomToScaleAtPoint(view, { x: 0, y: 0 }, 1).scale, 1);
  assert.equal(zoomToScaleAtPoint(view, { x: 0, y: 0 }, 99).scale, MAX_SCALE);
});

test('wheel gestures: plain zoom, shift pan, ctrl pinch-zoom, deltaMode', () => {
  const base = { deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false };
  const plain = wheelGesture(base);
  assert.equal(plain.kind, 'zoom');
  if (plain.kind === 'zoom') assert.ok(plain.factor > 1);
  const down = wheelGesture({ ...base, deltaY: 100 });
  if (down.kind === 'zoom') assert.ok(down.factor < 1);
  assert.deepEqual(wheelGesture({ ...base, shiftKey: true, deltaY: 120 }), { kind: 'pan', dx: -120, dy: 0 });
  const pinch = wheelGesture({ ...base, ctrlKey: true, deltaY: -10 });
  const plainSmall = wheelGesture({ ...base, deltaY: -10 });
  if (pinch.kind === 'zoom' && plainSmall.kind === 'zoom') {
    assert.ok(pinch.factor > plainSmall.factor, 'ctrl+wheel gain is faster');
  }
  // Line-mode deltas (Firefox) normalize up.
  const lines = wheelGesture({ ...base, deltaY: -3, deltaMode: 1 });
  if (lines.kind === 'zoom') assert.ok(lines.factor > 1.05);
  // Sideways trackpad swipe pans.
  assert.equal(wheelGesture({ ...base, deltaX: -80, deltaY: 5 }).kind, 'pan');
});

test('pinch: spread zooms around midpoint, move pans, limits clamp', () => {
  const start = { view: { x: 40, y: 30, scale: 1 }, mid: { x: 400, y: 300 }, distance: 200 };
  // Fingers spread 200 -> 400 around the same midpoint: scale doubles,
  // world point under midpoint stays put.
  const spread = pinchView(start, { x: 200, y: 300 }, { x: 600, y: 300 });
  assert.equal(spread.scale, 2);
  const before = worldUnder(start.view, start.mid);
  const after = worldUnder(spread, { x: 400, y: 300 });
  assert.ok(Math.abs(after.x - before.x) < 1e-9 && Math.abs(after.y - before.y) < 1e-9);
  // Same distance, midpoint moved +50/+20: pure pan by that amount.
  const panned = pinchView(start, { x: 350, y: 320 }, { x: 550, y: 320 });
  assert.equal(panned.scale, 1);
  assert.equal(panned.x, 90);
  assert.equal(panned.y, 50);
  // Combined spread + move, and clamping at MAX_SCALE.
  const huge = pinchView(start, { x: -1000, y: 300 }, { x: 1800, y: 300 });
  assert.equal(huge.scale, MAX_SCALE);
  const tiny = pinchView(start, { x: 399, y: 300 }, { x: 401, y: 300 });
  assert.equal(tiny.scale, MIN_SCALE);
});

/* ---------------- commands / fuzzy ---------------- */

const cmd = (id: string, title: string, extra: Partial<Command> = {}): Command => ({
  id, title, run: () => {}, ...extra,
});

test('fuzzyScore: subsequence, boundaries, substring, no-match', () => {
  assert.equal(fuzzyScore('', 'anything'), 0);
  assert.equal(fuzzyScore('xyz', 'Export page'), null);
  assert.ok((fuzzyScore('exp', 'Export page as PNG') ?? 0) > 0);
  // Word-boundary initials beat scattered letters.
  const initials = fuzzyScore('epp', 'Export page as PNG') ?? -Infinity;
  const scattered = fuzzyScore('epp', 'deep purple people') ?? -Infinity;
  assert.ok(initials > scattered, `${initials} vs ${scattered}`);
  // Exact prefix beats a later substring.
  assert.ok((fuzzyScore('zoom', 'Zoom in') ?? 0) > (fuzzyScore('zoom', 'Reset zoom level') ?? 0));
});

test('rankCommands: title/keyword match, disabled sink, empty = registry order', () => {
  const commands = [
    cmd('add-text', 'Add text', { keywords: 'insert label' }),
    cmd('export-png', 'Export page as PNG', { keywords: 'download image' }),
    cmd('export-svg', 'Export page as SVG', { keywords: 'download vector' }),
    cmd('present', 'Present', { keywords: 'slideshow' }),
    cmd('delete', 'Delete selection', { disabledReason: 'Select an object first' }),
  ];
  assert.deepEqual(rankCommands('', commands).map((c) => c.id), commands.map((c) => c.id));
  assert.equal(rankCommands('png', commands)[0].id, 'export-png');
  assert.equal(rankCommands('download', commands)[0].id, 'export-png');
  assert.equal(rankCommands('slideshow', commands)[0].id, 'present');
  assert.equal(rankCommands('label', commands)[0].id, 'add-text');
  assert.deepEqual(rankCommands('qqqq', commands), []);
  // A disabled exact match still shows (with reason) but enabled near-matches rank first.
  const withEnabled = [...commands, cmd('delete-page', 'Delete page')];
  const ranked = rankCommands('delete', withEnabled);
  assert.equal(ranked[0].id, 'delete-page');
  assert.ok(ranked.some((c) => c.id === 'delete'));
});

test('recent commands: push/dedupe/cap/parse/resolve', () => {
  let recents: string[] = [];
  recents = pushRecentCommand(recents, 'a');
  recents = pushRecentCommand(recents, 'b');
  recents = pushRecentCommand(recents, 'a');
  assert.deepEqual(recents, ['a', 'b']);
  for (let i = 0; i < 20; i++) recents = pushRecentCommand(recents, `c${i}`);
  assert.equal(recents.length, 8);
  assert.equal(recents[0], 'c19');
  assert.deepEqual(parseRecentCommands(JSON.stringify(['x', 3, 'y'])), ['x', 'y']);
  assert.deepEqual(parseRecentCommands('junk'), []);
  assert.deepEqual(parseRecentCommands(null), []);
  const commands = [cmd('a', 'A'), cmd('b', 'B', { disabledReason: 'no' })];
  assert.deepEqual(recentCommandList(['b', 'a', 'ghost'], commands).map((c) => c.id), ['a']);
});
