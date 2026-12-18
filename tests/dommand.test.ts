/**
 * Node tests for DOMMAND (core/dommand.ts) — the line-based project DSL.
 * Run: npx esbuild tests/dommand.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/dommand.test.mjs
 *      node --test /tmp/dommand.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOMMAND_COMMANDS,
  DOMMAND_EXAMPLES,
  DOMMAND_GRAMMAR_REFERENCE,
  parseDommand,
  projectToDommand,
} from '../src/core/dommand';
import { sampleProject, validateProjectDetailed } from '../src/core/project';
import { STRUCTURE_KINDS, STRUCTURE_META } from '../src/core/structures';
import type { Project, StudioObject } from '../src/core/types';

const parseOk = (script: string): Project => {
  const { project, errors, warnings } = parseDommand(script);
  assert.deepEqual(errors, [], `errors: ${JSON.stringify(errors)}`);
  assert.deepEqual(warnings, [], `warnings: ${JSON.stringify(warnings)}`);
  assert.ok(project);
  return project;
};

const overlaps = (a: StudioObject, b: StudioObject): boolean =>
  a.position.x < b.position.x + b.size.width
  && a.position.x + a.size.width > b.position.x
  && a.position.y < b.position.y + b.size.height
  && a.position.y + a.size.height > b.position.y;

const assertNoOverlaps = (objects: StudioObject[]) => {
  for (let i = 0; i < objects.length; i += 1) {
    for (let j = i + 1; j < objects.length; j += 1) {
      assert.ok(
        !overlaps(objects[i], objects[j]),
        `${objects[i].id} overlaps ${objects[j].id}: `
        + `${JSON.stringify(objects[i].position)} vs ${JSON.stringify(objects[j].position)}`,
      );
    }
  }
};

test('grammar reference documents every command and structure kind', () => {
  assert.ok(DOMMAND_GRAMMAR_REFERENCE.includes('DOMMAND'));
  for (const command of DOMMAND_COMMANDS) {
    assert.ok(DOMMAND_GRAMMAR_REFERENCE.includes(command), `grammar missing ${command}`);
  }
  for (const kind of STRUCTURE_KINDS) {
    assert.ok(DOMMAND_GRAMMAR_REFERENCE.includes(kind), `grammar missing kind ${kind}`);
  }
  for (const needle of ['props-json', 'right-of', 'reveal:stagger:250:fade', 'gradient:#', 'kind:note']) {
    assert.ok(DOMMAND_GRAMMAR_REFERENCE.includes(needle), `grammar missing ${needle}`);
  }
});

test('parser basics: project, page, objects, connect, comments, escapes', () => {
  const project = parseOk(`
# a comment
project "Demo \\"quoted\\""
page "Intro" bg:#0f172a pattern:dots
text "Hello\\nWorld" id:title size:32
rect "Web Server" fill:#0ea47a
circle "Hub" id:hub
connect hub -> web-server "talks to"
`);
  assert.equal(project.name, 'Demo "quoted"');
  assert.equal(project.pages.length, 1);
  const page = project.pages[0];
  assert.equal(page.background?.color, '#0f172a');
  assert.equal(page.background?.pattern, 'dots');
  assert.equal(page.objects.length, 3);
  const title = page.objects.find((o) => o.id === 'title')!;
  assert.equal(title.properties.text, 'Hello\nWorld');
  assert.equal(title.properties.fontSize, 32);
  const server = page.objects.find((o) => o.properties.text === 'Web Server')!;
  assert.equal(server.id, 'web-server'); // slug id from label
  assert.equal(server.type, 'shape');
  assert.equal(server.properties.shape, 'rect');
  assert.equal(page.connections.length, 1);
  assert.equal(page.connections[0].label, 'talks to');
  assert.equal(page.connections[0].fromId, 'hub');
  assert.equal(page.connections[0].toId, 'web-server');
  assert.deepEqual(server.connections, [page.connections[0].id]);
});

test('auto-layout: flow/grid/radial place omitted x/y without overlap, deterministically', () => {
  for (const layout of ['flow', 'grid', 'radial']) {
    const script = [
      `page "P" layout:${layout}`,
      ...Array.from({ length: 9 }, (_, i) => `rect "Box ${i}" id:box${i}`),
      'structure cycle "Loop" id:loop items:"A|B|C"',
      'note "A note" id:note',
    ].join('\n');
    const first = parseOk(script);
    const second = parseOk(script);
    assertNoOverlaps(first.pages[0].objects);
    assert.deepEqual(
      first.pages[0].objects.map((o) => o.position),
      second.pages[0].objects.map((o) => o.position),
      `${layout} layout is deterministic`,
    );
  }
});

test('auto-layout avoids explicitly placed objects', () => {
  const project = parseOk(`
page "P"
rect "Fixed" id:fixed x:60 y:60 w:200 h:120
rect "Auto A" id:a
rect "Auto B" id:b
rect "Auto C" id:c
`);
  assertNoOverlaps(project.pages[0].objects);
  const fixed = project.pages[0].objects.find((o) => o.id === 'fixed')!;
  assert.deepEqual(fixed.position, { x: 60, y: 60 });
});

test('relative placement: right-of/below/left-of/above with gap, chains', () => {
  const project = parseOk(`
page "P"
rect "A" id:a x:100 y:100 w:200 h:100
rect "B" id:b right-of:a gap:50
rect "C" id:c below:b
rect "D" id:d left-of:a gap:20
rect "E" id:e above:a
`);
  const byId = new Map(project.pages[0].objects.map((o) => [o.id, o]));
  assert.deepEqual(byId.get('b')!.position, { x: 350, y: 100 });
  assert.equal(byId.get('c')!.position.x, 350);
  assert.equal(byId.get('c')!.position.y, 100 + byId.get('b')!.size.height + 40);
  assert.equal(byId.get('d')!.position.x, 100 - byId.get('d')!.size.width - 20);
  assert.equal(byId.get('e')!.position.y, 100 - byId.get('e')!.size.height - 40);
});

test('errors carry line numbers and did-you-mean suggestions; parser never throws', () => {
  const { project, errors } = parseDommand(`
project "Broken"
page "P"
rectt "Typo" id:a
rect "B" id:b colour:#fff
connect b -> missing "nowhere"
animate b preset:ppop
structure cycly "Loop" items:"A|B|C"
`);
  assert.ok(project, 'best-effort project still returned');
  const byLine = new Map(errors.map((e) => [e.line, e]));
  assert.match(byLine.get(4)!.message, /Unknown command "rectt"/);
  assert.equal(byLine.get(4)!.suggestion, 'Did you mean "rect"?');
  assert.match(byLine.get(5)!.message, /Unknown prop "colour:"/);
  assert.equal(byLine.get(5)!.suggestion, 'Did you mean "color:"?');
  assert.match(byLine.get(6)!.message, /No object "missing"/);
  assert.match(byLine.get(7)!.message, /Unknown animation preset "ppop"/);
  assert.equal(byLine.get(7)!.suggestion, 'Did you mean "pop"?');
  assert.match(byLine.get(8)!.message, /Unknown structure kind "cycly"/);
  assert.equal(byLine.get(8)!.suggestion, 'Did you mean "cycle"?');

  for (const garbage of ['', '   ', '"""', 'rect "unterminated', '\x00\x01\x02', 'connect', 'page', 'structure', 'code', 'item "orphan"']) {
    const result = parseDommand(garbage);
    assert.ok(Array.isArray(result.errors), JSON.stringify(garbage));
  }
  assert.equal(parseDommand('').project, undefined);
});

test('structures: all 13 kinds parse with inline items and children syntax', () => {
  const lines = ['page "Structures" layout:grid'];
  for (const kind of STRUCTURE_KINDS) {
    const meta = STRUCTURE_META[kind];
    const count = Math.max(meta.minItems, Math.min(3, meta.maxItems));
    const items = Array.from({ length: count }, (_, i) =>
      i === 0 ? `Item ${i}: child a, child b` : `Item ${i}`).join(' | ');
    lines.push(`structure ${kind} "${meta.label}" id:s-${kind} items:"${items}"`);
  }
  const project = parseOk(lines.join('\n'));
  const structures = project.pages[0].objects.filter((o) => o.type === 'structure');
  assert.equal(structures.length, 13);
  for (const obj of structures) {
    const config = obj.properties.structure!;
    assert.equal(config.title, STRUCTURE_META[config.kind].label);
    assert.ok(config.items.length >= STRUCTURE_META[config.kind].minItems, config.kind);
    assert.deepEqual(config.items[0].children, ['child a', 'child b'], config.kind);
    assert.ok(config.items.every((item) => item.id && item.color), config.kind);
  }
});

test('structure options and reveal syntax', () => {
  const project = parseOk(`
page "P"
structure flow "How" id:f direction:vertical variant:chevron accent:#ffb020 show-title:false reveal:stagger:250:fade items:"A|B"
structure cycle "Loop" id:c center:"Iterate" reveal:click-steps:pop reveal-order:reverse items:"A|B|C"
structure nested "Layers" id:n reveal:all items:"Outer|Inner"
`);
  const [flow, cycle, nested] = project.pages[0].objects.map((o) => o.properties.structure!);
  assert.deepEqual(flow.options, {
    direction: 'vertical', variant: 'chevron', accent: '#ffb020', showTitle: false,
  });
  assert.deepEqual(flow.reveal, { mode: 'stagger', staggerMs: 250, effect: 'fade' });
  assert.equal(cycle.options?.centerLabel, 'Iterate');
  assert.deepEqual(cycle.reveal, { mode: 'click-steps', effect: 'pop', order: 'reverse' });
  assert.deepEqual(nested.reveal, { mode: 'all' });
});

test('toggles: item lines carry content, content-type, steps, page links', () => {
  const project = parseOk(`
project "T"
page "Main"
structure toggles "Explore" id:t reveal:click-steps:pop
toggle-item "Why" id:why color:#f59e0b content-type:explanation content:"Because reasons."
toggle-item "Notes" content-type:markdown content:"""
## Heading

- point
"""
toggle-item "How" content-type:workflow steps:"Ask|Check|Done"
toggle-item "Next" content-type:page page:"Other" content:"Go"
page "Other" kind:note
markdown "# Other"
`);
  const config = project.pages[0].objects[0].properties.structure!;
  assert.equal(config.items.length, 4);
  assert.equal(config.items[0].id, 'why');
  assert.equal(config.items[0].content, 'Because reasons.');
  assert.equal(config.items[1].contentType, 'markdown');
  assert.match(config.items[1].content!, /## Heading/);
  assert.deepEqual(config.items[2].steps, ['Ask', 'Check', 'Done']);
  assert.equal(config.items[3].contentType, 'page');
  assert.equal(config.items[3].pageId, project.pages[1].id);
  assert.equal(project.pages[1].kind, 'document');
  assert.equal(project.pages[1].markdown, '# Other');
});

test('examples all parse cleanly and survive a serialize/parse round-trip', () => {
  assert.ok(DOMMAND_EXAMPLES.length >= 2);
  assert.ok(DOMMAND_EXAMPLES.some((e) => e.id === 'german-lesson'));
  for (const example of DOMMAND_EXAMPLES) {
    const first = parseOk(example.script);
    const second = parseOk(projectToDommand(first));
    assert.deepEqual(second, first, `${example.id} round-trip is stable`);
    const { project: validated, errors } = validateProjectDetailed(first);
    assert.deepEqual(errors, [], `${example.id} validates`);
    assert.ok(validated);
  }
});

test('round-trip: sampleProject preserves counts, labels, connections, structures, steps', () => {
  const sample = sampleProject();
  const script = projectToDommand(sample);
  const { project: back, errors, warnings } = parseDommand(script);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.ok(back);
  assert.equal(back.name, sample.name);
  assert.equal(back.id, sample.id);
  assert.equal(back.activePageId, sample.activePageId);
  assert.equal(back.code, sample.code);
  assert.equal(back.pages.length, sample.pages.length);
  assert.deepEqual(back.pageGroups, sample.pageGroups);
  sample.pages.forEach((page, i) => {
    const other = back.pages[i];
    assert.equal(other.id, page.id);
    assert.equal(other.name, page.name);
    assert.equal(other.parentPageId ?? null, page.parentPageId ?? null);
    assert.equal(other.groupId ?? null, page.groupId ?? null);
    assert.deepEqual(other.background, page.background);
    assert.equal(other.objects.length, page.objects.length, page.name);
    assert.deepEqual(
      other.objects.map((o) => o.properties.text),
      page.objects.map((o) => o.properties.text),
      `${page.name} labels`,
    );
    assert.deepEqual(
      other.objects.map((o) => [o.id, o.type, o.position, o.size]),
      page.objects.map((o) => [o.id, o.type, o.position, o.size]),
      `${page.name} ids/types/geometry`,
    );
    assert.deepEqual(other.connections, page.connections, `${page.name} connections`);
    assert.deepEqual(
      other.steps?.map((s) => [s.title, s.objectIds, s.note]),
      page.steps?.map((s) => [s.title, s.objectIds, s.note]),
      `${page.name} steps`,
    );
    assert.deepEqual(
      other.objects.map((o) => o.properties.structure),
      page.objects.map((o) => o.properties.structure),
      `${page.name} structures`,
    );
    assert.deepEqual(
      other.objects.map((o) => o.properties.animation),
      page.objects.map((o) => o.properties.animation),
      `${page.name} animations`,
    );
    assert.deepEqual(
      other.objects.map((o) => o.properties.keyframes),
      page.objects.map((o) => o.properties.keyframes),
      `${page.name} keyframes`,
    );
    assert.deepEqual(
      other.objects.map((o) => o.properties.triggers),
      page.objects.map((o) => o.properties.triggers),
      `${page.name} triggers`,
    );
    assert.deepEqual(
      other.objects.map((o) => [o.properties.code, o.properties.codeTrigger, o.properties.linkedPageId]),
      page.objects.map((o) => [o.properties.code, o.properties.codeTrigger, o.properties.linkedPageId]),
      `${page.name} code/portals`,
    );
  });
  // Serializing the re-parsed project is a fixed point.
  assert.equal(projectToDommand(back), script);
});

test('serializer coverage: code, triggers, keyframes, drawing, plugin, note page, portal, groups', () => {
  const script = `
project "Coverage" active:"Main"
page-group "Folder" id:folder color:#123456 collapsed:true
page "Main" id:main group:"Folder" gradient:#111111-#222222@90 pattern:grid
drawing "Sketch" id:draw x:10 y:20 w:120 h:80 points:"0,0;60,40;120,0" stroke:#ff0000 stroke-width:5 rotation:15
plugin "Card" id:plug x:200 y:20 plugin-id:weather plugin-type:forecast plugin-title:"Weather" plugin-icon:"🌦️" fill:#222244
container "Door" id:door x:200 y:220 w:180 h:80 visible:false locked:true
rect "A" id:a x:10 y:220
rect "B" id:b x:10 y:380
image "Pic" id:pic x:440 y:20 src:https://example.com/p.png alt:"A picture"
portal door -> "Notes"
group "Pair" id:pair members:a,b visible:false locked:true
step "Beat" id:beat objects:a,b note:"speaker" camera:10,20,1.5
animate a preset:slide-in delay:100 duration:900 easing:ease-in-out repeat:3 direction:right
keyframes b duration:1200 delay:50 repeat:infinite opacity:"0@0,1@0.5:ease-out,0.5@1" scale:"1@0,1.2@1" rotation:"-5@0,5@1"
trigger a event:after-delay delay:800 target:b kf-duration:600 kf-opacity:"1@0,0@1"
code a trigger:present-step """
return 'object code';
"""
page "Notes" id:notes kind:note parent:"Main" group-id:folder
markdown """
# Notes page

Body with **Markdown**.
"""
code project """
return 'project code';
"""
`;
  const first = parseOk(script);
  const serialized = projectToDommand(first);
  const second = parseOk(serialized);
  assert.deepEqual(second, first);
  assert.equal(projectToDommand(second), serialized);

  const main = first.pages[0];
  const draw = main.objects.find((o) => o.id === 'draw')!;
  assert.deepEqual(draw.properties.points, [{ x: 0, y: 0 }, { x: 60, y: 40 }, { x: 120, y: 0 }]);
  assert.equal(draw.properties.rotation, 15);
  const plug = main.objects.find((o) => o.id === 'plug')!;
  assert.equal(plug.properties.pluginId, 'weather');
  assert.equal(plug.properties.pluginIcon, '🌦️');
  const door = main.objects.find((o) => o.id === 'door')!;
  assert.equal(door.visible, false);
  assert.equal(door.locked, true);
  assert.equal(door.properties.linkedPageId, 'notes');
  assert.equal(main.groups[0].visible, false);
  assert.equal(main.groups[0].locked, true);
  assert.deepEqual(main.steps![0].camera, { x: 10, y: 20, zoom: 1.5 });
  const a = main.objects.find((o) => o.id === 'a')!;
  assert.equal(a.properties.codeTrigger, 'present-step');
  assert.match(a.properties.code!, /object code/);
  assert.equal(a.properties.triggers![0].event, 'after-delay');
  assert.equal(a.properties.triggers![0].action.keyframes?.durationMs, 600);
  const b = main.objects.find((o) => o.id === 'b')!;
  assert.equal(b.properties.keyframes?.tracks.opacity?.length, 3);
  assert.equal(b.properties.keyframes?.tracks.opacity?.[1].easing, 'ease-out');
  assert.equal(first.pages[1].kind, 'document');
  assert.match(first.pages[1].markdown!, /# Notes page/);
  assert.equal(first.pages[1].parentPageId, 'main');
  assert.equal(first.activePageId, 'main');
  assert.match(first.code!, /project code/);
});

test('unknown properties survive via props-json; weird ids are preserved exactly', () => {
  const project = parseOk(`
page "P"
rect "A" id:"my weird id!" x:0 y:0 props-json:"{\\"customFlag\\":true,\\"meta\\":{\\"rank\\":3}}"
rect "B" id:b x:300 y:0
connect "my weird id!" -> b "link"
`);
  const a = project.pages[0].objects[0];
  assert.equal(a.id, 'my weird id!');
  assert.equal(a.properties.customFlag, true);
  assert.deepEqual(a.properties.meta, { rank: 3 });
  const serialized = projectToDommand(project);
  assert.match(serialized, /props-json:/);
  const back = parseOk(serialized);
  assert.deepEqual(back, project);
});

test('serializer emits props-json for unknown fields already on a project object', () => {
  const project = parseOk('page "P"\nrect "A" id:a x:0 y:0\nrect "B" id:b x:300 y:0\ngroup "G" members:a,b');
  project.pages[0].objects[0].properties.futureThing = { nested: [1, 2, 3] };
  (project.pages[0].objects[0] as unknown as Record<string, unknown>).futureField = 'yes';
  project.pages[0].groups[0].explodedFrom = {
    config: {
      kind: 'cycle', title: 'Loop',
      items: [
        { id: 'i1', label: 'A', color: '#111111' },
        { id: 'i2', label: 'B', color: '#222222' },
        { id: 'i3', label: 'C', color: '#333333' },
      ],
    },
    bounds: { x: 1, y: 2, width: 300, height: 200 },
  };
  const back = parseOk(projectToDommand(project));
  assert.deepEqual(back.pages[0].objects[0].properties.futureThing, { nested: [1, 2, 3] });
  assert.equal(
    (back.pages[0].objects[0] as unknown as Record<string, unknown>).futureField,
    'yes',
  );
  assert.deepEqual(back.pages[0].groups[0].explodedFrom, project.pages[0].groups[0].explodedFrom);
});

test('background directive, page parent/group refs, active page', () => {
  const project = parseOk(`
project "Refs"
page-group "Story" color:#7c5cff
page "Parent" group:"Story"
background bg:#10121d pattern:lines
rect "A" id:a
page "Child" parent:"Parent" group:"Story" active:true
rect "B" id:b
`);
  assert.equal(project.pages[0].background?.pattern, 'lines');
  assert.equal(project.pages[1].parentPageId, project.pages[0].id);
  assert.equal(project.pages[1].groupId, project.pageGroups![0].id);
  assert.equal(project.activePageId, project.pages[1].id);
  const back = parseOk(projectToDommand(project));
  assert.deepEqual(back, project);
});

test('vertical-lines pattern parses and round-trips', () => {
  const project = parseOk(`
project "VL"
page "Intro" bg:#07182e pattern:vertical-lines pattern-color:#22d3ee
rect "A" id:a
page "Restyled"
background bg:#0f172a pattern:vertical-lines
rect "B" id:b
`);
  assert.equal(project.pages[0].background?.pattern, 'vertical-lines');
  assert.equal(project.pages[0].background?.patternColor, '#22d3ee');
  assert.equal(project.pages[1].background?.pattern, 'vertical-lines');
  const script = projectToDommand(project);
  assert.match(script, /pattern:vertical-lines/);
  assert.deepEqual(parseOk(script), project);
});

test('Python/MCP alternate forms parse cleanly; serializer stays canonical', () => {
  // Every line below uses a form the Python exporter (backend/app/dommand.py)
  // emits instead of the canonical TS grammar.
  const project = parseOk(`
project "Python forms"
page "Main" gradient:"#171d38>#0c0f1e@135"
rect "Start" id:start
rect "Node" id:node
container "Deep dive" id:deep portal:"Resolvers"
drawing id:sketch points:"0,0 40,10 80,0" stroke:#ffb020
structure flow "Flow" id:flow reveal:stagger reveal-ms:300 reveal-effect:pop
item "First" description:"The first step."
item "Second" description:"The second step."
structure cycle "Loop" id:loop reveal-ms:200 reveal-effect:fade items:"A|B|C"
animate start fade-in duration:700
keyframes node duration:1200 opacity:"0:0,0.5:1:ease-out,1:1" y:"0:20,1:0"
trigger start click -> node pulse delay:200
trigger node hover pulse
code node click """
studio.log('hi');
"""
page "Resolvers"
background gradient:"#111111>#222222"
text "Resolver page" id:resolver-text
`);
  const main = project.pages[0];
  const byId = new Map(main.objects.map((o) => [o.id, o]));

  assert.deepEqual(main.background?.gradient, { from: '#171d38', to: '#0c0f1e', angle: 135 });
  // No @angle in the > form defaults to 135, as in the Python parser.
  assert.deepEqual(project.pages[1].background?.gradient, {
    from: '#111111', to: '#222222', angle: 135,
  });
  assert.equal(byId.get('deep')!.properties.linkedPageId, project.pages[1].id);
  assert.deepEqual(byId.get('sketch')!.properties.points, [
    { x: 0, y: 0 }, { x: 40, y: 10 }, { x: 80, y: 0 },
  ]);

  const flow = byId.get('flow')!.properties.structure!;
  assert.deepEqual(flow.reveal, { mode: 'stagger', staggerMs: 300, effect: 'pop' });
  assert.equal(flow.items[0].description, 'The first step.');
  assert.equal(flow.items[1].description, 'The second step.');
  // reveal-ms:/reveal-effect: without reveal: default the mode to stagger.
  assert.deepEqual(byId.get('loop')!.properties.structure!.reveal, {
    mode: 'stagger', staggerMs: 200, effect: 'fade',
  });

  const start = byId.get('start')!;
  assert.equal(start.properties.animation?.preset, 'fade-in');
  assert.equal(start.properties.animation?.durationMs, 700);
  assert.deepEqual(start.properties.triggers, [{
    id: 'start-trigger-1',
    event: 'click',
    delayMs: 200,
    action: { type: 'animate', targetId: 'node', preset: 'pulse' },
  }]);

  const node = byId.get('node')!;
  assert.equal(node.properties.keyframes?.durationMs, 1200);
  assert.deepEqual(node.properties.keyframes?.tracks.opacity, [
    { t: 0, value: 0 },
    { t: 0.5, value: 1, easing: 'ease-out' },
    { t: 1, value: 1 },
  ]);
  assert.deepEqual(node.properties.keyframes?.tracks.y, [
    { t: 0, value: 20 },
    { t: 1, value: 0 },
  ]);
  assert.deepEqual(node.properties.triggers, [{
    id: 'node-trigger-1',
    event: 'hover',
    action: { type: 'animate', preset: 'pulse' },
  }]);
  assert.equal(node.properties.codeTrigger, 'click');
  assert.match(node.properties.code!, /studio\.log\('hi'\)/);

  // Serializing back out uses only the canonical TS forms.
  const serialized = projectToDommand(project);
  assert.match(serialized, /gradient:#171d38-#0c0f1e@135/);
  assert.match(serialized, /portal deep page:"Resolvers"/);
  assert.match(serialized, /points:"0,0;40,10;80,0"/);
  assert.match(serialized, /reveal:stagger:300:pop/);
  assert.match(serialized, /reveal:stagger:200:fade/);
  assert.match(serialized, /desc:"The first step\."/);
  assert.match(serialized, /animate start preset:fade-in/);
  assert.match(serialized, /opacity:"0@0,1@0\.5:ease-out,1@1"/);
  assert.match(serialized, /trigger start id:start-trigger-1 event:click delay:200 target:node preset:pulse/);
  assert.match(serialized, /code node trigger:click/);
  assert.doesNotMatch(serialized, /portal:|reveal-ms:|reveal-effect:|description:|>#|0:0/);
  assert.deepEqual(parseOk(serialized), project);
});
