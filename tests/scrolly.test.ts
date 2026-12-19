/**
 * Node tests for scrollytelling export (core/scrolly.ts + the tagged-SVG
 * hooks in core/exportPage.ts). Run:
 *   npx esbuild tests/scrolly.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/scrolly.test.mjs
 *   node --test /tmp/scrolly.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCROLLY_CSP,
  buildScrollyHtml,
  embedProjectImages,
  extractScrollySteps,
  safeCssColor,
  scrollyFilename,
  scrollyMarkdown,
} from '../src/core/scrolly';
import { pageToSvg } from '../src/core/exportPage';
import { sampleProject } from '../src/core/project';
import type { Page, Project, StudioObject } from '../src/core/types';

const obj = (
  id: string,
  type: StudioObject['type'],
  properties: StudioObject['properties'],
  extra: Partial<StudioObject> = {},
): StudioObject => ({
  id,
  type,
  position: { x: 0, y: 0 },
  size: { width: 200, height: 100 },
  properties,
  children: [],
  connections: [],
  ...extra,
});

const page = (partial: Partial<Page> & { id: string; name: string }): Page => ({
  objects: [],
  connections: [],
  groups: [],
  steps: [],
  ...partial,
});

const projectWith = (pages: Page[], name = 'Test Project'): Project => ({
  format: 'visual-explanation-studio',
  version: 1,
  id: 'project-test',
  name,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  activePageId: pages[0].id,
  pages,
});

/* ---------------- step extraction ---------------- */

test('sample project extracts 11 beats in presentation (depth-first) order', () => {
  const steps = extractScrollySteps(sampleProject());
  assert.deepEqual(
    steps.map((s) => s.title),
    [
      'A click begins',
      'Ask DNS, the phone book',
      'The request travels as packets',
      'The server answers',
      'Inside the phone book',
      'Asking the root',
      'Pyramid of Blocks',
      'One variable, many views',
      'Text and chart follow',
      'Derive it, state by state',
      'A slider inside the math',
    ],
  );
  // Nested Inside DNS presents right after its parent page's story.
  assert.equal(steps[4].pagePath, 'The Journey of a Click / Inside DNS');
  assert.equal(steps[6].stepIndex, null, 'page without steps = implicit beat');
  assert.ok(steps[0].note.includes('hit Enter'));
  assert.ok(steps[0].enteringLabels.some((l) => l.includes('Your Browser')));
  // Reveal is cumulative within a page.
  for (let i = 1; i < 4; i++) {
    for (const id of steps[i - 1].revealedIds) {
      assert.ok(steps[i].revealedIds.includes(id), `step ${i} keeps earlier reveals`);
    }
  }
  assert.ok(steps[0].bounds && steps[3].bounds);
  assert.ok(steps[3].bounds!.maxX > steps[0].bounds!.maxX, 'camera widens as story grows');
});

test('unstepped objects reveal with the first beat; hidden objects are excluded', () => {
  const p = projectWith([
    page({
      id: 'p1',
      name: 'Page',
      objects: [
        obj('always', 'text', { text: 'Always' }),
        obj('later', 'shape', { text: 'Later' }, { position: { x: 500, y: 0 } }),
        obj('hidden', 'shape', { text: 'Hidden' }, { visible: false, position: { x: 5000, y: 0 } }),
      ],
      steps: [
        { id: 's1', title: 'One', objectIds: [] },
        { id: 's2', title: 'Two', objectIds: ['later'] },
      ],
    }),
  ]);
  const steps = extractScrollySteps(p);
  assert.deepEqual(steps[0].enteringIds, ['always']);
  assert.deepEqual(steps[1].enteringIds, ['later']);
  assert.ok(steps[1].bounds!.maxX < 1000, 'hidden object does not stretch the camera');
  const html = buildScrollyHtml(p);
  assert.ok(!html.includes('data-object-id="hidden"'));
});

test('note pages become beats carrying their Markdown', () => {
  const p = projectWith([
    page({ id: 'p1', name: 'Canvas', objects: [obj('a', 'text', { text: 'Hi' })] }),
    page({
      id: 'p2',
      name: 'Notes',
      kind: 'document',
      markdown: '# Heading\n\nSome **bold** notes.',
    }),
  ]);
  const steps = extractScrollySteps(p);
  assert.equal(steps.length, 2);
  assert.equal(steps[1].kind, 'document');
  assert.equal(steps[1].bounds, null);
  assert.ok(steps[1].markdown?.includes('**bold**'));
  const html = buildScrollyHtml(p);
  assert.ok(html.includes('<strong>bold</strong>'), 'card renders safe Markdown');
  assert.ok(html.includes('Note page'), 'stage sheet labels the note page');
  assert.ok(html.includes('<li>Heading</li>'), 'stage sheet shows the outline');
});

test('stored step camera converts to an approximated viewBox', () => {
  const p = projectWith([
    page({
      id: 'p1',
      name: 'Page',
      objects: [obj('a', 'text', { text: 'Hi' })],
      steps: [{ id: 's1', title: 'Framed', objectIds: ['a'], camera: { x: -100, y: 50, zoom: 2 } }],
    }),
  ]);
  const [step] = extractScrollySteps(p);
  assert.deepEqual(step.cameraViewBox, [50, -25, 600, 400]);
});

