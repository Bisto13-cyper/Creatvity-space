/**
 * Node tests for math/equation objects (core/equation.ts): validation,
 * import repair, highlight parsing, diff highlight, bindings, plain-text
 * + SVG snapshot, state logic, click precedence, Dommand round-trip,
 * Code Studio, search, quiz auto-cards, sample Math page, scrolly.
 * Run:
 *   npx esbuild tests/equation.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/equation.test.mjs
 *   node --test /tmp/equation.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  QUADRATIC_STATES,
  clampEquationIndex,
  dangerousLatexCommands,
  diffHighlight,
  equationCanAdvance,
  equationConfigError,
  equationIndex,
  equationPlainText,
  equationSvgInner,
  normalizeEquation,
  parseHighlights,
  quadraticEquation,
  renderableLatex,
  sanitizeEquationLatex,
} from '../src/core/equation';
import { collectVariables } from '../src/core/liveData';
import { createObject, sampleProject, validateProjectDetailed } from '../src/core/project';
import { DOMMAND_EXAMPLES, parseDommand, projectToDommand } from '../src/core/dommand';
import { applyCodeMutation } from '../src/core/code';
import { buildSearchIndex, searchProject } from '../src/core/search';
import { pageToSvg } from '../src/core/exportPage';
import { buildScrollyHtml } from '../src/core/scrolly';
import { buildQuizDeck } from '../src/core/quiz';
import { resolvePresentationClick } from '../src/core/triggers';
import type { EquationConfig, Page, Project, StudioObject } from '../src/core/types';

const obj = (
  id: string,
  type: StudioObject['type'],
  properties: StudioObject['properties'],
): StudioObject => ({
  id, type, position: { x: 0, y: 0 }, size: { width: 520, height: 160 },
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

/* ---------------- validation + repair ---------------- */

test('strict validation: valid configs pass, dangerous/invalid rejected', () => {
  assert.equal(equationConfigError(quadraticEquation()), null);
  assert.equal(equationConfigError({ states: ['f(x) = {{a}}x^2'] }), null);
  assert.equal(equationConfigError({ states: ['x=1'], display: false, align: 'left', fontSize: 20, color: '#fff', stateIndex: 0 }), null);
  assert.match(equationConfigError({ states: [] }) ?? '', /1–12/);
  assert.match(equationConfigError({ states: Array(13).fill('x') }) ?? '', /1–12/);
  assert.match(equationConfigError({ states: ['x'.repeat(1001)] }) ?? '', /1000/);
  assert.match(equationConfigError({ states: ['x'], bogus: 1 }) ?? '', /unknown/i);
  assert.match(equationConfigError({ states: ['x'], align: 'middle' }) ?? '', /align/);
  assert.match(equationConfigError({ states: ['x'], display: 'yes' }) ?? '', /display/);
  assert.match(equationConfigError({ states: ['x'], fontSize: 200 }) ?? '', /fontSize/);
  assert.match(equationConfigError({ states: ['x'], stateIndex: 3 }) ?? '', /stateIndex/);
  for (const bad of [
    '\\href{https://evil.example}{x}',
    '\\includegraphics{cat.png}',
    '\\htmlClass{evil}{x}',
    '\\newcommand{\\x}{y}',
    '\\def\\x{y}',
    'x \\url{https://evil.example}',
  ]) {
    assert.match(equationConfigError({ states: [bad] }) ?? '', /not allowed|blocked|dangerous/i, bad);
    assert.ok(dangerousLatexCommands(bad).length > 0, bad);
  }
  assert.deepEqual(dangerousLatexCommands('\\frac{a}{b} + \\highlight{x}'), []);
});

