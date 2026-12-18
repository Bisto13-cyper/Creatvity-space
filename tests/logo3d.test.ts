/**
 * Node tests for the floating 3D logo settings/geometry (core/logo3d.ts).
 * Run: npx esbuild tests/logo3d.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/logo3d.test.mjs
 *      node --test /tmp/logo3d.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LOGO3D_SETTINGS,
  LOGO3D_MAX_SIZE,
  LOGO3D_MIN_SIZE,
  LOGO3D_STORAGE_KEY,
  clampLogoPosition,
  logoCornerPosition,
  nearestLogoCorner,
  nextLogoCorner,
  normalizeLogo3dSettings,
  parseLogo3dSettings,
  resizedLogoSize,
  serializeLogo3dSettings,
} from '../src/core/logo3d';

test('defaults: visible, bottom-right, sane size/spin; ves.* key kept', () => {
  assert.equal(LOGO3D_STORAGE_KEY, 'ves.logo3d.v1');
  assert.equal(DEFAULT_LOGO3D_SETTINGS.visible, true);
  assert.ok(DEFAULT_LOGO3D_SETTINGS.x > 0.5 && DEFAULT_LOGO3D_SETTINGS.y > 0.5);
  assert.ok(DEFAULT_LOGO3D_SETTINGS.size >= LOGO3D_MIN_SIZE);
  assert.ok(DEFAULT_LOGO3D_SETTINGS.size <= LOGO3D_MAX_SIZE);
  assert.ok(DEFAULT_LOGO3D_SETTINGS.spinSeconds > 0);
});

test('parse: missing/corrupt storage yields defaults, never throws', () => {
  assert.deepEqual(parseLogo3dSettings(null), DEFAULT_LOGO3D_SETTINGS);
  assert.deepEqual(parseLogo3dSettings(undefined), DEFAULT_LOGO3D_SETTINGS);
  assert.deepEqual(parseLogo3dSettings(''), DEFAULT_LOGO3D_SETTINGS);
  assert.deepEqual(parseLogo3dSettings('{not json'), DEFAULT_LOGO3D_SETTINGS);
  assert.deepEqual(parseLogo3dSettings('"a string"'), DEFAULT_LOGO3D_SETTINGS);
  assert.deepEqual(parseLogo3dSettings('[1,2]'), DEFAULT_LOGO3D_SETTINGS);
});

test('normalize: clamps position/size/spin, repairs types, keeps spin-off', () => {
  const s = normalizeLogo3dSettings({
    visible: false, x: 4, y: -2, size: 9999, spinSeconds: 0,
  });
  assert.deepEqual(s, { visible: false, x: 1, y: 0, size: LOGO3D_MAX_SIZE, spinSeconds: 0 });
  const t = normalizeLogo3dSettings({ x: '0.25', size: 10, spinSeconds: 1 });
  assert.equal(t.x, 0.25);
  assert.equal(t.size, LOGO3D_MIN_SIZE);
  assert.equal(t.spinSeconds, 3); // clamped out of strobe range
  assert.equal(normalizeLogo3dSettings({ spinSeconds: 999 }).spinSeconds, 30);
  assert.equal(normalizeLogo3dSettings({ visible: 'yes' }).visible, true);
  assert.equal(normalizeLogo3dSettings({ x: Number.NaN }).x, DEFAULT_LOGO3D_SETTINGS.x);
});

test('serialize/parse round-trips exactly', () => {
  const s = { visible: false, x: 0.12, y: 0.88, size: 140, spinSeconds: 12 };
  assert.deepEqual(parseLogo3dSettings(serializeLogo3dSettings(s)), s);
});

test('clampLogoPosition keeps the whole badge on stage', () => {
  // 100px badge on a 1000x500 stage: center must stay 5% / 10% from edges.
  assert.deepEqual(clampLogoPosition(0, 0, 100, 1000, 500), { x: 0.05, y: 0.1 });
  assert.deepEqual(clampLogoPosition(1, 1, 100, 1000, 500), { x: 0.95, y: 0.9 });
  assert.deepEqual(clampLogoPosition(0.5, 0.5, 100, 1000, 500), { x: 0.5, y: 0.5 });
  // Stage smaller than the badge: center wins.
  assert.deepEqual(clampLogoPosition(0, 1, 400, 300, 200), { x: 0.5, y: 0.5 });
});

test('corners: positions inset from edges; cycling visits all four', () => {
  const br = logoCornerPosition('bottom-right', 96, 1280, 800);
  assert.ok(br.x > 0.9 && br.y > 0.85, JSON.stringify(br));
  const tl = logoCornerPosition('top-left', 96, 1280, 800);
  assert.ok(tl.x < 0.1 && tl.y < 0.15, JSON.stringify(tl));
  assert.equal(nearestLogoCorner(br.x, br.y), 'bottom-right');
  assert.equal(nearestLogoCorner(tl.x, tl.y), 'top-left');
  // Double-click cycle from the default corner visits every corner.
  const seen = new Set<string>();
  let pos = { x: DEFAULT_LOGO3D_SETTINGS.x, y: DEFAULT_LOGO3D_SETTINGS.y };
  for (let i = 0; i < 4; i++) {
    const corner = nextLogoCorner(pos.x, pos.y);
    seen.add(corner);
    pos = logoCornerPosition(corner, 96, 1280, 800);
  }
  assert.equal(seen.size, 4);
});

test('resizedLogoSize steps and clamps', () => {
  assert.equal(resizedLogoSize(96, 12), 108);
  assert.equal(resizedLogoSize(96, -12), 84);
  assert.equal(resizedLogoSize(LOGO3D_MAX_SIZE, 50), LOGO3D_MAX_SIZE);
  assert.equal(resizedLogoSize(LOGO3D_MIN_SIZE, -50), LOGO3D_MIN_SIZE);
});
