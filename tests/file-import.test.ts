/**
 * Node tests for safe HTML/PDF file import (src/core/fileImport.ts).
 * Run: npx esbuild tests/file-import.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/file-import.test.mjs
 *      node --test /tmp/file-import.test.mjs
 *
 * The XSS fixtures are the contract: imported HTML is inert data — no
 * script/style/iframe/form content, no event handlers, and no unsafe URL
 * scheme may survive into the Markdown, title, or collected images.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildImportedPages,
  buildPdfImportedPages,
  classifyImportFile,
  htmlToMarkdown,
  isDommandFile,
  isHtmlFile,
  isPdfFile,
  isSafeImageUrl,
  isSafeLinkUrl,
  layoutPdfPages,
  pdfTextItemsToMarkdown,
  planPdfImport,
} from '../src/core/fileImport';
import { renderMarkdown } from '../src/core/markdown';
import { createProject, validateProjectDetailed } from '../src/core/project';

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('XSS: scripts, styles, embeds, forms and handlers never survive', () => {
  const html = `<!doctype html>
<html><head>
  <title>Safe &amp; Sound</title>
  <style>body { background: url(javascript:alert(1)) }</style>
  <script>alert('head')</script>
</head>
<body onload="alert('body')">
  <h1 onclick="alert(1)">Hello</h1>
  <script>alert('xss')</script>
  <p>Before<script>document.write('<p>evil</p>')</script> after.</p>
  <img src="https://example.com/cat.png" alt="Cat" onerror="alert(1)">
  <img src="x" onerror="alert(2)">
  <iframe src="https://evil.example" srcdoc="<script>alert(3)</script>"></iframe>
  <object data="evil.swf"></object>
  <embed src="evil.swf">
  <form action="https://evil.example"><input name="pw"><button>Send</button></form>
  <svg onload="alert(4)"><a xlink:href="javascript:alert(5)"><text>click</text></a></svg>
  <math><mi xlink:href="data:x,<script>alert(6)</script>">x</mi></math>
  <div style="xss:expression(alert(7))" onmouseover="alert(8)">Styled text</div>
  <!-- <script>alert(9)</script> -->
  <noscript><p>noscript text</p></noscript>
  <template><p>template text</p></template>
  <a href="https://example.com/ok">good link</a>
</body></html>`;
  const result = htmlToMarkdown(html);
  const everything = JSON.stringify(result);
  for (const forbidden of [
    '<script', 'alert(', 'onerror', 'onclick', 'onload', 'onmouseover',
    'javascript:', '<iframe', 'evil.swf', 'evil.example', '<svg', '<math',
    'expression(', 'noscript text', 'template text', 'srcdoc', 'style=',
  ]) {
    assert.ok(!everything.includes(forbidden), `leaked: ${forbidden}\n${result.markdown}`);
  }
  assert.equal(result.title, 'Safe & Sound');
  assert.match(result.markdown, /^# Hello/m);
  assert.match(result.markdown, /Before after\./);
  assert.match(result.markdown, /!\[Cat\]\(https:\/\/example\.com\/cat\.png\)/);
  assert.match(result.markdown, /Styled text/);
  assert.match(result.markdown, /\[good link\]\(https:\/\/example\.com\/ok\)/);
  assert.deepEqual(result.images, [{ src: 'https://example.com/cat.png', alt: 'Cat' }]);
  assert.ok(result.warnings.some((w) => w.includes('active/embedded')));
  assert.ok(result.warnings.some((w) => w.includes('form')));
});

test('XSS: unsafe link/image URL schemes degrade to text/alt', () => {
  const html = `
    <p><a href="javascript:alert(1)">js</a>
    <a href="&#106;avascript:alert(1)">entity js</a>
    <a href="java&#9;script:alert(1)">tab js</a>
    <a href="  JaVaScRiPt:alert(1)">spaced js</a>
    <a href="data:text/html,<script>alert(1)</script>">data html</a>
    <a href="vbscript:msgbox">vb</a>
    <a href="//evil.example/x">protocol relative</a>
    <a href="/relative/path">relative</a>
    <a href="#fragment">fragment</a>
    <a href="https://user:pass@example.com/">userinfo</a>
    <a href="mailto:someone@example.com">mail</a>
    <a href="https://example.com/a_(b)">parens</a></p>
    <img src="javascript:alert(1)" alt="js img">
    <img src="data:image/svg+xml,<svg onload=alert(1)>" alt="svg img">
    <img src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==" alt="html img">
    <img src="${PNG_DATA_URL}" alt="pixel">`;
  const result = htmlToMarkdown(html);
  for (const label of [
    'js', 'entity js', 'tab js', 'spaced js', 'data html', 'vb',
    'protocol relative', 'relative', 'fragment', 'userinfo',
    'js img', 'svg img', 'html img',
  ]) {
    assert.ok(result.markdown.includes(label), `missing text: ${label}`);
    assert.ok(
      !result.markdown.includes(`[${label}](`),
      `unsafe link kept for: ${label}\n${result.markdown}`,
    );
  }
  assert.ok(!result.markdown.includes('javascript:'));
  assert.ok(!result.markdown.includes('data:text/html'));
  assert.ok(!result.markdown.includes('svg+xml'));
  assert.match(result.markdown, /\[mail\]\(mailto:someone@example\.com\)/);
  assert.match(result.markdown, /\[parens\]\(https:\/\/example\.com\/a_%28b%29\)/);
  assert.deepEqual(result.images, [{ src: PNG_DATA_URL, alt: 'pixel' }]);
  assert.ok(result.warnings.some((w) => w.includes('unsafe or relative link')));
  assert.ok(result.warnings.some((w) => w.includes('unsafe or relative image')));
});

test('duplicate attributes: first href wins, like browsers', () => {
  const safeFirst = htmlToMarkdown(
    '<a href="https://example.com" href="javascript:alert(1)">x</a>',
  );
  assert.match(safeFirst.markdown, /\[x\]\(https:\/\/example\.com\/?\)/);
  const evilFirst = htmlToMarkdown(
    '<a href="javascript:alert(1)" href="https://example.com">x</a>',
  );
  assert.equal(evilFirst.markdown, 'x');
});

test('conversion: headings, emphasis, code, quote, rule, breaks', () => {
  const { markdown } = htmlToMarkdown(`
    <h1>Title</h1><h3>Sub <em>head</em></h3>
    <p>Some <strong>bold</strong>, <em>italic</em>, <del>gone</del>,
       <code>x &lt; y</code> and a<br>line break.</p>
    <hr>
    <blockquote><p>Quoted <b>words</b>.</p><p>Second para.</p></blockquote>
    <pre><code class="language-ts">const a = 1;
if (a &lt; 2) { run(\`tick\`); }</code></pre>
    <p># not a heading, [not a link], *not emphasis*</p>`);
  assert.match(markdown, /^# Title$/m);
  assert.match(markdown, /^### Sub \*head\*$/m);
  assert.match(markdown, /\*\*bold\*\*, \*italic\*, ~~gone~~, `x < y` and a {2}\nline break\./);
  assert.match(markdown, /^---$/m);
  assert.match(markdown, /^> Quoted \*\*words\*\*\.$/m);
  assert.match(markdown, /^>$/m);
  assert.match(markdown, /^> Second para\.$/m);
  assert.match(markdown, /```ts\nconst a = 1;\nif \(a < 2\) \{ run\(`tick`\); \}\n```/);
  assert.match(markdown, /\\# not a heading, \\\[not a link\\\], \\\*not emphasis\\\*/);
});

