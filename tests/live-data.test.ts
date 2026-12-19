/**
 * Node tests for live data objects (core/liveData.ts): safe expression
 * evaluator, {{bindings}}, CSV parsing, chart geometry/SVG, Dommand
 * round-trip, Code Studio validation, search, export/scrolly snapshots,
 * import repair. Run:
 *   npx esbuild tests/live-data.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/live-data.test.mjs
 *   node --test /tmp/live-data.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chartConfigError,
  chartSvgInner,
  collectVariables,
  computeChartLayout,
  decodeChartData,
  encodeChartData,
  evaluateExpression,
  formatNumber,
  normalizeChart,
  normalizeSlider,
  parseChartCsv,
  parseExpression,
  sliderConfigError,
  snapSliderValue,
  substituteBindings,
} from '../src/core/liveData';
import { createObject, sampleProject, validateProjectDetailed } from '../src/core/project';
import { parseDommand, projectToDommand } from '../src/core/dommand';
import { applyCodeMutation } from '../src/core/code';
import { buildSearchIndex, searchProject } from '../src/core/search';
import { pageToSvg } from '../src/core/exportPage';
import { buildScrollyHtml } from '../src/core/scrolly';
import type { ChartConfig, Page, Project, SliderConfig, StudioObject } from '../src/core/types';

const slider = (name: string, value: number): SliderConfig => ({
  name, label: name, value, min: 0, max: 500, step: 10,
});
const obj = (
  id: string,
  type: StudioObject['type'],
  properties: StudioObject['properties'],
): StudioObject => ({
  id, type, position: { x: 0, y: 0 }, size: { width: 400, height: 300 },
  properties, children: [], connections: [],
});
const projectWith = (objects: StudioObject[]): Project => {
  const page: Page = {
    id: 'page-1', name: 'P', objects, connections: [], groups: [], steps: [],
  };
  return {
    format: 'visual-explanation-studio', version: 1, id: 'project-1',
    name: 'T', createdAt: '', updatedAt: '', activePageId: 'page-1', pages: [page],
  };
};

/* ---------------- expression evaluator ---------------- */

test('expressions: arithmetic, precedence, functions, variables', () => {
  const vars = { users: 120, rate: 0.4 };
  assert.equal(evaluateExpression('users', vars).value, 120);
  assert.equal(evaluateExpression('2 + 3 * 4', vars).value, 14);
  assert.equal(evaluateExpression('(2 + 3) * 4', vars).value, 20);
  assert.equal(evaluateExpression('-users / 4 + 10 % 3', vars).value, -29);
  assert.equal(evaluateExpression('round(users * rate)', vars).value, 48);
  assert.equal(evaluateExpression('round(3.14159, 2)', vars).value, 3.14);
  assert.equal(evaluateExpression('min(users, 100, 200)', vars).value, 100);
  assert.equal(evaluateExpression('max(1, abs(-5), floor(2.9), ceil(2.1))', vars).value, 5);
  assert.equal(evaluateExpression('1e3 + .5', vars).value, 1000.5);
  assert.deepEqual(parseExpression('users + rate * users').variables, ['users', 'rate']);
});

test('expressions: injection and garbage are parse errors, never eval', () => {
  const vars = { users: 120 };
  const bad = [
    'users.constructor', 'eval(1)', 'Function("return 1")()', '1; 2',
    'users = 5', 'users[0]', '"hello"', "'hello'", 'foo(1)', 'min',
    'users()', 'globalThis', 'users ? 1 : 2', '1 && 2', 'users ** 2',
    'x'.repeat(201), '('.repeat(40) + '1' + ')'.repeat(40), '', '  ',
    '1 +', '()', 'round()', 'floor(1, 2)', 'min()',
  ];
  for (const expr of bad) {
    // globalThis parses as a variable but fails evaluation (unknown).
    const result = evaluateExpression(expr, vars);
    assert.equal(result.ok, false, `should reject: ${expr}`);
    assert.ok(result.error, expr);
  }
  assert.match(evaluateExpression('nope + 1', vars).error!, /Unknown variable "nope"/);
  assert.match(evaluateExpression('1 / 0', vars).error!, /Division by zero/);
  assert.match(evaluateExpression('1 % 0', vars).error!, /Modulo by zero/);
});