/* ---------------- HTML generation ---------------- */

test('sample HTML is a complete scrollytelling document', () => {
  const html = buildScrollyHtml(sampleProject());
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes(`content="${SCROLLY_CSP}"`), 'CSP meta present');
  assert.ok(html.includes('position:sticky'), 'sticky stage');
  assert.ok(html.includes('id="progress"'), 'progress bar');
  assert.ok(html.includes('id="scrolly-prev"') && html.includes('id="scrolly-next"'));
  assert.ok(html.includes('ArrowDown') && html.includes('PageDown'), 'keyboard fallback');
  assert.ok(html.includes('IntersectionObserver'), 'scroll drives activation');
  assert.ok(html.includes('prefers-reduced-motion'), 'reduced-motion fallback');
  assert.ok(html.includes('@media print'), 'print fallback');
  assert.ok(html.includes('How the Internet Works'));
  assert.ok(html.includes('A click begins'));
  assert.ok(html.includes('Asking the root'));
  assert.equal((html.match(/class="step[ "]/g) ?? []).length, 11);
  assert.equal((html.match(/class="page-stage/g) ?? []).length, 5);
  // Reveal tagging: later-step objects start unrevealed, step-0 ones shown.
  assert.ok(html.includes('data-reveal="3"'));
  assert.ok(/scrolly-obj is-revealed/.test(html));
  // Structure stagger (simplified): item count + delay custom properties.
  assert.ok(html.includes('is-structure'));
  assert.ok(html.includes('--items:3'), 'Explore DNS toggles carry their item count');
  // Connections reveal with their later endpoint.
  assert.ok(html.includes('scrolly-conn'));
});

test('exported HTML makes no external requests', () => {
  const p = projectWith([
    page({
      id: 'p1',
      name: 'Page',
      objects: [
        obj('img1', 'image', { src: 'https://example.com/cat.png', alt: 'A cat' }),
        obj('img2', 'image', { src: 'asset:asset-0123456789abcdef', alt: 'Uploaded' }),
        obj('note1', 'note', { text: 'See [the docs](https://example.com/docs) please' }),
      ],
    }),
    page({
      id: 'p2',
      name: 'Notes',
      kind: 'document',
      markdown: 'Link: [click](https://example.com/evil) and ![x](https://example.com/x.png)',
    }),
  ]);
  const html = buildScrollyHtml(p);
  assert.ok(!/https?:\/\//.test(html), 'no http(s) references anywhere');
  assert.ok(!/<link\b/.test(html));
  assert.ok(!/@import/.test(html));
  assert.ok(!/url\(\s*['"]?(?!#)/.test(html), 'only internal url(#…) fragment refs');
  assert.ok(html.includes('image not embedded'), 'unfetched images placeholder');
  assert.ok(html.includes('A cat'), 'placeholder keeps the alt text');
  assert.ok(html.includes('the docs'), 'markdown link text survives, href does not');
});

test('embedded data-URI images are kept; non-data overrides are refused', () => {
  const p = projectWith([
    page({
      id: 'p1',
      name: 'Page',
      objects: [obj('img1', 'image', { src: 'https://example.com/cat.png', alt: 'A cat' })],
    }),
  ]);
  const dataUri = 'data:image/png;base64,iVBORw0KGgo=';
  const embedded = buildScrollyHtml(p, {
    imageSrcOverrides: new Map([['https://example.com/cat.png', dataUri]]),
  });
  assert.ok(embedded.includes(`href="${dataUri}"`));
  const refused = buildScrollyHtml(p, {
    imageSrcOverrides: new Map([['https://example.com/cat.png', 'https://evil.example/x.png']]),
  });
  assert.ok(!refused.includes('evil.example'));
  assert.ok(refused.includes('image not embedded'));
});

/* ---------------- escaping / XSS ---------------- */

test('project content is escaped everywhere (XSS-safe)', () => {
  const payload = '<script>alert(1)</script>';
  const p = projectWith(
    [
      page({
        id: 'p1',
        name: `Page ${payload}`,
        objects: [
          obj('a', 'shape', { text: `"><img src=x onerror=alert(2)>`, fill: 'red" onload="alert(3)' }),
          obj('b', 'note', { text: `${payload}\n\n[click](javascript:alert(4))` }),
        ],
        connections: [{ id: 'c1', fromId: 'a', toId: 'b', label: payload }],
        steps: [
          {
            id: 's1',
            title: `Step ${payload}`,
            objectIds: ['a', 'b'],
            note: `Note ${payload} "quoted"`,
          },
        ],
      }),
      page({
        id: 'p2',
        name: 'Notes',
        kind: 'document',
        markdown: `# ${payload}\n\n<img src=x onerror=alert(5)>\n\n- [ ] task ${payload}`,
      }),
    ],
    `Project ${payload}`,
  );
  const html = buildScrollyHtml(p);
  assert.ok(!html.includes(payload), 'raw payload never reaches the document');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'escaped form shown');
  assert.ok(!html.includes('onerror=alert(2)>'), 'attribute breakout escaped');
  assert.ok(!html.includes('javascript:alert'), 'javascript: links never become anchors');
  assert.ok(!/<img\b/.test(html), 'no injected img elements');
  // The only <script> elements are ours: js-class, JSON data, runtime.
  assert.equal((html.match(/<script/g) ?? []).length, 3);
  // Metadata JSON cannot break out of its script block either.
  assert.ok(html.includes('\\u003cscript\\u003e'));
});

test('scrollyMarkdown flattens links and disables checkboxes', () => {
  const html = scrollyMarkdown('- [x] done\n\n[site](https://example.com) and **bold**');
  assert.ok(html.includes('disabled'));
  assert.ok(!html.includes('<a '));
  assert.ok(html.includes('site'));
  assert.ok(html.includes('<strong>bold</strong>'));
});

test('safeCssColor only lets plain colors into inline styles', () => {
  assert.equal(safeCssColor('#171d38'), '#171d38');
  assert.equal(safeCssColor('rgba(148, 163, 255, 0.20)'), 'rgba(148, 163, 255, 0.20)');
  assert.equal(safeCssColor('red; background:url(x)'), '#10121d');
  assert.equal(safeCssColor('expression(alert(1))'), '#10121d');
  assert.equal(safeCssColor(undefined), '#10121d');
});

/* ---------------- image embedding ---------------- */

test('embedProjectImages fetches assets + external URLs, reports failures', async () => {
  const p = projectWith([
    page({
      id: 'p1',
      name: 'Page',
      objects: [
        obj('i1', 'image', { src: 'asset:asset-0123456789abcdef', alt: 'asset' }),
        obj('i2', 'image', { src: 'https://example.com/cat.png', alt: 'cat' }),
        obj('i3', 'image', { src: 'https://example.com/gone.png', alt: 'gone' }),
        obj('i4', 'image', { src: 'https://example.com/page.html', alt: 'html' }),
        obj('i5', 'image', { src: 'data:image/png;base64,AAAA', alt: 'inline' }),
      ],
    }),
  ]);
  const fetched: string[] = [];
  const fakeFetch = (async (url: string) => {
    fetched.push(String(url));
    if (String(url).includes('gone')) return { ok: false, status: 404 };
    const type = String(url).includes('page.html') ? 'text/html' : 'image/png';
    return {
      ok: true,
      status: 200,
      blob: async () => ({
        type,
        size: 4,
        arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
      }),
    };
  }) as unknown as typeof fetch;
  const { overrides, failures } = await embedProjectImages(p, 'http://localhost:8000/', fakeFetch);
  assert.ok(
    fetched.some((u) => u === 'http://localhost:8000/assets/asset-0123456789abcdef'),
    'asset: refs fetch through the backend URL',
  );
  assert.ok(fetched.some((u) => u === 'https://example.com/cat.png'));
  assert.ok(overrides.get('asset:asset-0123456789abcdef')?.startsWith('data:image/png;base64,'));
  assert.ok(overrides.get('https://example.com/cat.png')?.startsWith('data:image/png;base64,'));
  assert.deepEqual(failures.sort(), [
    'https://example.com/gone.png',
    'https://example.com/page.html',
  ]);
  assert.ok(!overrides.has('data:image/png;base64,AAAA'), 'data URIs need no fetch');
});

/* ---------------- filename + exportPage hooks ---------------- */

test('scrollyFilename is a dated slug', () => {
  const p = projectWith([page({ id: 'p1', name: 'Page' })], 'How the Internet Works!');
  assert.equal(
    scrollyFilename(p, new Date(2026, 11, 19)),
    'how-the-internet-works-scrolly-2026-12-19.html',
  );
});

test('pageToSvg defaults are unchanged; inline/tagged mode is additive', () => {
  const p = projectWith([
    page({
      id: 'p1',
      name: 'Page',
      objects: [obj('a', 'shape', { text: 'A' }), obj('b', 'shape', { text: 'B' })],
      connections: [{ id: 'c1', fromId: 'a', toId: 'b', label: 'goes' }],
    }),
  ]);
  const classic = pageToSvg(p, p.pages[0]);
  assert.ok(classic.startsWith('<?xml'));
  assert.ok(classic.includes('id="ves-arrow"'));
  assert.ok(!classic.includes('data-reveal'));
  const inline = pageToSvg(p, p.pages[0], {
    inline: true,
    idPrefix: 'x-',
    objectGroupAttrs: (o) => ({ class: 'tagged', 'data-id': o.id }),
    connectionGroupAttrs: () => ({ class: 'tagged-conn' }),
  });
  assert.ok(!inline.startsWith('<?xml'));
  assert.ok(!inline.includes('xmlns'));
  assert.ok(inline.includes('id="x-arrow"'));
  assert.ok(inline.includes('marker-end="url(#x-arrow)"'));
  assert.ok(inline.includes('<g class="tagged" data-id="a">'));
  assert.ok(inline.includes('<g class="tagged-conn">'));
});
