/**
 * Node tests for page backgrounds / page groups / document pages.
 * Run: npx esbuild tests/page-features.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/page-features.test.mjs
 *      node --test /tmp/page-features.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addPageGroup,
  buildSidebarSections,
  deletePageGroup,
  documentPageMarkdown,
  markdownStats,
  movePageToGroup,
  normalizePageBackground,
  normalizePageGroups,
  pageBackgroundCss,
  pageBackgroundSvg,
  pruneDanglingPageGroupRefs,
} from '../src/core/pageFeatures';
import {
  createPage,
  createProject,
  sampleProject,
  validateProjectDetailed,
} from '../src/core/project';
import { pageToSvg } from '../src/core/exportPage';
import { searchProject } from '../src/core/search';
import { snapshotPage } from '../src/core/code';
import type { Page, Project } from '../src/core/types';

/* ---------------- backgrounds ---------------- */

test('background normalize: defaults, repairs, warnings', () => {
  assert.equal(normalizePageBackground(undefined), undefined);
  assert.equal(normalizePageBackground(null), undefined);
  assert.deepEqual(normalizePageBackground({}), { color: '#10121d', pattern: 'none' });
  const warnings: string[] = [];
  const bg = normalizePageBackground(
    { color: 'bogus color!', pattern: 'plaid', patternColor: '#abc', gradient: { from: '#111111' } },
    warnings,
  );
  assert.equal(bg?.color, '#10121d');
  assert.equal(bg?.pattern, 'none');
  assert.equal(bg?.patternColor, '#abc');
  assert.equal(bg?.gradient, undefined);
  assert.ok(warnings.length >= 3, warnings.join(' | '));
  const grad = normalizePageBackground({
    color: '#171d38', pattern: 'dots',
    gradient: { from: '#171d38', to: '#0c0f1e', angle: 495 },
  });
  assert.equal(grad?.gradient?.angle, 135);
});