test('bindings: substitution, placeholder + warning, escape', () => {
  const vars = { users: 120 };
  assert.equal(
    substituteBindings('With {{users}} users, {{round(users * 0.4)}} active', vars).text,
    'With 120 users, 48 active',
  );
  const missing = substituteBindings('Hi {{nope}}!', vars);
  assert.equal(missing.text, 'Hi {{?nope}}!');
  assert.equal(missing.warnings.length, 1);
  assert.match(missing.warnings[0], /Unknown variable/);
  assert.equal(substituteBindings('literal \\{{users}}', vars).text, 'literal {{users}}');
  assert.equal(substituteBindings('no bindings', vars).hasBindings, false);
  assert.equal(formatNumber(0.30000000004), '0.3');
  assert.equal(formatNumber(1234.5), '1234.5');
});

/* ---------------- variables ---------------- */

test('collectVariables: first slider wins, duplicates flagged', () => {
  const project = projectWith([
    obj('s1', 'slider', { slider: slider('users', 120) }),
    obj('s2', 'slider', { slider: slider('users', 999) }),
    obj('s3', 'slider', { slider: slider('rate', 2) }),
  ]);
  const scope = collectVariables(project);
  assert.equal(scope.values.users, 120);
  assert.deepEqual(scope.duplicateNames, ['users']);
  assert.equal(scope.sliders[1].duplicate, true);
  assert.equal(snapSliderValue(slider('users', 0), 123), 120);
  assert.equal(snapSliderValue(slider('users', 0), 9999), 500);
  assert.equal(snapSliderValue({ ...slider('x', 0), min: 0, max: 1, step: 0.1 }, 0.30000004), 0.3);
});

/* ---------------- normalization + strict validation ---------------- */

test('normalize repairs; strict validation rejects with fix-it errors', () => {
  const warnings: string[] = [];
  const repaired = normalizeSlider(
    { name: 'bad name!', label: '', value: 9999, min: 100, max: 50, step: 0 },
    warnings,
  )!;
  assert.equal(repaired.name, 'bad_name_');
  assert.ok(repaired.min < repaired.max && repaired.step > 0);
  assert.ok(repaired.value <= repaired.max);
  assert.ok(warnings.length >= 3);

  const chartWarnings: string[] = [];
  const chart = normalizeChart(
    {
      kind: 'spiral', title: 'T',
      rows: [
        { label: 'A', value: 'x', valueExpr: 'eval(1)', color: 'not a color!' },
        ...Array.from({ length: 60 }, (_, i) => ({ label: `R${i}`, value: i })),
      ],
    },
    chartWarnings,
  )!;
  assert.equal(chart.kind, 'bar');
  assert.equal(chart.rows.length, 50);
  assert.equal(chart.rows[0].value, 0);
  assert.equal(chart.rows[0].valueExpr, undefined);
  assert.ok(chartWarnings.length >= 3);

  assert.match(sliderConfigError({ ...slider('min', 1) })!, /reserved/);
  assert.match(sliderConfigError({ ...slider('ok', 1), min: 10, max: 10 })!, /less than/);
  assert.match(sliderConfigError({ ...slider('ok', 1), step: 0 })!, /step/);
  assert.match(sliderConfigError({ ...slider('ok', 1), bogus: 1 })!, /Unknown key/);
  assert.equal(sliderConfigError(slider('users', 120)), null);

  const goodChart: ChartConfig = {
    kind: 'bar', title: 'T', rows: [{ label: 'A', value: 1, valueExpr: 'users' }],
  };
  assert.equal(chartConfigError(goodChart), null);
  assert.match(chartConfigError({ ...goodChart, rows: [] })!, /1–50/);
  assert.match(
    chartConfigError({ ...goodChart, rows: [{ label: 'A', value: 1, valueExpr: 'x; y' }] })!,
    /valueExpr is invalid/,
  );
  assert.match(
    chartConfigError({
      ...goodChart,
      rows: Array.from({ length: 51 }, () => ({ label: 'A', value: 1 })),
    })!,
    /1–50/,
  );
});

/* ---------------- CSV ---------------- */