test('conversion: nested lists, ordered start, task checkboxes', () => {
  const { markdown } = htmlToMarkdown(`
    <ul>
      <li>One</li>
      <li>Two
        <ul><li>Two A</li><li>Two B<ol><li>deep</li></ol></li></ul>
      </li>
      <li><input type="checkbox" checked> done</li>
      <li><input type="checkbox"> todo</li>
    </ul>
    <ol start="3"><li>third</li><li>fourth</li></ol>
    <dl><dt>Term</dt><dd>Definition</dd></dl>`);
  assert.match(markdown, /^- One$/m);
  assert.match(markdown, /^- Two$/m);
  assert.match(markdown, /^ {2}- Two A$/m);
  assert.match(markdown, /^ {4}1\. deep$/m);
  assert.match(markdown, /^- \[x\] done$/m);
  assert.match(markdown, /^- \[ \] todo$/m);
  assert.match(markdown, /^3\. third$/m);
  assert.match(markdown, /^4\. fourth$/m);
  assert.match(markdown, /^- \*\*Term\*\*$/m);
  assert.match(markdown, /^ {2}Definition$/m);
});

test('conversion: tables, figure/caption, entities, images de-duplicated', () => {
  const result = htmlToMarkdown(`
    <figure>
      <img src="https://example.com/a.png" alt="A [pic]" width="640" height="480">
      <figcaption>The <em>caption</em></figcaption>
    </figure>
    <img src="https://example.com/a.png" alt="again">
    <table>
      <caption>Scores</caption>
      <thead><tr><th>Name</th><th>Score</th></tr></thead>
      <tbody>
        <tr><td>Ann | Bob</td><td>10</td></tr>
        <tr><td>Short row</td></tr>
      </tbody>
    </table>
    <p>Fish &amp; Chips &copy; &#65;&#x42; &hellip; &unknown; a&nbsp;b</p>`);
  assert.match(result.markdown, /!\[A \\\[pic\\\]\]\(https:\/\/example\.com\/a\.png\)/);
  assert.match(result.markdown, /^\*The \*caption\*\*$/m);
  assert.match(result.markdown, /^\*Scores\*$/m);
  assert.match(result.markdown, /^\| Name \| Score \|$/m);
  assert.match(result.markdown, /^\| --- \| --- \|$/m);
  assert.match(result.markdown, /^\| Ann \\\| Bob \| 10 \|$/m);
  assert.match(result.markdown, /^\| Short row \| {2}\|$/m);
  assert.match(result.markdown, /Fish & Chips © AB … &unknown; a\u00a0b/);
  assert.deepEqual(result.images, [
    { src: 'https://example.com/a.png', alt: 'A [pic]', width: 640, height: 480 },
  ]);
});