test('normalizeEquation repairs and canonicalizes', () => {
  const warnings: string[] = [];
  const many = normalizeEquation(
    { states: Array(15).fill('x=1'), stateIndex: 99, display: true, align: 'center' },
    warnings,
  );
  assert.equal(many.states.length, 12);
  assert.equal(many.stateIndex, 11);
  assert.equal('display' in many, false, 'display:true omitted');
  assert.equal('align' in many, false, 'align:center omitted');
  assert.ok(warnings.length > 0);

  const long = normalizeEquation({ states: ['y'.repeat(1500)] });
  assert.equal(long.states[0].length, 1000);

  const stripped = normalizeEquation(
    { states: ['\\href{https://evil.example}{E = mc^2}'] },
    warnings,
  );
  assert.equal(stripped.states[0], 'E = mc^2');
  assert.ok(!stripped.states[0].includes('href'));

  const empty = normalizeEquation({ states: ['', 42, null] });
  assert.deepEqual(empty?.states, ['E = mc^2']);
  assert.equal(normalizeEquation('garbage'), null, 'non-object returns null; caller defaults');
  assert.equal(normalizeEquation({ states: ['x'], stateIndex: 0 })?.stateIndex, undefined);
  assert.equal(sanitizeEquationLatex('\\htmlStyle{color:red}{x+1}'), 'x+1');
});

test('import normalization repairs equation objects with warnings', () => {
  const raw = {
    format: 'visual-explanation-studio', version: 1, id: 'p', name: 'T',
    activePageId: 'pg',
    pages: [{
      id: 'pg', name: 'P', connections: [], groups: [],
      objects: [
        { id: 'e', type: 'equation', position: { x: 0, y: 0 }, size: { width: 520, height: 160 },
          properties: { text: 'Bad', equation: { states: ['\\href{https://x}{x=1}'] } },
          children: [], connections: [] },
        { id: 'f', type: 'equation', position: { x: 0, y: 200 }, size: { width: 520, height: 160 },
          properties: { equation: 'garbage' }, children: [], connections: [] },
      ],
    }],
  };
  const { project, warnings } = validateProjectDetailed(raw);
  assert.ok(project);
  const [e, f] = project!.pages[0].objects;
  assert.equal(e.properties.equation?.states[0], 'x=1');
  assert.deepEqual(f.properties.equation?.states, ['E = mc^2']);
  assert.ok(warnings.length > 0);
  const fresh = createObject('equation', { x: 0, y: 0 });
  assert.deepEqual(fresh.properties.equation?.states, ['E = mc^2']);
  assert.equal(fresh.size.width, 520);
});

/* ---------------- highlight + diff ---------------- */

test('parseHighlights splits plain/highlight with nested braces', () => {
  assert.deepEqual(parseHighlights('a + \\highlight{b^2 - 4ac} = c'), [
    { text: 'a + ', highlighted: false },
    { text: 'b^2 - 4ac', highlighted: true },
    { text: ' = c', highlighted: false },
  ]);
  const nested = parseHighlights('\\highlight{\\frac{a}{b}} + \\highlight{c}');
  assert.deepEqual(nested.filter((s) => s.highlighted).map((s) => s.text), ['\\frac{a}{b}', 'c']);
  assert.deepEqual(parseHighlights('x=1'), [{ text: 'x=1', highlighted: false }]);
});

test('diffHighlight accents changed terms conservatively', () => {
  const out = diffHighlight('x^2 + bx = -c', 'x^2 + bx = -c + d');
  assert.ok(out.includes('\\highlight{d}'), out);
  // Explicit highlights untouched, not double-wrapped.
  const explicit = diffHighlight('x = \\highlight{a}', 'x = \\highlight{a} + b');
  assert.equal(explicit.match(/\\highlight/g)?.length, 2, explicit);
  assert.ok(!explicit.includes('\\highlight{\\highlight'));
  // Script arguments are not wrapped.
  const script = diffHighlight('x^2 = 4', 'x^3 = 4');
  assert.ok(!script.includes('\\highlight{3}'), script);
  // Mostly-changed equation: no wrapping.
  assert.equal(diffHighlight('a = b', 'p = q'), 'p = q');
  // Structural commands are never wrapped (would break KaTeX).
  const structural = diffHighlight(
    'x^2 + bx = -c',
    '\\left(x + \\frac{b}{2a}\\right)^2 = \\highlight{\\frac{b^2 - 4ac}{4a^2}}',
  );
  assert.ok(!structural.includes('\\highlight{\\left}'), structural);
  assert.ok(!structural.includes('\\highlight{\\frac}'), structural);
  assert.ok(!structural.includes('\\highlight{\\right}'), structural);
  const sqrt = diffHighlight('x = a', 'x = \\frac{-b \\pm \\sqrt{b^2}}{2a}');
  assert.ok(!sqrt.includes('\\highlight{\\sqrt}'), sqrt);
  assert.ok(!sqrt.includes('\\highlight{\\frac}'), sqrt);
  // Identical: unchanged.
  assert.equal(diffHighlight('x=1', 'x=1'), 'x=1');
});