test('CSV/TSV parsing: header, quotes, currency, expressions, colors, caps', () => {
  const csv = parseChartCsv('label,value\nJan,10\n"Feb, early","$1,200"\nMar,=users * 0.5,#0ea47a\nApr,30%');
  assert.deepEqual(csv.errors, []);
  assert.deepEqual(
    csv.rows.map((r) => [r.label, r.value, r.valueExpr, r.color]),
    [
      ['Jan', 10, undefined, undefined],
      ['Feb, early', 1200, undefined, undefined],
      ['Mar', 0, 'users * 0.5', '#0ea47a'],
      ['Apr', 30, undefined, undefined],
    ],
  );
  const tsv = parseChartCsv('Jan\t10\nFeb\tusers * 2');
  assert.equal(tsv.rows[1].valueExpr, 'users * 2');
  const semi = parseChartCsv('Jan;10\nFeb;20');
  assert.equal(semi.rows.length, 2);
  const single = parseChartCsv('5\n15\n25');
  assert.deepEqual(single.rows.map((r) => r.label), ['1', '2', '3']);
  const bad = parseChartCsv('Jan,hello world!\nFeb,20');
  assert.equal(bad.rows.length, 1);
  assert.equal(bad.errors.length, 1);
  const many = parseChartCsv(
    Array.from({ length: 60 }, (_, i) => `R${i},${i}`).join('\n'),
  );
  assert.equal(many.rows.length, 50);
  assert.ok(many.errors.some((e) => e.includes('50')));
  assert.equal(parseChartCsv('').rows.length, 0);
});

/* ---------------- geometry + SVG ---------------- */

test('chart geometry: bar scale, negatives, line points, pie shares', () => {
  const bar: ChartConfig = {
    kind: 'bar', title: 'T',
    rows: [
      { label: 'A', value: 10 },
      { label: 'B', value: 20, valueExpr: 'users / 6' },
      { label: 'C', value: -10 },
    ],
  };
  const layout = computeChartLayout(bar, { users: 120 }, 460, 320);
  assert.equal(layout.rows[1].value, 20);
  assert.ok(layout.bars[1].height > layout.bars[0].height);
  assert.ok(layout.bars[2].y >= layout.zeroY - 0.01, 'negative bar hangs below zero');
  assert.equal(layout.ticks.length, 5);

  const line = computeChartLayout({ ...bar, kind: 'line' }, { users: 120 }, 460, 320);
  assert.equal(line.points.length, 3);
  assert.match(line.linePath, /^M .* L .* L /);

  const pie = computeChartLayout(
    {
      kind: 'pie', title: 'P',
      rows: [{ label: 'A', value: 75 }, { label: 'B', value: 25 }, { label: 'C', value: -5 }],
    },
    {}, 460, 320,
  );
  assert.ok(Math.abs(pie.slices[0].percent - 75) < 0.01);
  assert.ok(Math.abs(pie.slices.reduce((s, x) => s + x.percent, 0) - 100) < 0.01);
  assert.equal(pie.slices[2].path, '');
  const empty = computeChartLayout(
    { kind: 'pie', title: 'P', rows: [{ label: 'A', value: 0 }] }, {}, 400, 300,
  );
  assert.equal(empty.pieEmpty, true);

  const svg = chartSvgInner(
    { kind: 'bar', title: '<script>alert(1)</script>', rows: [{ label: '<b>A</b>', value: 1 }] },
    {}, 400, 300,
  );
  assert.ok(!svg.includes('<script>'), 'labels are escaped');
  assert.ok(svg.includes('&lt;script&gt;'));
});

/* ---------------- Dommand ---------------- */

