/**
 * Node tests for 💥 explode / 🎨 implode structure conversion.
 * Run: npx esbuild tests/structure-convert.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/structure-convert.test.mjs
 *      node --test /tmp/structure-convert.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STRUCTURE_KINDS,
  defaultStructure,
  normalizeStructure,
} from '../src/core/structures';
import {
  explodeStructure,
  explodedSnapshotFor,
  inferStructureConfig,
  readingOrder,
  selectionBounds,
  suggestStructureKind,
} from '../src/core/structureConvert';
import { createObject, createPage, validateProjectDetailed } from '../src/core/project';
import type { Page, Project, StudioObject } from '../src/core/types';
import { PROJECT_FORMAT, PROJECT_FORMAT_VERSION } from '../src/core/types';

function structureObject(kind: (typeof STRUCTURE_KINDS)[number]): StudioObject {
  const config = defaultStructure(kind);
  return createObject('structure', { x: 100, y: 80 }, {
    size: { width: 640, height: 460 },
    properties: { text: config.title, structure: config },
  });
}

test('explode: every kind yields grouped native objects inside bounds', () => {
  for (const kind of STRUCTURE_KINDS) {
    const obj = structureObject(kind);
    const result = explodeStructure(obj);
    assert.ok(result, kind);
    assert.ok(result.objects.length >= 3, `${kind}: ${result.objects.length} objects`);
    assert.equal(result.group.name, result.config.title, kind);
    assert.ok(result.group.explodedFrom, kind);
    assert.deepEqual(result.group.explodedFrom.bounds, { x: 100, y: 80, width: 640, height: 460 });
    for (const o of result.objects) {
      assert.equal(o.groupId, result.group.id, kind);
      assert.notEqual(o.type, 'structure', kind);
      // Inside bounds (small tolerance for radial chips / venn labels).
      assert.ok(o.position.x >= 100 - 90 && o.position.y >= 80 - 90, `${kind} ${o.id} pos`);
      assert.ok(
        o.position.x + o.size.width <= 740 + 90 &&
          o.position.y + o.size.height <= 540 + 90,
        `${kind} ${o.id} extent`,
      );
    }
    const rep = result.objects.find((o) => o.id === result.representativeId);
    assert.ok(rep, kind);
    assert.ok(rep.properties.explodedFrom, `${kind} representative snapshot`);
    // Labels preserved somewhere in the exploded set.
    const allText = result.objects.map((o) => o.properties.text ?? '').join('\n');
    for (const item of result.config.items) {
      assert.ok(allText.includes(item.label), `${kind} label ${item.label}`);
    }
    // Connections only reference exploded objects.
    const ids = new Set(result.objects.map((o) => o.id));
    for (const c of result.connections) {
      assert.ok(ids.has(c.fromId) && ids.has(c.toId), kind);
    }
  }
});

test('explode: arrow kinds create connections', () => {
  const cycle = explodeStructure(structureObject('cycle'))!;
  assert.equal(cycle.connections.length, 4); // ring of 4
  const flow = explodeStructure(structureObject('flow'))!;
  assert.equal(flow.connections.length, 3); // 4 steps sequential
  const radial = explodeStructure(structureObject('radial'))!;
  assert.ok(radial.connections.length >= 4 + 6); // center->branch + branch->chips
  const timeline = explodeStructure(structureObject('timeline'))!;
  assert.equal(timeline.connections.length, 3);
  const staircase = explodeStructure(structureObject('staircase'))!;
  assert.equal(staircase.connections.length, 3);
  const pyramid = explodeStructure(structureObject('pyramid'))!;
  assert.equal(pyramid.connections.length, 0);
});

test('explode toggles: page link becomes portal container, workflow connects', () => {
  const config = defaultStructure('toggles');
  config.items.push({
    id: 'item-page', label: 'Dive in', color: '#22b8cf',
    contentType: 'page', pageId: 'page-xyz', content: 'Go deeper',
  });
  const obj = createObject('structure', { x: 0, y: 0 }, {
    size: { width: 520, height: 480 },
    properties: { text: config.title, structure: config },
  });
  const result = explodeStructure(obj)!;
  const portal = result.objects.find((o) => o.properties.linkedPageId === 'page-xyz');
  assert.ok(portal);
  assert.equal(portal.type, 'container');
  const notes = result.objects.filter((o) => o.type === 'note');
  assert.ok(notes.some((n) => (n.properties.text ?? '').includes('Markdown works')));
  assert.ok(result.connections.length >= 2); // workflow steps
});

test('explode comparison/matrix/kanban: containers + children rows', () => {
  for (const kind of ['comparison', 'kanban', 'matrix'] as const) {
    const result = explodeStructure(structureObject(kind))!;
    const containers = result.objects.filter((o) => o.type === 'container');
    assert.equal(containers.length, result.config.items.length, kind);
  }
  const comparison = explodeStructure(structureObject('comparison'))!;
  assert.ok(
    comparison.objects.some((o) => (o.properties.text ?? '').includes('VS')),
    'VS badge',
  );
});

test('explode rejects non-structures and invalid configs', () => {
  assert.equal(explodeStructure(createObject('shape', { x: 0, y: 0 })), null);
  const bad = createObject('structure', { x: 0, y: 0 }, {
    properties: { structure: { kind: 'nope', title: 'x', items: [] } as never },
  });
  assert.equal(explodeStructure(bad), null);
});

test('implode inference: reading order, labels, colors, descriptions', () => {
  const mk = (x: number, y: number, text: string, fill: string) =>
    createObject('shape', { x, y }, { properties: { text, fill, shape: 'rect' } });
  const objects = [
    mk(300, 0, '🚀 Launch\nShip it', '#0ea47a'),
    mk(0, 0, 'Plan', '#4f6df5'),
    mk(150, 4, 'Build', '#7c5cff'),
    mk(0, 200, 'Retro', '#ffb020'),
  ];
  assert.deepEqual(
    readingOrder(objects).map((o) => o.properties.text?.split('\n')[0]),
    ['Plan', 'Build', '🚀 Launch', 'Retro'],
  );
  const config = inferStructureConfig(objects, 'flow', 'My Flow');
  assert.equal(config.title, 'My Flow');
  assert.deepEqual(config.items.map((i) => i.label), ['Plan', 'Build', 'Launch', 'Retro']);
  assert.equal(config.items[2].icon, '🚀');
  assert.equal(config.items[2].description, 'Ship it');
  assert.equal(config.items[0].color, '#4f6df5');
  assert.ok(normalizeStructure(config));
});

test('implode inference: containers become columns with inside children', () => {
  const colA = createObject('container', { x: 0, y: 0 }, {
    size: { width: 200, height: 300 }, properties: { text: 'Pros', fill: '#0ea47a26' },
  });
  const colB = createObject('container', { x: 220, y: 0 }, {
    size: { width: 200, height: 300 }, properties: { text: 'Cons', fill: '#ff6b7a26' },
  });
  const inside = (x: number, y: number, text: string) =>
    createObject('text', { x, y }, { size: { width: 160, height: 30 }, properties: { text } });
  const config = inferStructureConfig(
    [colA, colB, inside(20, 60, 'Fast'), inside(20, 100, 'Simple'), inside(240, 60, 'Risky')],
    'comparison',
    'Tradeoffs',
  );
  assert.equal(config.items.length, 2);
  assert.deepEqual(config.items[0].children, ['Fast', 'Simple']);
  assert.deepEqual(config.items[1].children, ['Risky']);
  assert.equal(config.items[0].color, '#0ea47a'); // alpha stripped
});

test('implode inference: toggles fold title-bar + content pairs', () => {
  const bar = createObject('shape', { x: 0, y: 0 }, {
    size: { width: 400, height: 40 }, properties: { text: '▾ Details', fill: '#4f6df5' },
  });
  const body = createObject('note', { x: 14, y: 48 }, {
    size: { width: 372, height: 90 }, properties: { text: '## Hello\n\n- point' },
  });
  const portal = createObject('container', { x: 14, y: 200 }, {
    size: { width: 372, height: 80 },
    properties: { text: 'Dive', linkedPageId: 'page-1' },
  });
  const config = inferStructureConfig([bar, body, portal], 'toggles', 'Explore');
  assert.equal(config.items.length, 2);
  assert.equal(config.items[0].label, 'Details');
  assert.equal(config.items[0].contentType, 'markdown');
  assert.ok(config.items[0].content?.includes('Hello'));
  assert.equal(config.items[1].contentType, 'page');
  assert.equal(config.items[1].pageId, 'page-1');
});

test('implode inference pads/trims to kind bounds and stays valid', () => {
  const one = [createObject('shape', { x: 0, y: 0 }, { properties: { text: 'Only' } })];
  const cycle = inferStructureConfig(one, 'cycle');
  assert.equal(cycle.items.length, 3);
  assert.ok(normalizeStructure(cycle));
  const many = Array.from({ length: 12 }, (_, i) =>
    createObject('shape', { x: i * 100, y: 0 }, { properties: { text: `S${i}` } }),
  );
  const flow = inferStructureConfig(many, 'flow');
  assert.equal(flow.items.length, 8);
  const matrix = inferStructureConfig(many, 'matrix');
  assert.equal(matrix.items.length, 4);
});

test('suggestStructureKind heuristics', () => {
  const portal = createObject('container', { x: 0, y: 0 }, {
    properties: { text: 'P', linkedPageId: 'page-1' },
  });
  assert.equal(suggestStructureKind([portal]), 'toggles');
  const circle = (x: number) =>
    createObject('shape', { x, y: 0 }, { properties: { text: 'C', shape: 'circle' } });
  assert.equal(suggestStructureKind([circle(0), circle(100)]), 'venn');
  const box = (x: number) =>
    createObject('container', { x, y: 0 }, { properties: { text: 'Box' } });
  assert.equal(suggestStructureKind([box(0), box(300)]), 'comparison');
  assert.equal(suggestStructureKind([box(0), box(300), box(600), box(900)]), 'matrix');
});

test('round-trip: explode -> snapshot -> exact config + bounds', () => {
  const obj = structureObject('cycle');
  const result = explodeStructure(obj)!;
  const page: Page = {
    ...createPage('P'),
    objects: result.objects,
    connections: result.connections,
    groups: [result.group],
  };
  const snapshot = explodedSnapshotFor(page, result.objects.map((o) => o.id));
  assert.ok(snapshot);
  assert.deepEqual(snapshot.config, normalizeStructure(defaultStructure('cycle')) && result.config);
  assert.deepEqual(snapshot.bounds, { x: 100, y: 80, width: 640, height: 460 });
  // Snapshot survives ungrouping via the representative mirror.
  const ungrouped: Page = {
    ...page,
    groups: [],
    objects: result.objects.map((o) => ({ ...o, groupId: null })),
  };
  const snap2 = explodedSnapshotFor(ungrouped, [result.representativeId]);
  assert.ok(snap2);
  assert.equal(snap2.config.kind, 'cycle');
  assert.equal(explodedSnapshotFor(page, ['missing']), null);
});

test('exploded snapshot survives project import normalization', () => {
  const obj = structureObject('flow');
  const result = explodeStructure(obj)!;
  const page: Page = {
    ...createPage('P'),
    objects: result.objects,
    connections: result.connections,
    groups: [result.group],
  };
  const project: Project = {
    format: PROJECT_FORMAT,
    version: PROJECT_FORMAT_VERSION,
    id: 'project-test',
    name: 'T',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    pages: [page],
    activePageId: page.id,
  };
  const { project: loaded, errors } = validateProjectDetailed(
    JSON.parse(JSON.stringify(project)),
  );
  assert.deepEqual(errors, []);
  assert.ok(loaded);
  const loadedPage = loaded.pages[0];
  assert.ok(loadedPage.groups[0].explodedFrom);
  const snapshot = explodedSnapshotFor(
    loadedPage,
    loadedPage.objects.map((o) => o.id),
  );
  assert.ok(snapshot);
  assert.equal(snapshot.config.kind, 'flow');
});

test('selectionBounds covers all objects', () => {
  const a = createObject('shape', { x: 10, y: 20 }, { size: { width: 100, height: 50 } });
  const b = createObject('shape', { x: 200, y: 5 }, { size: { width: 80, height: 120 } });
  assert.deepEqual(selectionBounds([a, b]), { x: 10, y: 5, width: 270, height: 120 });
});