test('relative URLs resolve only against a valid baseUrl', () => {
  const html = '<p><a href="/docs/page">docs</a></p><img src="img/cat.png" alt="cat">';
  const withoutBase = htmlToMarkdown(html);
  assert.equal(withoutBase.markdown, 'docs\n\ncat');
  assert.deepEqual(withoutBase.images, []);

  const withBase = htmlToMarkdown(html, { baseUrl: 'https://example.com/blog/post' });
  assert.match(withBase.markdown, /\[docs\]\(https:\/\/example\.com\/docs\/page\)/);
  assert.deepEqual(withBase.images, [
    { src: 'https://example.com/blog/img/cat.png', alt: 'cat' },
  ]);

  const badBase = htmlToMarkdown(html, { baseUrl: 'javascript:alert(1)' });
  assert.equal(badBase.markdown, 'docs\n\ncat');
  assert.ok(badBase.warnings.some((w) => w.includes('base URL')));
});

test('malformed HTML is tolerated and stays inert', () => {
  const { markdown, title } = htmlToMarkdown(`
    <H2>Upper</H2>
    <p title="a > b">first
    <p>second &lt; 3 and 5 &gt; 2
    <ul><li>one<li>two</ul>
    </div></span>
    <p data-x='single' data-y=unquoted>attrs</p>
    <a href=https://example.com>unquoted link</a>
    <p>trailing <b>bold`);
  assert.equal(title, 'Imported HTML');
  assert.match(markdown, /^## Upper$/m);
  assert.match(markdown, /^first$/m);
  assert.match(markdown, /^second \\< 3 and 5 > 2$/m);
  assert.match(markdown, /^- one$/m);
  assert.match(markdown, /^- two$/m);
  assert.match(markdown, /^attrs$/m);
  assert.match(markdown, /\[unquoted link\]\(https:\/\/example\.com\/?\)/);
  assert.match(markdown, /trailing \*\*bold\*\*/);
});

test('title fallbacks and empty input', () => {
  assert.equal(htmlToMarkdown('<h1>From Heading</h1><p>x</p>').title, 'From Heading');
  assert.equal(
    htmlToMarkdown('<p>x</p>', { fallbackTitle: 'My File' }).title,
    'My File',
  );
  const empty = htmlToMarkdown('');
  assert.deepEqual(empty, {
    title: 'Imported HTML',
    markdown: '',
    images: [],
    warnings: [],
  });
});

test('caps: input length, markdown length, image count', () => {
  const big = `<p>${'word '.repeat(500)}</p>`;
  const cappedInput = htmlToMarkdown(big, { maxInputLength: 100 });
  assert.ok(cappedInput.warnings.some((w) => w.includes('only the first part')));

  const cappedMarkdown = htmlToMarkdown(big, { maxMarkdownLength: 120 });
  assert.ok(cappedMarkdown.markdown.length <= 120);
  assert.match(cappedMarkdown.markdown, /truncated during import/);
  assert.ok(cappedMarkdown.warnings.some((w) => w.includes('truncated to 120')));

  const manyImages = Array.from(
    { length: 5 },
    (_, i) => `<img src="https://example.com/${i}.png" alt="i${i}">`,
  ).join('');
  const cappedImages = htmlToMarkdown(manyImages, { maxImages: 2 });
  assert.equal(cappedImages.images.length, 2);
  assert.ok(cappedImages.warnings.some((w) => w.includes('first 2 image')));
});

test('deeply nested markup does not crash or leak', () => {
  const html = `${'<div>'.repeat(600)}<p>deep text</p>${'</div>'.repeat(600)}`;
  const result = htmlToMarkdown(html);
  assert.match(result.markdown, /deep text/);
});

test('file-type helpers use name and MIME', () => {
  assert.ok(isPdfFile('Report.PDF'));
  assert.ok(isPdfFile({ name: 'download', type: 'application/pdf' }));
  assert.ok(!isPdfFile({ name: 'page.html', type: 'text/html' }));

  assert.ok(isHtmlFile('index.htm'));
  assert.ok(isHtmlFile({ name: 'page', type: 'text/html; charset=utf-8' }));
  assert.ok(isHtmlFile('doc.xhtml'));
  assert.ok(!isHtmlFile('notes.md'));

  assert.ok(isDommandFile('commands.dommand'));
  assert.ok(isDommandFile({ name: 'script', type: 'text/x-dommand' }));
  assert.ok(!isDommandFile('commands.txt'));

  assert.equal(classifyImportFile('a.pdf'), 'pdf');
  assert.equal(classifyImportFile({ name: 'a', type: 'text/html' }), 'html');
  assert.equal(classifyImportFile('a.dommand'), 'dommand');
  assert.equal(classifyImportFile('a.png'), null);
});

test('URL allowlist helpers', () => {
  assert.ok(isSafeLinkUrl('https://example.com'));
  assert.ok(isSafeLinkUrl('mailto:a@example.com'));
  assert.ok(!isSafeLinkUrl('javascript:alert(1)'));
  assert.ok(!isSafeLinkUrl('&#106;avascript:alert(1)'));
  assert.ok(!isSafeLinkUrl('/relative'));
  assert.ok(isSafeImageUrl('https://example.com/a.png'));
  assert.ok(isSafeImageUrl(PNG_DATA_URL));
  assert.ok(!isSafeImageUrl('data:image/svg+xml,<svg/>'));
  assert.ok(!isSafeImageUrl('data:text/html;base64,PHNjcmlwdD4='));
});

test('planPdfImport caps pages and sanitises input', () => {
  const plan = planPdfImport(120, { mode: 'page-per-page', maxPages: 10 });
  assert.equal(plan.mode, 'page-per-page');
  assert.equal(plan.pageCount, 120);
  assert.deepEqual(plan.pagesToImport, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(plan.importedPageCount, 10);
  assert.equal(plan.skippedPageCount, 110);
  assert.equal(plan.truncated, true);
  assert.ok(plan.warnings.some((w) => w.includes('first 10 of 120')));

  const defaults = planPdfImport(3);
  assert.equal(defaults.mode, 'grid');
  assert.deepEqual(defaults.pagesToImport, [1, 2, 3]);
  assert.equal(defaults.truncated, false);
  assert.deepEqual(defaults.warnings, []);

  const empty = planPdfImport(0, { mode: 'text-only' });
  assert.deepEqual(empty.pagesToImport, []);
  assert.ok(empty.warnings.some((w) => w.includes('no pages')));

  const invalid = planPdfImport(Number.NaN, {
    mode: 'sideways' as never,
    maxPages: 99999,
  });
  assert.equal(invalid.mode, 'grid');
  assert.equal(invalid.pageCount, 0);
  assert.ok(invalid.maxPages <= 500);
  assert.ok(invalid.warnings.some((w) => w.includes('Unknown PDF import mode')));

  const zeroCap = planPdfImport(5, { maxPages: 0 });
  assert.deepEqual(zeroCap.pagesToImport, []);
  assert.equal(zeroCap.skippedPageCount, 5);
});

test('pdfTextItemsToMarkdown: order, placeholders, items, escaping, cap', () => {
  const markdown = pdfTextItemsToMarkdown(
    [
      { pageNumber: 2, text: '' },
      { pageNumber: 1, text: 'Hello world.\n# not a heading\n<script>alert(1)</script>' },
      {
        pageNumber: 3,
        items: [
          { str: 'From', hasEOL: false },
          { str: 'items', hasEOL: true },
          { str: 'next line' },
        ],
      },
    ],
    { title: 'My PDF' },
  );
  assert.match(markdown, /^# My PDF\n\n## Page 1\n/);
  assert.match(markdown, /Hello world\.\n\\# not a heading\n\\<script>alert\(1\)\\<\/script>/);
  assert.match(markdown, /## Page 2\n\n_No extractable text on this page\._/);
  assert.match(markdown, /## Page 3\n\nFrom items\nnext line/);
  assert.ok(markdown.indexOf('## Page 1') < markdown.indexOf('## Page 2'));

  const capped = pdfTextItemsToMarkdown(
    [{ pageNumber: 1, text: 'word '.repeat(200) }],
    { maxMarkdownLength: 100 },
  );
  assert.ok(capped.length <= 100);
});

test('layoutPdfPages: grid is non-overlapping, modes behave', () => {
  const sizes = Array.from({ length: 7 }, () => ({ width: 612, height: 792 }));
  const grid = layoutPdfPages(sizes, 'grid');
  assert.equal(grid.length, 7);
  for (let a = 0; a < grid.length; a++) {
    for (let b = a + 1; b < grid.length; b++) {
      const [p, q] = [grid[a], grid[b]];
      const overlap =
        p.x < q.x + q.width && q.x < p.x + p.width &&
        p.y < q.y + q.height && q.y < p.y + p.height;
      assert.ok(!overlap, `pages ${a} and ${b} overlap`);
    }
    // Aspect ratio preserved (within rounding).
    assert.ok(Math.abs(grid[a].width / grid[a].height - 612 / 792) < 0.01);
    assert.ok(grid[a].width <= 420 && grid[a].height <= 560);
    assert.equal(grid[a].pageNumber, a + 1);
  }

  const mixed = layoutPdfPages(
    [{ width: 1200, height: 600 }, { width: 300, height: 900 }, { width: 0, height: -1 }],
    'grid',
    { columns: 2, originX: 10, originY: 20, gap: 10 },
  );
  assert.equal(mixed[0].x, 10);
  assert.equal(mixed[0].y, 20);
  assert.ok(mixed[2].y > mixed[0].y, 'third page wraps to the next row');
  assert.ok(mixed[2].width > 0 && mixed[2].height > 0, 'invalid size defaulted');

  const perPage = layoutPdfPages(sizes.slice(0, 3), 'page-per-page');
  assert.ok(perPage.every((entry) => entry.x === 48 && entry.y === 48));
  assert.ok(perPage.every((entry) => entry.width <= 900 && entry.height <= 1200));

  assert.deepEqual(layoutPdfPages(sizes, 'text-only'), []);
  assert.deepEqual(layoutPdfPages([], 'grid'), []);
});

test('buildImportedPages: note page plus image grid page, unsafe dropped', () => {
  const pages = buildImportedPages({
    title: 'Cats',
    markdown: 'All about cats.',
    sourceName: 'cats.html',
    parentPageId: 'parent-1',
    groupId: 'group-1',
    images: [
      { src: 'https://example.com/cat.png', alt: 'Cat', width: 800, height: 600 },
      { src: 'javascript:alert(1)', alt: 'evil' },
      { src: 'asset:asset-0123456789abcdef', alt: 'Stored' },
    ],
  });
  assert.equal(pages.length, 2);
  const [note, imagePage] = pages;
  assert.equal(note.kind, 'document');
  assert.equal(note.name, 'Cats');
  assert.equal(note.parentPageId, 'parent-1');
  assert.equal(note.groupId, 'group-1');
  assert.match(note.markdown ?? '', /^# Cats\n\nAll about cats\./);
  assert.match(note.markdown ?? '', /_Imported from cats\.html\._/);
  assert.deepEqual(note.objects, []);

  assert.equal(imagePage.name, 'Cats — Images');
  assert.equal(imagePage.kind, undefined);
  assert.equal(imagePage.objects.length, 2);
  assert.ok(imagePage.objects.every((o) => o.type === 'image'));
  assert.deepEqual(
    imagePage.objects.map((o) => o.properties.src),
    ['https://example.com/cat.png', 'asset:asset-0123456789abcdef'],
  );
  assert.equal(new Set(pages.map((p) => p.id)).size, 2);
  assert.equal(
    new Set(imagePage.objects.map((o) => o.id)).size,
    imagePage.objects.length,
  );

  // Existing identical H1 is not duplicated; image page can be opted out.
  const single = buildImportedPages({
    title: 'Cats',
    markdown: '# Cats\n\nBody.',
    images: [{ src: 'https://example.com/cat.png', alt: 'Cat' }],
    includeImagePage: false,
  });
  assert.equal(single.length, 1);
  assert.equal(single[0].markdown, '# Cats\n\nBody.');
});

test('buildPdfImportedPages: text-only, grid, and page-per-page', () => {
  const pageImages = [1, 2, 3].map((n) => ({
    src: PNG_DATA_URL,
    pageNumber: n,
    width: 612,
    height: 792,
  }));

  const textOnly = buildPdfImportedPages({
    title: 'Report',
    mode: 'text-only',
    markdown: '## Page 1\n\nHello.',
    pageImages,
  });
  assert.equal(textOnly.length, 1);
  assert.equal(textOnly[0].kind, 'document');
  assert.match(textOnly[0].markdown ?? '', /^# Report\n\n## Page 1/);

  const grid = buildPdfImportedPages({
    title: 'Report',
    mode: 'grid',
    markdown: '## Page 1\n\nHello.',
    pageImages,
  });
  assert.equal(grid.length, 2);
  assert.equal(grid[0].kind, 'document');
  assert.equal(grid[1].name, 'Report — Pages');
  assert.equal(grid[1].objects.length, 3);
  assert.deepEqual(
    grid[1].objects.map((o) => o.properties.alt),
    ['Page 1', 'Page 2', 'Page 3'],
  );

  const perPage = buildPdfImportedPages({
    title: 'Report',
    mode: 'page-per-page',
    pageImages,
  });
  assert.equal(perPage.length, 3);
  assert.deepEqual(
    perPage.map((p) => p.name),
    ['Report — Page 1', 'Report — Page 2', 'Report — Page 3'],
  );
  assert.ok(perPage.every((p) => p.objects.length === 1 && p.kind === undefined));

  // No usable images: falls back to a note page instead of empty canvases.
  const fallback = buildPdfImportedPages({
    title: 'Report',
    mode: 'grid',
    pageImages: [{ src: 'javascript:alert(1)' }],
  });
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].kind, 'document');
});

test('imported Markdown renders inertly through the studio renderer', () => {
  const { markdown } = htmlToMarkdown(`
    <h1>Hi</h1>
    <p>&lt;script&gt;alert(1)&lt;/script&gt;
       <a href="javascript:alert(2)">click</a>
       <a href="https://example.com">safe</a></p>
    <img src="https://example.com/x.png" alt="x" onerror="alert(3)">`);
  const html = renderMarkdown(markdown);
  assert.ok(!html.includes('<script'), html);
  assert.ok(!html.includes('onerror'), html);
  assert.ok(!html.includes('javascript:'), html);
  assert.match(html, /<a href="https:\/\/example\.com\/"/);
});

test('built pages survive project validation unchanged in shape', () => {
  const project = createProject('Import test');
  project.pages = buildImportedPages({
    title: 'Cats',
    markdown: 'All about cats.',
    images: [{ src: 'https://example.com/cat.png', alt: 'Cat' }],
  });
  project.activePageId = project.pages[0].id;
  const { project: validated, errors } = validateProjectDetailed(
    JSON.parse(JSON.stringify(project)),
  );
  assert.deepEqual(errors, []);
  assert.ok(validated);
  assert.equal(validated.pages.length, 2);
  assert.equal(validated.pages[0].kind, 'document');
  assert.match(validated.pages[0].markdown ?? '', /All about cats/);
  assert.equal(validated.pages[1].objects[0].type, 'image');
  assert.equal(
    validated.pages[1].objects[0].properties.src,
    'https://example.com/cat.png',
  );
});
