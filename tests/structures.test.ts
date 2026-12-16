/**
 * Node tests for 🎨 Customization structures.
 * Run: npx esbuild tests/structures.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/structures.test.mjs
 *      node --test /tmp/structures.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STRUCTURE_KINDS,
  STRUCTURE_META,
  columnBoxes,
  cyclePositions,
  defaultStructure,
  exportStructureLibrary,
  funnelWidths,
  matrixBoxes,
  mergeSavedStructures,
  nestedRects,
  normalizeSavedStructures,
  normalizeStructure,
  parseStructureLibrary,
  pyramidWidths,
  rekeyStructure,
  staircaseBoxes,
  structureConfigError,
  structureSearchText,
  vennCircles,
} from '../src/core/structures';
import { sampleProject, validateProjectDetailed } from '../src/core/project';
import { pageToSvg } from '../src/core/exportPage';
import { searchProject } from '../src/core/search';
import { applyCodeMutation, snapshotObject } from '../src/core/code';
import { createProject } from '../src/core/project';

test('every kind has a valid default within its item bounds', () => {
  assert.equal(STRUCTURE_KINDS.length, 13);
  for (const kind of STRUCTURE_KINDS) {
    const config = defaultStructure(kind);
    const normalized = normalizeStructure(config);
    assert.ok(normalized, kind);
    assert.equal(normalized.kind, kind);
    assert.ok(config.items.length >= STRUCTURE_META[kind].minItems, kind);
    assert.ok(config.items.length <= STRUCTURE_META[kind].maxItems, kind);
    assert.equal(structureConfigError(config), null, kind);
  }
});

test('requested seven + creative six are all present', () => {
  for (const kind of ['cycle', 'flow', 'pyramid', 'radial', 'nested', 'comparison', 'toggles']) {
    assert.equal(STRUCTURE_META[kind as keyof typeof STRUCTURE_META].group, 'requested', kind);
  }
  for (const kind of ['timeline', 'funnel', 'matrix', 'kanban', 'venn', 'staircase']) {
    assert.equal(STRUCTURE_META[kind as keyof typeof STRUCTURE_META].group, 'creative', kind);
  }
});

test('normalize repairs: clamps, defaults colors, drops label-less items', () => {
  const warnings: string[] = [];
  const config = normalizeStructure(
    {
      kind: 'cycle',
      title: 'x'.repeat(200),
      items: [
        { label: 'A', color: 'not a color!!' },
        { label: '' },
        { label: 'B' },
        { label: 'C', description: 'd'.repeat(300) },
        ...Array.from({ length: 12 }, (_, i) => ({ label: `Extra ${i}` })),
      ],
      options: { accent: '#123456', variant: 'bogus', direction: 'diagonal' },
    },
    warnings,
  );
  assert.ok(config);
  assert.equal(config.title.length, 120);
  assert.equal(config.items.length, 10); // cycle max
  assert.ok(config.items[0].color?.startsWith('#'));
  assert.equal(config.items[2].description?.length, 240);
  assert.equal(config.options?.accent, '#123456');
  assert.equal(config.options?.variant, undefined);
  assert.equal(config.options?.direction, undefined);
  assert.ok(warnings.length >= 2);
});

test('normalize rejects unknown kind and too-few items; matrix pads to 4', () => {
  assert.equal(normalizeStructure({ kind: 'spiral', items: [] }), undefined);
  assert.equal(
    normalizeStructure({ kind: 'cycle', items: [{ label: 'only' }] }),
    undefined,
  );
  const matrix = normalizeStructure({
    kind: 'matrix',
    title: 'M',
    items: [{ label: 'A' }, { label: 'B' }],
  });
  assert.equal(matrix?.items.length, 4);
  assert.ok(structureConfigError({ kind: 'nope' }));
  assert.ok(structureConfigError(null));
});

test('toggle config: content types, page link, workflow steps capped', () => {
  const config = normalizeStructure({
    kind: 'toggles',
    title: 'T',
    items: [
      { label: 'MD', contentType: 'markdown', content: '## Hi' },
      { label: 'Page', contentType: 'page', pageId: 'page-1' },
      { label: 'Flow', contentType: 'workflow', steps: Array(15).fill('step') },
      { label: 'Bad', contentType: 'video', content: 'x'.repeat(5000) },
    ],
  });
  assert.ok(config);
  assert.equal(config.items[0].contentType, 'markdown');
  assert.equal(config.items[1].pageId, 'page-1');
  assert.equal(config.items[2].steps?.length, 10);
  assert.equal(config.items[3].contentType, 'explanation');
  assert.equal(config.items[3].content?.length, 4000);
});

test('children capped and trimmed', () => {
  const config = normalizeStructure({
    kind: 'comparison',
    title: 'A vs B',
    items: [
      { label: 'A', children: Array(12).fill('point') },
      { label: 'B', children: ['  spaced  ', ''] },
    ],
  });
  assert.equal(config?.items[0].children?.length, 8);
  assert.deepEqual(config?.items[1].children, ['spaced']);
});

test('layout math: cycle/radial positions on circle, first at top', () => {
  const pos = cyclePositions(4, 50, 50, 36);
  assert.equal(pos.length, 4);
  assert.ok(Math.abs(pos[0].x - 50) < 1e-9 && Math.abs(pos[0].y - 14) < 1e-9);
  assert.ok(Math.abs(pos[1].x - 86) < 1e-9 && Math.abs(pos[1].y - 50) < 1e-9);
  for (const p of pos) {
    assert.ok(Math.abs(Math.hypot(p.x - 50, p.y - 50) - 36) < 1e-9);
  }
});

test('layout math: pyramid/funnel widths monotonic', () => {
  const pyr = pyramidWidths(4, 100);
  assert.ok(pyr[0] < pyr[1] && pyr[1] < pyr[2] && pyr[2] < pyr[3]);
  assert.equal(pyr[3], 100);
  const inv = pyramidWidths(4, 100, true);
  assert.deepEqual(inv, [...pyr].reverse());
  const fun = funnelWidths(4, 100);
  assert.equal(fun[0], 100);
  assert.ok(fun[0] > fun[1] && fun[1] > fun[2] && fun[2] > fun[3]);
});

test('layout math: nested rects shrink, columns/matrix/venn/staircase', () => {
  const nested = nestedRects(3, 400, 300, 30, 34);
  assert.ok(nested[0].width > nested[1].width && nested[1].width > nested[2].width);
  assert.ok(nested[2].x > nested[1].x && nested[2].y > nested[1].y);
  const cols = columnBoxes(3, 640, 400, 14);
  assert.equal(cols.length, 3);
  assert.ok(Math.abs(cols[2].x + cols[2].width - 640) < 1e-9);
  const matrix = matrixBoxes(540, 460);
  assert.equal(matrix.length, 4);
  assert.ok(matrix[3].x > 0 && matrix[3].y > 0);
  assert.equal(vennCircles(2, 540, 400).length, 2);
  assert.equal(vennCircles(3, 540, 400).length, 3);
  const stairs = staircaseBoxes(4, 640, 400);
  assert.ok(stairs[0].height < stairs[3].height);
  assert.equal(stairs[3].y + stairs[3].height, 400);
});

test('search text includes title, labels, children, toggle content', () => {
  const config = defaultStructure('toggles');
  const text = structureSearchText(config);
  assert.match(text, /Explore/);
  assert.match(text, /What is this/);
  assert.match(text, /Markdown works/);
});

test('reusable library: normalize, export/import round-trip, merge renames', () => {
  const entry = {
    id: 'saved-1',
    name: 'My Cycle',
    config: defaultStructure('cycle'),
    savedAt: '2026-12-16T00:00:00.000Z',
  };
  const file = exportStructureLibrary([entry]);
  const parsed = parseStructureLibrary(JSON.parse(JSON.stringify(file)));
  assert.equal(parsed?.length, 1);
  assert.equal(parsed?.[0].name, 'My Cycle');
  assert.equal(parseStructureLibrary({ kind: 'other', version: 1 }), null);
  assert.equal(normalizeSavedStructures('nope').length, 0);
  const { merged, added } = mergeSavedStructures([entry], parsed!);
  assert.equal(added, 1);
  assert.equal(merged.length, 2);
  assert.equal(merged[1].name, 'My Cycle (2)');
  assert.notEqual(merged[1].id, entry.id);
});

test('rekey gives fresh item ids (independent copy)', () => {
  const config = defaultStructure('flow');
  const copy = rekeyStructure(config);
  assert.deepEqual(
    copy.items.map((i) => i.label),
    config.items.map((i) => i.label),
  );
  assert.ok(copy.items.every((it, i) => it.id !== config.items[i].id));
});

test('sample project contains a toggles structure and validates clean', () => {
  const sample = sampleProject();
  const structures = sample.pages.flatMap((p) =>
    p.objects.filter((o) => o.type === 'structure'),
  );
  assert.equal(structures.length, 1);
  assert.equal(structures[0].properties.structure?.kind, 'toggles');
  const { project, errors, warnings } = validateProjectDetailed(
    JSON.parse(JSON.stringify(sample)),
  );
  assert.deepEqual(errors, []);
  assert.ok(project);
  assert.ok(!warnings.some((w) => /structure/i.test(w)), warnings.join(' | '));
});

test('import repairs invalid structure instead of dropping the object', () => {
  const sample = sampleProject();
  const raw = JSON.parse(JSON.stringify(sample));
  const page = raw.pages.find((p: { name: string }) => p.name === 'Inside DNS');
  const obj = page.objects.find((o: { type: string }) => o.type === 'structure');
  obj.properties.structure = { kind: 'bogus', items: [] };
  const { project, warnings } = validateProjectDetailed(raw);
  assert.ok(project);
  const repaired = project.pages
    .flatMap((p) => p.objects)
    .find((o) => o.id === obj.id);
  assert.equal(repaired?.type, 'structure');
  assert.equal(repaired?.properties.structure?.kind, 'cycle');
  assert.ok(warnings.some((w) => /structure/i.test(w)));
});

test('SVG export renders structure text (cycle + toggles + comparison)', () => {
  const project = createProject('Export test');
  const page = project.pages[0];
  for (const [i, kind] of (['cycle', 'toggles', 'comparison'] as const).entries()) {
    const config = defaultStructure(kind);
    page.objects.push({
      id: `structure-${kind}`,
      type: 'structure',
      position: { x: i * 700, y: 0 },
      size: { ...STRUCTURE_META[kind].defaultSize },
      properties: { text: config.title, structure: config },
      children: [],
      connections: [],
    });
  }
  const svg = pageToSvg(project, page);
  assert.match(svg, /The Cycle/);
  assert.match(svg, /Plan/);
  assert.match(svg, /What is this\?/);
  assert.match(svg, /VS/);
  assert.match(svg, /Option A/);
  assert.ok(!svg.includes('<script'));
});

test('search finds structure by item label and toggle content', () => {
  const sample = sampleProject();
  const byLabel = searchProject(sample, 'caching matters');
  assert.ok(byLabel.some((r) => r.objectType === 'structure'));
  const byContent = searchProject(sample, 'resolver remembers');
  assert.ok(byContent.some((r) => r.objectType === 'structure'));
});

test('code API: create + update structure with validation, snapshot exposes it', () => {
  const project = createProject('Code test');
  const pageId = project.pages[0].id;
  let seq = 0;
  const ctx = { currentPageId: pageId, makeId: (p: string) => `${p}-${++seq}` };
  const created = applyCodeMutation(
    project,
    {
      method: 'objects.create',
      args: {
        type: 'structure',
        x: 10,
        y: 20,
        structure: {
          kind: 'pyramid',
          title: 'Levels',
          items: [{ label: 'Top' }, { label: 'Base' }],
        },
      },
    },
    ctx,
  );
  const snapshot = created.result as ReturnType<typeof snapshotObject>;
  assert.equal(snapshot.type, 'structure');
  assert.equal(snapshot.structure?.kind, 'pyramid');
  assert.equal(snapshot.text, 'Levels');

  const updated = applyCodeMutation(
    created.project,
    {
      method: 'objects.update',
      args: [snapshot.id, { text: 'Renamed levels' }],
    },
    ctx,
  );
  const obj = updated.project.pages[0].objects.find((o) => o.id === snapshot.id);
  assert.equal(obj?.properties.structure?.title, 'Renamed levels');

  assert.throws(
    () =>
      applyCodeMutation(
        project,
        {
          method: 'objects.create',
          args: { type: 'structure', structure: { kind: 'spiral', items: [] } },
        },
        ctx,
      ),
    /structure/i,
  );
});