/* ---------------- bindings, plain text, snapshot ---------------- */

test('renderableLatex substitutes slider bindings, placeholders unknown', () => {
  const vars = { a: 2 };
  assert.equal(renderableLatex({ states: ['f(x) = {{a}}x^2 + {{a * 3}}x'] }, 0, vars), 'f(x) = 2x^2 + 6x');
  assert.ok(renderableLatex({ states: ['y = {{nope}}'] }, 0, vars).includes('\\text{?nope}'));
  const diffed = renderableLatex({ states: ['x = a', 'x = a + b'] }, 1, vars, 0);
  assert.ok(diffed.includes('\\highlight{b}'), diffed);
});

test('equationPlainText: fractions, sqrt, Greek, highlight, bindings', () => {
  assert.equal(
    equationPlainText('x = \\frac{-b \\pm \\sqrt{\\highlight{b^2 - 4ac}}}{2a}'),
    'x = (-b ± √(b^2 - 4ac))/(2a)',
  );
  assert.equal(equationPlainText('\\alpha + \\beta \\to \\infty'), 'α + β → ∞');
  assert.equal(equationPlainText('f(x) = {{a}}x^2', { a: 3 }), 'f(x) = 3x^2');
});

test('equationSvgInner: current-state snapshot, counter, escaped, self-contained', () => {
  const config: EquationConfig = {
    states: ['x^2 = 1', 'x = \\frac{<b>}{2}'], stateIndex: 1, fontSize: 28,
  };
  const svg = equationSvgInner(config, {}, 520, 160, { label: 'Label <x>' });
  assert.ok(svg.includes('( &lt;b&gt; )/(2)') || svg.includes('(&lt;b&gt;)/(2)'), svg);
  assert.ok(svg.includes('∑ 2/2'), svg);
  assert.ok(svg.includes('Label &lt;x&gt;'), svg);
  assert.ok(!/katex|http|url\(/i.test(svg), 'no external refs');
  const bound = equationSvgInner({ states: ['f(x) = {{a}}x^2'] }, { a: 4 }, 520, 160);
  assert.ok(bound.includes('f(x) = 4x^2'), bound);
});

/* ---------------- state logic + precedence ---------------- */

test('state logic: clamp, index, canAdvance', () => {
  const config = quadraticEquation();
  assert.equal(config.states.length, 4);
  assert.equal(equationIndex(config), 0);
  assert.equal(clampEquationIndex(config, 99), 3);
  assert.equal(clampEquationIndex(config, -2), 0);
  assert.equal(equationCanAdvance(config, 0), true);
  assert.equal(equationCanAdvance(config, 3), false);
  assert.equal(equationCanAdvance({ states: ['x'] }, 0), false);
  assert.deepEqual(QUADRATIC_STATES, config.states);
});

test('click precedence: code > portal > equation > trigger > advance', () => {
  const page: Page = { id: 'p', name: 'P', objects: [], connections: [], groups: [], steps: [] };
  const eq = obj('e', 'equation', { text: 'Eq', equation: quadraticEquation() });
  page.objects = [eq];
  assert.equal(resolvePresentationClick(eq, page, false, true), 'equation');
  assert.equal(resolvePresentationClick(eq, page, false, false), 'advance');
  const coded = obj('e', 'equation', {
    text: 'Eq', equation: quadraticEquation(),
    code: 'await studio.log(1)', codeTrigger: 'click',
  });
  assert.equal(resolvePresentationClick(coded, page, false, true), 'code');
  const portal = obj('c', 'container', { text: 'Door', linkedPageId: 'elsewhere' });
  assert.equal(resolvePresentationClick(portal, page, true, true), 'portal');
  const triggered = obj('e', 'equation', {
    text: 'Eq', equation: quadraticEquation(),
    animation: { preset: 'pop' },
    triggers: [{ id: 't1', event: 'click', action: { type: 'animate' } }],
  });
  page.objects = [triggered];
  assert.equal(resolvePresentationClick(triggered, page, false, true), 'equation');
  assert.equal(resolvePresentationClick(triggered, page, false, false), 'trigger');
});

/* ---------------- Dommand ---------------- */

test('Dommand: equation/state lines parse, serialize, round-trip', () => {
  const script = [
    'project "Math"',
    'page "Derivation"',
    'equation "Quadratic" id:quad size:32',
    'state "ax^2 + bx + c = 0"',
    'state "x = \\\\frac{-b \\\\pm \\\\sqrt{\\\\highlight{b^2 - 4ac}}}{2a}"',
    'equation "E = mc^2" id:emc',
    'equation "Bound" id:bound states:"f(x) = {{a}}x^2 ;; f\'(x) = 2{{a}}x" display:false align:left state-index:1',
    'slider "a" name:a value:2 min:1 max:5 step:1 id:a-slider',
    'step "Go" objects:quad,emc,bound',
  ].join('\n');
  const parsed = parseDommand(script);
  assert.deepEqual(parsed.errors, []);
  const objects = parsed.project!.pages[0].objects;
  const quad = objects.find((o) => o.id === 'quad')!;
  assert.equal(quad.properties.equation?.states.length, 2);
  assert.equal(quad.properties.equation?.states[1],
    'x = \\frac{-b \\pm \\sqrt{\\highlight{b^2 - 4ac}}}{2a}');
  assert.equal(quad.properties.equation?.fontSize, 32);
  assert.equal(objects.find((o) => o.id === 'emc')?.properties.equation?.states[0], 'E = mc^2');
  const bound = objects.find((o) => o.id === 'bound')!;
  assert.equal(bound.properties.equation?.states.length, 2);
  assert.equal(bound.properties.equation?.display, false);
  assert.equal(bound.properties.equation?.align, 'left');
  assert.equal(bound.properties.equation?.stateIndex, 1);

  const exported = projectToDommand(parsed.project!);
  assert.match(exported, /equation "Quadratic"/);
  assert.match(exported, /state "x = \\\\frac/);
  const reparsed = parseDommand(exported);
  assert.deepEqual(reparsed.errors, []);
  assert.equal(projectToDommand(reparsed.project!), exported, 'stable round-trip');
  const quadBack = reparsed.project!.pages[0].objects.find((o) => o.type === 'equation'
    && o.properties.text === 'Quadratic')!;
  assert.deepEqual(quadBack.properties.equation, quad.properties.equation);

  // Dangerous LaTeX is a line error, not a silent pass.
  const bad = parseDommand('page "P"\nequation "X"\nstate "\\\\href{https://evil}{x}"');
  assert.ok(bad.errors.length > 0);
  // Orphan state line errors.
  const orphan = parseDommand('page "P"\nstate "x=1"');
  assert.ok(orphan.errors.length > 0);
});

test('Dommand math-derivation example parses cleanly', () => {
  const example = DOMMAND_EXAMPLES.find((e) => e.id === 'math-derivation');
  assert.ok(example, 'example exists');
  const parsed = parseDommand(example!.script);
  assert.deepEqual(parsed.errors, []);
  const equations = parsed.project!.pages.flatMap((p) => p.objects)
    .filter((o) => o.type === 'equation');
  assert.equal(equations.length, 2);
  assert.equal(equations[0].properties.equation?.states.length, 4);
});

/* ---------------- Code Studio / search / quiz ---------------- */

test('Code Studio: snapshot/create/update equation, strict rejects', () => {
  const project = projectWith([]);
  const ctx = { currentPageId: 'page-1', makeId: (p: string) => `${p}-eq1` };
  const created = applyCodeMutation(project, {
    method: 'objects.create',
    args: [{ type: 'equation', text: 'Derivation', equation: quadraticEquation() }],
  }, ctx);
  const snapshot = created.result as { id: string; type: string; equation?: EquationConfig };
  assert.equal(snapshot.type, 'equation');
  assert.equal(snapshot.equation?.states.length, 4);

  const updated = applyCodeMutation(created.project, {
    method: 'objects.update',
    args: [snapshot.id, { equation: { states: ['x=1', 'x=2'], stateIndex: 1 } }],
  }, ctx);
  assert.equal((updated.result as { equation?: EquationConfig }).equation?.stateIndex, 1);

  assert.throws(() => applyCodeMutation(project, {
    method: 'objects.create',
    args: [{ type: 'equation', equation: { states: ['\\href{https://x}{y}'] } }],
  }, ctx));
  assert.throws(() => applyCodeMutation(project, {
    method: 'objects.create',
    args: [{ type: 'text', text: 'nope', equation: { states: ['x'] } }],
  }, ctx));
});

test('search finds LaTeX and plain text; quiz auto-cards from derivation', () => {
  const project = projectWith([
    obj('e', 'equation', { text: 'Quadratic formula derivation', equation: quadraticEquation() }),
  ]);
  assert.ok(buildSearchIndex(project).some((e) => e.icon === '∑'));
  assert.ok(searchProject(project, 'frac').length > 0, 'raw LaTeX searchable');
  assert.ok(searchProject(project, '√').length > 0, 'plain text searchable');
  assert.ok(searchProject(project, 'quadratic').length > 0);
  const deck = buildQuizDeck(project, 'project');
  const cards = deck.filter((c) => c.source === 'equation');
  assert.equal(cards.length, 3, 'one card per state transition');
  assert.match(cards[0].question, /1\/4/);
  assert.ok(cards[2].answer.includes('√'), cards[2].answer);
});

/* ---------------- sample + export/scrolly ---------------- */

test('sample Math page: quadratic derivation + slider-bound equation', () => {
  const sample = sampleProject();
  const math = sample.pages.find((p) => p.name === 'Math');
  assert.ok(math, 'Math page exists');
  assert.equal(math!.steps?.length, 2);
  const equations = math!.objects.filter((o) => o.type === 'equation');
  assert.equal(equations.length, 2);
  assert.equal(equations[0].properties.equation?.states.length, 4);
  const scope = collectVariables(sample);
  assert.equal(scope.values.a, 2);
  assert.equal(
    renderableLatex(equations[1].properties.equation!, 0, scope.values),
    'f(x) = 2x^2 + 6x + 1',
  );
  // Import round-trip is warning-free and Dommand round-trip keeps equations.
  const { warnings } = validateProjectDetailed(JSON.parse(JSON.stringify(sample)));
  assert.deepEqual(warnings, []);
  const back = parseDommand(projectToDommand(sample));
  assert.deepEqual(back.errors, []);
  assert.ok(back.project!.pages.some((p) => p.name === 'Math'
    && p.objects.filter((o) => o.type === 'equation').length === 2));
});

test('export/scrolly snapshot: plain-text equation, no KaTeX/external refs', () => {
  const sample = sampleProject();
  const math = sample.pages.find((p) => p.name === 'Math')!;
  const svg = pageToSvg(sample, math);
  assert.ok(svg.includes('ax^2 + bx + c = 0'), 'current state as text');
  assert.ok(svg.includes('f(x) = 2x^2 + 6x + 1'), 'bindings substituted');
  assert.ok(!/katex/i.test(svg));
  const html = buildScrollyHtml(sample);
  assert.ok(html.includes('ax^2 + bx + c = 0'));
  assert.ok(!/katex/i.test(html));
  assert.ok(!/src="https?:|href="https?:/i.test(html), 'self-contained');
});