test('Dommand: chart/slider lines parse, serialize, round-trip', () => {
  const script = [
    'project "Live"',
    'page "Audience"',
    'slider "Users" name:users value:120 min:0 max:500 step:10 unit:" users" id:u',
    'text "With {{users}} users" id:t',
    'chart "Audience" kind:bar data:"Visitors:users~120|Active:round(users * 0.4)@#0ea47a|Paying:12" x-label:"Segment" values:false id:c',
    'step "Go" objects:u,t,c',
  ].join('\n');
  const parsed = parseDommand(script);
  assert.deepEqual(parsed.errors, []);
  const objects = parsed.project!.pages[0].objects;
  const chartObj = objects.find((o) => o.type === 'chart')!;
  assert.equal(chartObj.properties.chart?.rows[0].valueExpr, 'users');
  assert.equal(chartObj.properties.chart?.rows[0].value, 120);
  assert.equal(chartObj.properties.chart?.rows[1].color, '#0ea47a');
  assert.equal(chartObj.properties.chart?.showValues, false);
  assert.equal(objects.find((o) => o.type === 'slider')?.properties.slider?.unit, ' users');

  const exported = projectToDommand(parsed.project!);
  assert.match(exported, /slider "Users" .*name:users value:120/);
  assert.match(exported, /chart "Audience" .*kind:bar data:"Visitors:users~120/);
  const reparsed = parseDommand(exported);
  assert.deepEqual(reparsed.errors, []);
  assert.equal(projectToDommand(reparsed.project!), exported, 'stable round-trip');

  // Label with | rides in data-json.
  const tricky = projectWith([
    obj('c1', 'chart', {
      text: 'T',
      chart: { kind: 'pie', title: 'T', rows: [{ label: 'A|B: C', value: 3 }] },
    }),
  ]);
  const trickyOut = projectToDommand(tricky);
  assert.match(trickyOut, /data-json:/);
  const trickyBack = parseDommand(trickyOut);
  assert.deepEqual(trickyBack.errors, []);
  assert.equal(
    trickyBack.project!.pages[0].objects[0].properties.chart?.rows[0].label,
    'A|B: C',
  );

  // Errors are line-numbered, project still builds with defaults.
  const bad = parseDommand('page "P"\nslider "X" value:1\nchart "C" kind:spiral data:"A"\n');
  assert.ok(bad.errors.length >= 2);
  assert.ok(bad.project);
});

test('chart data encode/decode round-trips expressions and colors', () => {
  const rows = [
    { label: 'Visitors', value: 120, valueExpr: 'users' },
    { label: 'Active', value: 0, valueExpr: 'round(users * 0.4)', color: '#0ea47a' },
    { label: 'Paying', value: 12 },
  ];
  const encoded = encodeChartData(rows)!;
  assert.deepEqual(decodeChartData(encoded).rows, rows);
  assert.equal(encodeChartData([{ label: 'A|B', value: 1 }]), null);
  assert.ok(decodeChartData('NoColon').error);
  assert.ok(decodeChartData('A:eval(1)').error);
});

/* ---------------- Code Studio ---------------- */

test('Code Studio: create/update chart+slider, snapshot, strict errors', () => {
  const project = projectWith([]);
  const ctx = { currentPageId: 'page-1', makeId: (p: string) => `${p}-test` };
  const created = applyCodeMutation(project, {
    method: 'objects.create',
    args: [{
      type: 'slider',
      slider: { name: 'users', label: 'Users', value: 120, min: 0, max: 500, step: 10 },
    }],
  }, ctx);
  const snapshot = created.result as { type: string; slider?: SliderConfig; text: string };
  assert.equal(snapshot.slider?.name, 'users');
  assert.equal(snapshot.text, 'Users');

  const charted = applyCodeMutation(created.project, {
    method: 'objects.create',
    args: [{
      type: 'chart',
      chart: {
        kind: 'bar', title: 'Audience',
        rows: [{ label: 'Active', value: 48, valueExpr: 'round(users * 0.4)' }],
      },
    }],
  }, { ...ctx, makeId: (p: string) => `${p}-test2` });
  assert.equal(
    (charted.result as { chart?: ChartConfig }).chart?.rows[0].valueExpr,
    'round(users * 0.4)',
  );

  assert.throws(
    () => applyCodeMutation(project, {
      method: 'objects.create',
      args: [{ type: 'text', chart: { kind: 'bar', title: 'T', rows: [{ label: 'A', value: 1 }] } }],
    }, ctx),
    /only allowed on objects of type "chart"/,
  );
  assert.throws(
    () => applyCodeMutation(project, {
      method: 'objects.create',
      args: [{
        type: 'chart',
        chart: { kind: 'bar', title: 'T', rows: [{ label: 'A', value: 1, valueExpr: 'x; drop()' }] },
      }],
    }, ctx),
    /valueExpr is invalid/,
  );
});

/* ---------------- search / export / scrolly / sample / import ---------------- */

test('search finds chart labels and slider names', () => {
  const project = projectWith([
    obj('s1', 'slider', { text: 'Users', slider: slider('users', 120) }),
    obj('c1', 'chart', {
      text: 'Audience',
      chart: { kind: 'bar', title: 'Audience', rows: [{ label: 'Zebra segment', value: 1 }] },
    }),
  ]);
  assert.ok(searchProject(project, 'zebra').some((r) => r.objectId === 'c1'));
  assert.ok(searchProject(project, 'users').some((r) => r.objectId === 's1'));
  assert.ok(buildSearchIndex(project).some((e) => e.icon === '📊'));
});

test('SVG export + scrolly snapshot bound values at current slider state', () => {
  const project = projectWith([
    obj('s1', 'slider', { text: 'Users', slider: { ...slider('users', 120), label: 'Users' } }),
    obj('t1', 'text', { text: 'Active: {{round(users * 0.4)}}' }),
    obj('c1', 'chart', {
      text: 'Audience',
      chart: {
        kind: 'bar', title: 'Audience',
        rows: [{ label: 'Active', value: 0, valueExpr: 'round(users * 0.4)' }],
      },
    }),
  ]);
  const svg = pageToSvg(project, project.pages[0]);
  assert.ok(svg.includes('Active: 48'), 'bound text resolved');
  assert.ok(!svg.includes('{{round'), 'no raw binding leaks');
  assert.ok(svg.includes('{{users}}'), 'slider snapshot labels its variable');
  const html = buildScrollyHtml(project);
  assert.ok(html.includes('Active: 48'));
});

test('sample project has a Live data page that resolves', () => {
  const sample = sampleProject();
  const live = sample.pages.find((p) => p.name === 'Live data');
  assert.ok(live, 'Live data page exists');
  assert.equal(live!.steps?.length, 2);
  const scope = collectVariables(sample);
  assert.equal(scope.values.users, 120);
  const chartObj = live!.objects.find((o) => o.type === 'chart')!;
  const layout = computeChartLayout(chartObj.properties.chart!, scope.values, 520, 360);
  assert.deepEqual(layout.rows.map((r) => r.value), [120, 48, 12]);
  // Dommand round-trip keeps the live objects.
  const back = parseDommand(projectToDommand(sample));
  assert.deepEqual(back.errors, []);
  assert.ok(back.project!.pages.some((p) => p.objects.some((o) => o.type === 'slider')));
  assert.ok(back.project!.pages.some((p) => p.objects.some((o) => o.type === 'chart')));
});

test('import normalization repairs chart/slider and warns on duplicates', () => {
  const raw = {
    format: 'visual-explanation-studio', version: 1, id: 'p', name: 'T',
    activePageId: 'pg',
    pages: [{
      id: 'pg', name: 'P', connections: [], groups: [],
      objects: [
        { id: 'a', type: 'slider', position: { x: 0, y: 0 }, size: { width: 300, height: 100 },
          properties: { slider: slider('users', 10) }, children: [], connections: [] },
        { id: 'b', type: 'slider', position: { x: 0, y: 0 }, size: { width: 300, height: 100 },
          properties: { slider: slider('users', 20) }, children: [], connections: [] },
        { id: 'c', type: 'chart', position: { x: 0, y: 0 }, size: { width: 300, height: 100 },
          properties: { chart: 'garbage' }, children: [], connections: [] },
      ],
    }],
  };
  const { project, warnings } = validateProjectDetailed(raw);
  assert.ok(project);
  assert.ok(warnings.some((w) => w.includes('reuses variable name')));
  assert.ok(warnings.some((w) => w.includes('reset to a default chart')));
  assert.equal(collectVariables(project!).values.users, 10);
  const fresh = createObject('chart', { x: 0, y: 0 });
  assert.equal(fresh.properties.chart?.kind, 'bar');
  assert.equal(createObject('slider', { x: 0, y: 0 }).properties.slider?.name, 'value');
});
