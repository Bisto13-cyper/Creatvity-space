/**
 * Node tests for Quiz Mode core (core/quiz.ts) + its Dommand/code/search
 * wiring. Run: npx esbuild tests/quiz.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/quiz.test.mjs
 *      node --test /tmp/quiz.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  QUIZ_CAPS,
  buildQuizDeck,
  germanSampleQuizProject,
  gradeSrs,
  isDue,
  loadSrsLadder,
  loadSrsStore,
  matchAnswer,
  normalizeAnswerText,
  normalizeQuiz,
  normalizeSrsLadder,
  saveSrsLadder,
  saveSrsStore,
  shuffleDeck,
  srsKey,
  srsStateName,
  type QuizCard,
} from '../src/core/quiz';
import { parseDommand, projectToDommand } from '../src/core/dommand';
import { validateProjectDetailed } from '../src/core/project';
import { applyCodeMutation, snapshotObject } from '../src/core/code';
import { searchProject } from '../src/core/search';
import type { Project, StudioObject } from '../src/core/types';

const obj = (
  id: string,
  type: StudioObject['type'],
  properties: StudioObject['properties'],
): StudioObject => ({
  id,
  type,
  position: { x: 0, y: 0 },
  size: { width: 200, height: 100 },
  properties,
  children: [],
  connections: [],
});

const projectWith = (objects: StudioObject[], markdown?: string): Project => ({
  format: 'visual-explanation-studio',
  version: 1,
  id: 'project-test',
  name: 'Test',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  activePageId: 'page-1',
  pages: [
    {
      id: 'page-1', name: 'Page 1', objects, connections: [], groups: [], steps: [],
    },
    ...(markdown !== undefined
      ? [{
          id: 'page-notes', name: 'Notes', kind: 'document' as const, markdown,
          objects: [], connections: [], groups: [], steps: [],
        }]
      : []),
  ],
});

test('normalizeQuiz: defaults, canonicalizes choice answer, drops choices elsewhere', () => {
  assert.deepEqual(
    normalizeQuiz({ question: ' Q? ', answer: ' A ' }),
    { question: 'Q?', kind: 'flashcard', answer: 'A' },
  );
  assert.deepEqual(
    normalizeQuiz({
      question: 'Ich ___ müde.', kind: 'choice',
      choices: ['bin', 'bist', 'ist'], answer: 'BIN', hint: ' ich ',
    }),
    {
      question: 'Ich ___ müde.', kind: 'choice',
      choices: ['bin', 'bist', 'ist'], answer: 'bin', hint: 'ich',
    },
  );
  const warnings: string[] = [];
  const dropped = normalizeQuiz(
    { question: 'Q', kind: 'fill-blank', answer: 'x', choices: ['x', 'y'] },
    warnings,
  );
  assert.equal(dropped?.choices, undefined);
  assert.ok(warnings.some((w) => w.includes('choices dropped')));
});

test('normalizeQuiz: invalid configs are dropped with warnings', () => {
  const cases: unknown[] = [
    'nope',
    { answer: 'a' },
    { question: 'q' },
    { question: '  ', answer: 'a' },
    { question: 'q', answer: 'a', kind: 'essay' },
    { question: 'q', answer: 'a', kind: 'choice' },
    { question: 'q', answer: 'a', kind: 'choice', choices: ['a'] },
    { question: 'q', answer: 'z', kind: 'choice', choices: ['a', 'b'] },
    { question: 'q', answer: 'a', kind: 'choice', choices: ['a', 'A'] },
  ];
  for (const raw of cases) {
    const warnings: string[] = [];
    assert.equal(normalizeQuiz(raw, warnings), undefined, JSON.stringify(raw));
    assert.ok(warnings.length > 0, `warning for ${JSON.stringify(raw)}`);
  }
  assert.equal(normalizeQuiz(undefined), undefined);
  assert.equal(normalizeQuiz(null), undefined);
});

test('normalizeQuiz: caps truncate and extra choices are trimmed', () => {
  const warnings: string[] = [];
  const quiz = normalizeQuiz(
    {
      question: 'q'.repeat(QUIZ_CAPS.question + 50),
      kind: 'choice',
      choices: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
      answer: 'a',
      explanation: 'e'.repeat(QUIZ_CAPS.explanation + 1),
    },
    warnings,
  );
  assert.equal(quiz?.question.length, QUIZ_CAPS.question);
  assert.equal(quiz?.choices?.length, QUIZ_CAPS.maxChoices);
  assert.equal(quiz?.explanation?.length, QUIZ_CAPS.explanation);
  assert.ok(warnings.length >= 3);
});

test('buildQuizDeck: authored cards from any object type, invalid skipped', () => {
  const project = projectWith([
    obj('a', 'shape', {
      text: 'Ich ___ müde.', shape: 'rect',
      quiz: { question: 'Ich ___ müde.', kind: 'choice', choices: ['bin', 'ist'], answer: 'bin' },
    }),
    obj('b', 'text', { text: 'broken', quiz: { question: 'Q', answer: 'x', kind: 'choice', choices: ['y', 'z'] } as never }),
    obj('c', 'text', { text: 'plain' }),
  ]);
  const deck = buildQuizDeck(project, 'project');
  assert.equal(deck.length, 1);
  assert.equal(deck[0].source, 'authored');
  assert.equal(deck[0].objectId, 'a');
  assert.deepEqual(deck[0].choices, ['bin', 'ist']);
  // Page scope defaults to the active page; unknown page -> empty deck.
  assert.equal(buildQuizDeck(project, 'page').length, 1);
  assert.equal(buildQuizDeck(project, 'page', 'nope').length, 0);
});

test('buildQuizDeck: toggles become flashcards (content, steps, page link)', () => {
  const project = projectWith([
    obj('t', 'structure', {
      text: 'Im Café',
      structure: {
        kind: 'toggles', title: 'Im Café',
        items: [
          { id: '1', label: 'Kaffee?', contentType: 'explanation', content: 'Einen Kaffee, bitte.' },
          { id: '2', label: 'Ablauf?', contentType: 'workflow', steps: ['Ask', 'Check', 'Done'] },
          { id: '3', label: 'Weiter?', contentType: 'page', pageId: 'page-notes' },
          { id: '4', label: 'Leer?', contentType: 'explanation', content: '  ' },
        ],
      },
    }),
  ], '# Notes');
  const deck = buildQuizDeck(project, 'page', 'page-1');
  assert.deepEqual(
    deck.map((c) => [c.source, c.question, c.answer]),
    [
      ['toggle', 'Kaffee?', 'Einen Kaffee, bitte.'],
      ['toggle', 'Ablauf?', 'Ask → Check → Done'],
      ['toggle', 'Weiter?', 'Open “Notes”'],
    ],
  );
});

test('buildQuizDeck: sequential structures ask what comes after (deterministic)', () => {
  const project = projectWith([
    obj('f', 'structure', {
      text: 'Tagesablauf',
      structure: {
        kind: 'flow', title: 'Tagesablauf',
        items: ['aufstehen', 'frühstücken', 'arbeiten', 'schlafen'].map((label, i) => ({ id: `${i}`, label })),
      },
    }),
    obj('c', 'structure', {
      text: 'Loop',
      structure: {
        kind: 'cycle', title: 'Loop',
        items: ['Plan', 'Build', 'Learn'].map((label, i) => ({ id: `${i}`, label })),
      },
    }),
  ]);
  const deck = buildQuizDeck(project, 'project');
  const flow = deck.filter((c) => c.objectId === 'f');
  assert.equal(flow.length, 3); // no "before the first" card
  assert.equal(flow[0].question, 'In “Tagesablauf”, what comes after “aufstehen”?');
  assert.equal(flow[0].answer, 'frühstücken');
  assert.equal(flow[0].choices?.length, 3);
  assert.ok(flow[0].choices?.includes('frühstücken'));
  const cycle = deck.filter((c) => c.objectId === 'c');
  assert.equal(cycle.length, 3); // cycle wraps: after Learn comes Plan
  assert.ok(cycle.some((c) => c.question.includes('after “Learn”') && c.answer === 'Plan'));
  // Deterministic: rebuilding yields identical cards (ids + choice order).
  assert.deepEqual(buildQuizDeck(project, 'project'), deck);
});

test('buildQuizDeck: non-sequential structures borrow distractors, skip without', () => {
  const radial = obj('r', 'structure', {
    text: 'Topic',
    structure: {
      kind: 'radial', title: 'Topic',
      items: ['Alpha', 'Beta', 'Gamma'].map((label, i) => ({ id: `${i}`, label })),
    },
  });
  const alone = buildQuizDeck(projectWith([radial]), 'project');
  assert.equal(alone.length, 0);
  const other = obj('o', 'structure', {
    text: 'Other',
    structure: {
      kind: 'kanban', title: 'Other',
      items: ['Todo', 'Doing', 'Done'].map((label, i) => ({ id: `${i}`, label })),
    },
  });
  const deck = buildQuizDeck(projectWith([radial, other]), 'project');
  const cards = deck.filter((c) => c.objectId === 'r');
  assert.equal(cards.length, 3);
  assert.equal(cards[0].question, 'Which of these is part of “Topic”?');
  assert.ok(cards.every((c) => c.choices?.includes(c.answer)));
  assert.ok(cards.every((c) => c.choices?.some((choice) => ['Todo', 'Doing', 'Done'].includes(choice))));
});

test('buildQuizDeck: note headings and bold terms become flashcards', () => {
  const markdown = [
    '## Grammatik: sein',
    '',
    'Ich **bin**, du **bist**, er **ist**.',
    '',
    '- wir sind',
    '- ihr seid',
    '',
    '**der Akkusativ**: den statt der.',
    '',
    '## Leer',
    '',
    '## Modalverben',
    '',
    '- müssen: ich muss',
    '- können: ich kann',
  ].join('\n');
  const project = projectWith(
    [obj('n', 'note', { text: '## Regel\n\nDas Verb steht auf **Position 2**.' })],
    markdown,
  );
  const deck = buildQuizDeck(project, 'project');
  const byQuestion = new Map(deck.map((c) => [c.question, c]));
  assert.equal(byQuestion.get('Grammatik: sein')?.answer, 'Ich bin, du bist, er ist.');
  assert.equal(byQuestion.get('der Akkusativ')?.answer, 'den statt der.');
  assert.equal(byQuestion.get('Modalverben')?.answer, 'müssen: ich muss können: ich kann');
  assert.equal(byQuestion.get('Regel')?.answer, 'Das Verb steht auf Position 2.');
  assert.equal(byQuestion.get('Regel')?.objectId, 'n');
  assert.ok(!byQuestion.has('Leer'));
  assert.ok(deck.every((c) => c.source === 'note' && c.kind === 'flashcard'));
});

test('card ids survive reordering; shuffleDeck copies', () => {
  const a = obj('a', 'text', { text: 'A', quiz: { question: 'QA', kind: 'flashcard', answer: '1' } });
  const b = obj('b', 'text', { text: 'B', quiz: { question: 'QB', kind: 'flashcard', answer: '2' } });
  const deck1 = buildQuizDeck(projectWith([a, b]), 'project');
  const deck2 = buildQuizDeck(projectWith([b, a]), 'project');
  assert.deepEqual(
    deck1.map((c) => c.id).sort(),
    deck2.map((c) => c.id).sort(),
  );
  const shuffled = shuffleDeck(deck1, () => 0);
  assert.notEqual(shuffled, deck1);
  assert.deepEqual(shuffled.map((c) => c.id).sort(), deck1.map((c) => c.id).sort());
  assert.equal(deck1[0].question, 'QA'); // input untouched
});

test('matchAnswer: umlauts, case, punctuation, alternatives', () => {
  assert.equal(normalizeAnswerText('  Mädchen. '), 'maedchen');
  assert.ok(matchAnswer('maedchen', 'Mädchen'));
  assert.ok(matchAnswer('Maedchen.', 'Mädchen'));
  assert.ok(matchAnswer('STRASSE', 'Straße'));
  assert.ok(matchAnswer(' café ', 'Cafe'));
  assert.ok(matchAnswer('vielen dank!', 'Danke|Vielen Dank'));
  assert.ok(matchAnswer('sie', 'er/sie'));
  assert.ok(!matchAnswer('bist', 'bin'));
  assert.ok(!matchAnswer('', 'bin'));
  assert.ok(!matchAnswer('bin', ''));
});

test('SRS: ladder progression, again, hard, easy, mastered, due', () => {
  const now = 1_700_000_000_000;
  const day = 24 * 60 * 60 * 1000;
  assert.ok(isDue(undefined, now));
  assert.equal(srsStateName(undefined), 'new');

  let rec = gradeSrs(undefined, 'good', now);
  assert.equal(rec.intervalDays, 1);
  assert.equal(rec.step, 1);
  assert.equal(rec.state, 'learning');
  assert.equal(rec.dueAt, now + day);
  assert.ok(!isDue(rec, now));
  assert.ok(isDue(rec, now + day));

  rec = gradeSrs(rec, 'good', now);
  assert.equal(rec.intervalDays, 3);
  assert.equal(rec.state, 'review');
  rec = gradeSrs(rec, 'good', now);
  assert.equal(rec.intervalDays, 7);
  rec = gradeSrs(rec, 'easy', now); // skips the 14 rung
  assert.equal(rec.intervalDays, 30);
  assert.equal(rec.state, 'mastered');
  rec = gradeSrs(rec, 'good', now); // stays at the top
  assert.equal(rec.intervalDays, 30);
  assert.equal(rec.state, 'mastered');

  const lapsed = gradeSrs(rec, 'again', now);
  assert.equal(lapsed.step, 0);
  assert.equal(lapsed.state, 'learning');
  assert.equal(lapsed.dueAt, now + 10 * 60 * 1000);
  assert.equal(lapsed.lapses, 1);
  assert.equal(lapsed.lastGrade, 'again');
  // After a lapse, good re-earns the first rung.
  assert.equal(gradeSrs(lapsed, 'good', now).intervalDays, 1);

  const hardNew = gradeSrs(undefined, 'hard', now);
  assert.equal(hardNew.intervalDays, 1);
  assert.equal(hardNew.step, 0);
  const hardReview = gradeSrs(
    { state: 'review', step: 3, intervalDays: 14, dueAt: now, reps: 4, lapses: 0, updatedAt: now },
    'hard', now,
  );
  assert.equal(hardReview.intervalDays, 7);
  assert.equal(hardReview.step, 3);

  const easyNew = gradeSrs(undefined, 'easy', now);
  assert.equal(easyNew.intervalDays, 3);
  assert.equal(easyNew.step, 2);

  // Custom ladder + validation.
  assert.equal(gradeSrs(undefined, 'good', now, [2, 5]).intervalDays, 2);
  assert.deepEqual(normalizeSrsLadder([1, 3, 7]), [1, 3, 7]);
  assert.deepEqual(normalizeSrsLadder([3, 3]), [1, 3, 7, 14, 30]);
  assert.deepEqual(normalizeSrsLadder('nope'), [1, 3, 7, 14, 30]);
  assert.deepEqual(normalizeSrsLadder([1, 2, 3, 4, 5, 6, 7, 8, 9]), [1, 3, 7, 14, 30]);
});

test('SRS store/ladder persist via localStorage and validate shape', () => {
  const backing = new Map<string, string>();
  const fake = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => { backing.set(k, v); },
    removeItem: (k: string) => { backing.delete(k); },
    clear: () => backing.clear(),
    key: () => null,
    length: 0,
  };
  const g = globalThis as { localStorage?: unknown };
  const previous = g.localStorage;
  g.localStorage = fake;
  try {
    assert.deepEqual(loadSrsStore(), {});
    assert.deepEqual(loadSrsLadder(), [1, 3, 7, 14, 30]);
    const rec = gradeSrs(undefined, 'good', 1000);
    saveSrsStore({ [srsKey('p1', 'q-abc')]: rec });
    assert.deepEqual(loadSrsStore(), { 'p1:q-abc': rec });
    assert.deepEqual(saveSrsLadder([1, 4, 9]), [1, 4, 9]);
    assert.deepEqual(loadSrsLadder(), [1, 4, 9]);
    // Corrupt entries are dropped, never thrown.
    backing.set('ves.quizSrs.v1', JSON.stringify({ bad: { state: 'nope' }, 'p:q': rec }));
    assert.deepEqual(Object.keys(loadSrsStore()), ['p:q']);
    backing.set('ves.quizSrsLadder.v1', '[9,2]');
    assert.deepEqual(loadSrsLadder(), [1, 3, 7, 14, 30]);
  } finally {
    if (previous === undefined) delete g.localStorage;
    else g.localStorage = previous;
  }
});

test('germanSampleQuizProject: valid project, deck >= 15 from all sources', () => {
  const sample = germanSampleQuizProject();
  assert.equal(sample.name, 'Deutsch A1 Quiz 🇩🇪');
  const { project, errors, warnings } = validateProjectDetailed(
    JSON.parse(JSON.stringify(sample)) as unknown,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.ok(project);
  const deck: QuizCard[] = buildQuizDeck(project, 'project');
  assert.ok(deck.length >= 15, `deck size ${deck.length}`);
  const sources = new Set(deck.map((c) => c.source));
  assert.deepEqual([...sources].sort(), ['authored', 'note', 'structure', 'toggle']);
  const authored = deck.filter((c) => c.source === 'authored');
  assert.equal(authored.length, 12);
  assert.ok(authored.some((c) => c.kind === 'choice' && c.answer === 'den'));
  assert.ok(authored.some((c) => c.kind === 'fill-blank' && c.answer === 'hast'));
  assert.ok(authored.every((c) => c.hint && c.explanation));
  // Stable ids across rebuilds of the sample.
  assert.deepEqual(
    buildQuizDeck(germanSampleQuizProject(), 'project').map((c) => c.id),
    deck.map((c) => c.id),
  );
});

test('project normalization repairs/drops quiz with warnings', () => {
  const raw = projectWith([
    obj('a', 'text', {
      text: 'Q',
      quiz: { question: 'Q?', kind: 'choice', choices: ['x', 'y'], answer: 'X' } as never,
    }),
    obj('b', 'text', {
      text: 'Q2',
      quiz: { question: 'Q2?', kind: 'choice', choices: ['x'], answer: 'x' } as never,
    }),
  ]);
  const { project, warnings } = validateProjectDetailed(raw);
  assert.ok(project);
  assert.equal(project.pages[0].objects[0].properties.quiz?.answer, 'x');
  assert.equal(project.pages[0].objects[1].properties.quiz, undefined);
  assert.ok(warnings.some((w) => w.includes('quiz on object')));
});

test('Dommand: quiz line parses, serializes, round-trips', () => {
  const script = [
    'project "T"',
    'page "P" layout:flow',
    'quiz "Ich ___ müde." answer:"bin" kind:choice choices:"bin|bist|ist" hint:"مع ich" explanation:"ich bin" id:q1 x:10 y:20',
    'quiz "Du ___ Zeit." answer:"hast" kind:fill-blank id:q2',
    'quiz "Wie sagt man „شكرًا“?" answer:"Danke" id:q3 shape:rect fill:#4f6df5',
  ].join('\n');
  const parsed = parseDommand(script);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.warnings, []);
  assert.ok(parsed.project);
  const objects = parsed.project.pages[0].objects;
  assert.equal(objects[0].type, 'text');
  assert.equal(objects[0].properties.text, 'Ich ___ müde.');
  assert.deepEqual(objects[0].properties.quiz, {
    question: 'Ich ___ müde.', kind: 'choice',
    choices: ['bin', 'bist', 'ist'], answer: 'bin',
    hint: 'مع ich', explanation: 'ich bin',
  });
  assert.equal(objects[1].properties.quiz?.kind, 'fill-blank');
  assert.equal(objects[2].type, 'shape');
  assert.equal(objects[2].properties.quiz?.kind, 'flashcard');

  const serialized = projectToDommand(parsed.project);
  assert.ok(serialized.includes('quiz "Ich ___ müde." answer:"bin" kind:choice choices:"bin|bist|ist"'));
  const reparsed = parseDommand(serialized);
  assert.deepEqual(reparsed.errors, []);
  assert.deepEqual(reparsed.warnings, []);
  assert.deepEqual(
    reparsed.project?.pages[0].objects.map((o) => [o.id, o.type, o.properties.quiz]),
    objects.map((o) => [o.id, o.type, o.properties.quiz]),
  );
  // Serializing again is stable.
  assert.equal(projectToDommand(reparsed.project!), serialized);
});

test('Dommand: invalid quiz lines error but still build the object', () => {
  const parsed = parseDommand([
    'page "P"',
    'quiz "Q?" kind:choice choices:"a|b" id:q1',
    'quiz "Q2?" answer:"z" kind:choice choices:"a|b" id:q2',
    'quiz "Q3?" answer:"a" kind:essay id:q3',
  ].join('\n'));
  assert.ok(parsed.project);
  assert.equal(parsed.errors.length, 3);
  assert.ok(parsed.project.pages[0].objects.every((o) => o.properties.quiz === undefined));
});

test('Dommand: sample project round-trips its quiz cards', () => {
  const sample = germanSampleQuizProject();
  const serialized = projectToDommand(sample);
  assert.ok(serialized.includes('quiz "Ich ___ müde."'));
  const reparsed = parseDommand(serialized);
  assert.deepEqual(reparsed.errors, []);
  assert.ok(reparsed.project);
  const before = buildQuizDeck(sample, 'project').map((c) => c.question).sort();
  const after = buildQuizDeck(reparsed.project, 'project').map((c) => c.question).sort();
  assert.deepEqual(after, before);
});

test('code API: snapshot exposes quiz; create/update validate, null removes', () => {
  const project = projectWith([obj('a', 'text', { text: 'Hi' })]);
  const ctx = { currentPageId: 'page-1', makeId: (p: string) => `${p}-new` };
  const created = applyCodeMutation(
    project,
    {
      method: 'objects.create',
      args: {
        type: 'shape', text: 'Ich ___ müde.',
        quiz: { question: 'Ich ___ müde.', kind: 'choice', choices: ['bin', 'ist'], answer: 'BIN' },
      },
    },
    ctx,
  );
  const createdObj = created.project.pages[0].objects.find((o) => o.id === 'shape-new');
  assert.equal(createdObj?.properties.quiz?.answer, 'bin');
  assert.equal(snapshotObject(createdObj!, 'page-1').quiz?.question, 'Ich ___ müde.');

  const updated = applyCodeMutation(
    created.project,
    { method: 'objects.update', args: ['shape-new', { quiz: null }] },
    ctx,
  );
  assert.equal(
    updated.project.pages[0].objects.find((o) => o.id === 'shape-new')?.properties.quiz,
    undefined,
  );
  assert.throws(
    () => applyCodeMutation(
      project,
      { method: 'objects.update', args: ['a', { quiz: { question: 'Q', kind: 'choice', choices: ['x'], answer: 'x' } }] },
      ctx,
    ),
    /quiz/,
  );
});

test('search indexes quiz question/answer/hint', () => {
  const project = projectWith([
    obj('a', 'text', {
      text: 'Card',
      quiz: {
        question: 'Welcher Artikel?', kind: 'choice',
        choices: ['der', 'die'], answer: 'die', hint: 'zebraquokka hint',
      },
    }),
  ]);
  assert.ok(searchProject(project, 'zebraquokka').some((r) => r.objectId === 'a'));
  assert.ok(searchProject(project, 'Welcher').some((r) => r.objectId === 'a'));
});