test('background CSS: default look is byte-identical to the classic canvas', () => {
  assert.deepEqual(
    pageBackgroundCss(undefined, { variant: 'editor', scale: 2, offsetX: 10, offsetY: 20 }),
    {
      backgroundColor: '#10121d',
      backgroundImage: 'radial-gradient(circle, #2c3050 1.2px, transparent 1.2px)',
      backgroundSize: '56px 56px',
      backgroundPosition: '10px 20px',
    },
  );
  const stage = pageBackgroundCss(undefined, { variant: 'presentation' });
  assert.equal(stage.backgroundColor, '#0d0f1a');
  assert.match(stage.backgroundImage, /#232742/);
});

test('background CSS: gradient + grid layers, pattern pans in editor', () => {
  const css = pageBackgroundCss(
    {
      color: '#171d38', pattern: 'grid', patternColor: 'rgba(1,2,3,0.5)',
      gradient: { from: '#171d38', to: '#0c0f1e', angle: 135 },
    },
    { variant: 'editor', scale: 1, offsetX: 5, offsetY: 6 },
  );
  assert.match(css.backgroundImage, /linear-gradient\(rgba\(1,2,3,0\.5\) 1px/);
  assert.match(css.backgroundImage, /linear-gradient\(135deg, #171d38, #0c0f1e\)/);
  assert.equal(css.backgroundSize, '28px 28px, 28px 28px, 100% 100%');
  assert.equal(css.backgroundPosition, '5px 6px, 5px 6px, 0 0');
  const plain = pageBackgroundCss(
    { color: '#f5efe2', pattern: 'none' },
    { variant: 'presentation' },
  );
  assert.equal(plain.backgroundImage, 'none');
  assert.equal(plain.backgroundColor, '#f5efe2');
});

test('background SVG: gradient/pattern defs; default stays solid rect', () => {
  const esc = (s: string) => s;
  const def = pageBackgroundSvg(undefined, { x: 0, y: 0, width: 10, height: 10 }, esc);
  assert.equal(def.defs, '');
  assert.match(def.body, /fill="#10121d"/);
  const designed = pageBackgroundSvg(
    {
      color: '#171d38', pattern: 'dots', patternColor: '#4455ff',
      gradient: { from: '#171d38', to: '#0c0f1e', angle: 90 },
    },
    { x: -48, y: -48, width: 800, height: 500 },
    esc,
    'ves-page-bg',
  );
  assert.match(designed.defs, /linearGradient id="ves-page-bg-gradient"/);
  assert.match(designed.defs, /pattern id="ves-page-bg-pattern"/);
  assert.match(designed.body, /url\(#ves-page-bg-gradient\)/);
  assert.match(designed.body, /url\(#ves-page-bg-pattern\)/);
  // 90deg = to right: x1=0, x2=1, y centered.
  assert.match(designed.defs, /x1="0" y1="0\.5" x2="1" y2="0\.5"/);
});

test('vertical-lines pattern: normalize, CSS, SVG; lines stays horizontal', () => {
  const bg = normalizePageBackground({
    color: '#07182e', pattern: 'vertical-lines', patternColor: '#22d3ee',
  });
  assert.equal(bg?.pattern, 'vertical-lines');
  const css = pageBackgroundCss(bg, { variant: 'presentation' });
  assert.equal(css.backgroundImage, 'linear-gradient(90deg, #22d3ee 1px, transparent 1px)');
  assert.equal(css.backgroundSize, '28px 28px');
  const editor = pageBackgroundCss(bg, { variant: 'editor', scale: 2, offsetX: 3, offsetY: 4 });
  assert.equal(editor.backgroundSize, '56px 56px');
  assert.equal(editor.backgroundPosition, '3px 4px');
  const esc = (x: string) => x;
  const svg = pageBackgroundSvg(bg, { x: 0, y: 0, width: 100, height: 80 }, esc, 'vl');
  assert.match(svg.defs, /pattern id="vl-pattern"/);
  assert.match(svg.defs, /M 0\.5 0 L 0\.5 28/); // vertical stroke
  assert.match(svg.defs, /stroke="#22d3ee"/);
  assert.match(svg.body, /url\(#vl-pattern\)/);
  // The old 'lines' pattern is unchanged (horizontal).
  const horiz = pageBackgroundCss(
    { color: '#07182e', pattern: 'lines', patternColor: '#22d3ee' },
    { variant: 'presentation' },
  );
  assert.equal(horiz.backgroundImage, 'linear-gradient(#22d3ee 1px, transparent 1px)');
  const horizSvg = pageBackgroundSvg(
    { color: '#07182e', pattern: 'lines', patternColor: '#22d3ee' },
    { x: 0, y: 0, width: 10, height: 10 }, esc, 'hl',
  );
  assert.match(horizSvg.defs, /M 0 0\.5 L 28 0\.5/);
});

test('page SVG export carries the designed background', () => {
  const project = sampleProject();
  const svg = pageToSvg(project, project.pages[0]);
  assert.match(svg, /ves-page-bg-gradient/);
  assert.match(svg, /#171d38/);
  assert.match(svg, /ves-page-bg-pattern/);
});

/* ---------------- page groups ---------------- */

function groupedProject(): Project {
  const project = createProject('Groups');
  const [a] = project.pages;
  a.name = 'A';
  const b = createPage('B', a.id); // nested under A
  const c = createPage('C');
  project.pages.push(b, c);
  return project;
}

test('group ops: add/move/delete ungroups, undo-shaped pure updates', () => {
  let project = groupedProject();
  const [a, b] = project.pages;
  project = addPageGroup(project, { id: 'g1', name: 'Story', color: '#7c5cff' });
  project = movePageToGroup(project, a.id, 'g1');
  project = movePageToGroup(project, b.id, 'g1');
  assert.equal(project.pages[0].groupId, 'g1');
  const before = project;
  project = deletePageGroup(project, 'g1');
  assert.equal(project.pageGroups?.length, 0);
  assert.ok(project.pages.every((p) => !p.groupId));
  assert.equal(project.pages.length, 3);
  // Pure: the pre-delete project still has the group (undo snapshot shape).
  assert.equal(before.pageGroups?.length, 1);
});

test('sidebar sections: every page once, nesting preserved, promotion', () => {
  let project = groupedProject();
  const [a, b, c] = project.pages;
  project = addPageGroup(project, { id: 'g1', name: 'Story' });
  project = movePageToGroup(project, a.id, 'g1');
  // B (nested under A) stays ungrouped -> promoted in Ungrouped, depth kept.
  project = movePageToGroup(project, c.id, 'g1');
  const sections = buildSidebarSections(project);
  assert.equal(sections.length, 2);
  const [story, ungrouped] = sections;
  assert.equal(story.count, 2);
  assert.deepEqual(story.nodes.map((n) => n.page.name), ['A', 'C']);
  assert.equal(ungrouped.count, 1);
  assert.equal(ungrouped.nodes[0].page.name, 'B');
  assert.equal(ungrouped.nodes[0].depth, 2);
  // No groups at all: single classic section with the tree intact.
  const plain = buildSidebarSections(groupedProject());
  assert.equal(plain.length, 1);
  assert.equal(plain[0].group, null);
  assert.equal(plain[0].nodes[0].children[0].page.name, 'B');
});

test('group normalize: duplicates dropped, dangling refs pruned', () => {
  const warnings: string[] = [];
  const groups = normalizePageGroups(
    [
      { id: 'g1', name: 'Story', color: 'bogus!' },
      { id: 'g1', name: 'Dupe' },
      { name: 'No id' },
      'junk',
    ],
    warnings,
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0].color, undefined);
  assert.ok(warnings.length >= 3);
  const pages = [
    { id: 'p1', groupId: 'g1' },
    { id: 'p2', groupId: 'missing' },
    { id: 'p3' },
  ] as Page[];
  assert.equal(pruneDanglingPageGroupRefs(pages, groups), 1);
  assert.equal(pages[0].groupId, 'g1');
  assert.equal(pages[1].groupId, undefined);
});

/* ---------------- document pages ---------------- */

test('document markdown export + stats', () => {
  const page = createPage('Field Notes', null, {
    kind: 'document',
    markdown: 'The zebra sleeps.\n\n- [ ] wake it',
  });
  assert.equal(
    documentPageMarkdown(page),
    '# Field Notes\n\nThe zebra sleeps.\n\n- [ ] wake it\n',
  );
  const headed = { ...page, markdown: '# Already Titled\n\nBody' };
  assert.equal(documentPageMarkdown(headed), '# Already Titled\n\nBody\n');
  assert.deepEqual(markdownStats('one two\nthree'), { words: 3, chars: 13 });
});

test('import normalization: kind/markdown/background/groups repaired', () => {
  const raw = {
    format: 'visual-explanation-studio',
    version: 1,
    id: 'project-x',
    name: 'Import',
    pages: [
      {
        id: 'p1', name: 'Canvas', groupId: 'ghost',
        background: { color: '#241430', pattern: 'lines' },
        markdown: 'stray',
        objects: [], connections: [], groups: [], steps: [],
      },
      {
        id: 'p2', name: 'Notes', kind: 'document', groupId: 'g1',
        markdown: '# Notes\n\nzebraquokka',
        objects: [
          {
            id: 'o1', type: 'text', position: { x: 0, y: 0 },
            size: { width: 100, height: 40 }, properties: { text: 'stray' },
            children: [], connections: [],
          },
        ],
        connections: [], groups: [],
        steps: [{ id: 's1', title: 'S', objectIds: ['o1'] }],
      },
      {
        id: 'p3', name: 'Weird', kind: 'spreadsheet',
        objects: [], connections: [], groups: [], steps: [],
      },
    ],
    pageGroups: [
      { id: 'g1', name: 'Story', color: '#7c5cff' },
      { id: 'g1', name: 'Dupe' },
    ],
    activePageId: 'p1',
  };
  const { project, errors, warnings } = validateProjectDetailed(raw);
  assert.deepEqual(errors, []);
  assert.ok(project);
  const [canvas, notes, weird] = project.pages;
  assert.equal(canvas.groupId, undefined); // dangling pruned
  assert.equal(canvas.markdown, undefined); // stray dropped
  assert.deepEqual(canvas.background, { color: '#241430', pattern: 'lines' });
  assert.equal(notes.kind, 'document');
  assert.equal(notes.groupId, 'g1');
  assert.equal(notes.objects.length, 0); // canvas content dropped
  assert.equal(notes.steps?.length, 0);
  assert.match(notes.markdown ?? '', /zebraquokka/);
  assert.equal(weird.kind, undefined);
  assert.equal(project.pageGroups?.length, 1);
  assert.ok(warnings.length >= 4, warnings.join(' | '));
});

test('search finds markdown words and folder names', () => {
  const project = createProject('Search');
  project.pageGroups = [{ id: 'g1', name: 'Quokka Folder' }];
  const note = createPage('Field Notes', null, {
    kind: 'document',
    markdown: '# Observations\n\nThe zebraquokka sleeps at dawn.',
    groupId: 'g1',
  });
  project.pages.push(note);
  const byWord = searchProject(project, 'zebraquokka');
  assert.equal(byWord[0]?.pageId, note.id);
  assert.equal(byWord[0]?.icon, '📝');
  const byFolder = searchProject(project, 'quokka folder');
  assert.ok(byFolder.some((r) => r.pageId === note.id));
});

test('document SVG export is a labeled text picture on the background', () => {
  const project = createProject('Docs');
  const note = createPage('Spec', null, {
    kind: 'document',
    markdown: '# Spec\n\nHello **world**.',
    background: { color: '#171d38', pattern: 'grid' },
  });
  project.pages.push(note);
  const svg = pageToSvg(project, note);
  assert.match(svg, /📝 Spec/);
  assert.match(svg, /Hello world\./);
  assert.match(svg, /ves-page-bg-pattern/);
});

test('code snapshot exposes kind/group/background/capped markdown', () => {
  const project = createProject('Code');
  project.pageGroups = [{ id: 'g1', name: 'Story' }];
  const note = createPage('Notes', null, {
    kind: 'document',
    markdown: 'x'.repeat(25_000),
    groupId: 'g1',
    background: { color: '#171d38', pattern: 'dots' },
  });
  project.pages.push(note);
  const snap = snapshotPage(note, project);
  assert.equal(snap.kind, 'document');
  assert.equal(snap.groupName, 'Story');
  assert.equal(snap.background?.pattern, 'dots');
  assert.equal(snap.markdown?.length, 20_000);
  assert.equal(snap.markdownTruncated, true);
});

test('sample: designed background + Story folder, order unchanged', () => {
  const project = sampleProject();
  assert.equal(project.pages[0].background?.gradient?.from, '#171d38');
  assert.equal(project.pages[0].background?.pattern, 'dots');
  assert.equal(project.pageGroups?.[0].name, 'Story');
  assert.ok(project.pages.every((p) => p.groupId === project.pageGroups?.[0].id));
  assert.deepEqual(
    project.pages.map((p) => p.name),
    ['The Journey of a Click', 'Inside DNS', 'Pyramid of Blocks', 'Live data', 'Math'],
  );
  // Round-trips through import normalization without warnings about features.
  const { project: reloaded, warnings } = validateProjectDetailed(
    JSON.parse(JSON.stringify(project)),
  );
  assert.ok(reloaded);
  assert.equal(reloaded.pages[0].background?.pattern, 'dots');
  assert.equal(reloaded.pageGroups?.length, 1);
  assert.deepEqual(warnings, []);
});
