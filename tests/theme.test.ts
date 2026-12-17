/**
 * Node tests for the Leklaro theme registry (core/theme.ts).
 * Run: npx esbuild tests/theme.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/theme.test.mjs
 *      node --test /tmp/theme.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THEME,
  THEMES,
  THEME_STORAGE_KEY,
  isThemeId,
  parseTheme,
  themeMeta,
} from '../src/core/theme';

test('registry has exactly Leklaro (default), Dark, Light', () => {
  assert.deepEqual(
    THEMES.map((t) => t.id),
    ['leklaro', 'dark', 'light'],
  );
  assert.equal(DEFAULT_THEME, 'leklaro');
  assert.equal(THEMES[0].id, DEFAULT_THEME);
  for (const t of THEMES) {
    assert.ok(t.label.length > 0, t.id);
    assert.ok(t.description.length > 0, t.id);
  }
  assert.equal(themeMeta('light').scheme, 'light');
  assert.equal(themeMeta('leklaro').scheme, 'dark');
  assert.equal(themeMeta('dark').scheme, 'dark');
});

test('storage key keeps the historical ves.* prefix', () => {
  assert.equal(THEME_STORAGE_KEY, 'ves.theme.v1');
});

test('parseTheme accepts stored ids, defaults everything else to Leklaro', () => {
  assert.equal(parseTheme('leklaro'), 'leklaro');
  assert.equal(parseTheme('dark'), 'dark');
  assert.equal(parseTheme('light'), 'light');
  // New users, cleared storage, and corrupt/legacy values all land on
  // the brand theme — never on an OS-derived guess.
  assert.equal(parseTheme(null), 'leklaro');
  assert.equal(parseTheme(undefined), 'leklaro');
  assert.equal(parseTheme(''), 'leklaro');
  assert.equal(parseTheme('solarized'), 'leklaro');
  assert.equal(parseTheme('LIGHT'), 'leklaro');
});

test('isThemeId is a strict guard', () => {
  assert.ok(isThemeId('dark'));
  assert.ok(!isThemeId('Dark'));
  assert.ok(!isThemeId(null));
  assert.ok(!isThemeId(42));
  assert.ok(!isThemeId({ id: 'dark' }));
});
