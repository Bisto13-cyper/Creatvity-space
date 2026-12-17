/**
 * Node tests for the in-app Docs registry (📖 Docs tab).
 * Run: npx esbuild tests/docs.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/docs.test.mjs
 *      node --test /tmp/docs.test.mjs
 *
 * Completeness guard: FEATURE_CHECKLIST is the contract — every feature
 * id must have an article, so a feature cannot ship undocumented.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOCS_ARTICLES,
  DOCS_CATEGORIES,
  FEATURE_CHECKLIST,
  TRY_IT_ACTIONS,
  docsArticleById,
  docsByCategory,
  docsNeighbors,
  searchDocs,
} from '../src/docs/content';

test('every checklist feature has a docs article', () => {
  const ids = new Set(DOCS_ARTICLES.map((a) => a.id));
  for (const feature of FEATURE_CHECKLIST) {
    assert.ok(ids.has(feature), `missing docs article for feature: ${feature}`);
  }
  // And no orphan articles outside the checklist (keeps the list honest).
  for (const article of DOCS_ARTICLES) {
    assert.ok(
      FEATURE_CHECKLIST.includes(article.id),
      `article not in FEATURE_CHECKLIST: ${article.id}`,
    );
  }
});

test('article ids are unique and categories are real + non-empty', () => {
  const ids = DOCS_ARTICLES.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  const catIds = new Set(DOCS_CATEGORIES.map((c) => c.id));
  assert.equal(catIds.size, DOCS_CATEGORIES.length);
  for (const article of DOCS_ARTICLES) {
    assert.ok(catIds.has(article.category), `${article.id}: unknown category`);
  }
  for (const cat of DOCS_CATEGORIES) {
    assert.ok(docsByCategory(cat.id).length > 0, `empty category: ${cat.id}`);
  }
});

test('every article has summary, steps, and an example', () => {
  for (const a of DOCS_ARTICLES) {
    assert.ok(a.title.trim().length > 0, a.id);
    assert.ok(a.summary.trim().length >= 40, `${a.id}: summary too thin`);
    assert.ok(a.steps.length >= 2, `${a.id}: needs how-to steps`);
    assert.ok(a.example.trim().length >= 20, `${a.id}: needs an example`);
    assert.ok(a.keywords.trim().length > 0, `${a.id}: needs search keywords`);
  }
});

test('try-it actions and related links are valid', () => {
  const valid = new Set<string>(TRY_IT_ACTIONS);
  for (const a of DOCS_ARTICLES) {
    if (a.tryIt) assert.ok(valid.has(a.tryIt.action), `${a.id}: bad try-it ${a.tryIt.action}`);
    for (const rel of a.related ?? []) {
      assert.ok(docsArticleById(rel), `${a.id}: related article missing: ${rel}`);
      assert.notEqual(rel, a.id, `${a.id}: related to itself`);
    }
  }
  const withTryIt = DOCS_ARTICLES.filter((a) => a.tryIt).length;
  assert.ok(withTryIt >= 15, `expected broad try-it coverage, got ${withTryIt}`);
});

test('docs search finds pinch, toggle, mcp (multi-word AND, title first)', () => {
  assert.equal(searchDocs('pinch')[0]?.id, 'zoom-gestures');
  assert.ok(searchDocs('toggle').some((a) => a.id === 'toggles'));
  assert.ok(searchDocs('mcp').some((a) => a.id === 'mcp-connect'));
  assert.ok(searchDocs('plugin marketplace').every(
    (a) => JSON.stringify(a).toLowerCase().includes('plugin'),
  ));
  assert.deepEqual(searchDocs('zzzznotathing'), []);
  assert.deepEqual(searchDocs(''), []);
});

test('neighbors walk the registry in order', () => {
  const first = DOCS_ARTICLES[0];
  const last = DOCS_ARTICLES[DOCS_ARTICLES.length - 1];
  assert.equal(docsNeighbors(first.id).prev, undefined);
  assert.equal(docsNeighbors(first.id).next?.id, DOCS_ARTICLES[1].id);
  assert.equal(docsNeighbors(last.id).next, undefined);
  assert.deepEqual(docsNeighbors('nope'), {});
});
