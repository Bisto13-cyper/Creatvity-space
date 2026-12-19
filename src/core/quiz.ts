/**
 * Quiz Mode core — pure logic, no DOM/React, Node-testable.
 *
 * A deck is built from what is already on the pages (buildQuizDeck):
 * - authored: any object carrying `properties.quiz` (QuizConfig);
 * - toggle:   toggles-structure items become flashcards (title → content);
 * - structure: other structures become multiple-choice recall cards
 *   (sequential kinds ask "what comes after …?", the rest ask which item
 *   belongs to the diagram, with deterministic distractors);
 * - note:     Markdown headings (+ **term**: definition lines) on note
 *   pages / note objects become flashcards;
 * - equation: multi-state equations become derivation-recall flashcards
 *   (state i → state i+1, as readable plain text).
 *
 * Card ids are a stable hash of page/object/source/question/answer, so
 * spaced-repetition state (SRS, below) survives reordering and edits
 * elsewhere on the page; editing a question/answer makes a fresh card.
 *
 * SRS is a small ladder scheduler (default 1/3/7/14/30 days) persisted in
 * localStorage per project+card. It is deliberately not Anki: four grades
 * (again/hard/good/easy), a step index into the ladder, and a due time.
 */

import type {
  Page,
  Project,
  QuizConfig,
  QuizKind,
  StructureConfig,
  StudioObject,
} from './types';
import { createObject, createPage, createProject } from './project';
import { equationPlainText, normalizeEquation } from './equation';

export type { QuizConfig, QuizKind } from './types';

export const QUIZ_KINDS: QuizKind[] = ['flashcard', 'choice', 'fill-blank'];

/** Length/count caps enforced by normalizeQuiz on every entry path. */
export const QUIZ_CAPS = {
  question: 500,
  answer: 500,
  choice: 200,
  maxChoices: 6,
  explanation: 2000,
  hint: 500,
} as const;

const QUIZ_KEYS = new Set(['question', 'kind', 'choices', 'answer', 'explanation', 'hint']);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Normalize an untrusted quiz config. Returns undefined when unusable
 * (not an object, empty question/answer, unknown kind, or a choice card
 * without ≥2 choices containing the answer); recoverable problems are
 * repaired (trimmed, capped, choices deduped, answer canonicalized to the
 * matching choice's exact text, choices dropped for non-choice kinds) and
 * reported via `warnings` when given. Mirrored strictly in
 * backend/app/objects.py validate_quiz.
 */
export function normalizeQuiz(
  raw: unknown,
  warnings?: string[],
  label = 'quiz',
): QuizConfig | undefined {
  const warn = (message: string) => warnings?.push(`${label}: ${message}`);
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) {
    warn('must be an object {question, kind, answer, choices?, hint?, explanation?}; removed.');
    return undefined;
  }
  for (const key of Object.keys(raw)) {
    if (!QUIZ_KEYS.has(key)) warn(`unknown key “${key}” dropped.`);
  }
  const text = (
    value: unknown,
    field: string,
    cap: number,
    required: boolean,
  ): string | undefined => {
    if (value === undefined || value === null) {
      if (required) warn(`“${field}” is required; removed.`);
      return undefined;
    }
    if (typeof value !== 'string') {
      warn(`“${field}” must be a string; ${required ? 'removed' : 'dropped'}.`);
      return undefined;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      if (required) warn(`“${field}” must not be empty; removed.`);
      return undefined;
    }
    if (trimmed.length > cap) {
      warn(`“${field}” was ${trimmed.length} chars; truncated to ${cap}.`);
      return trimmed.slice(0, cap).trimEnd();
    }
    return trimmed;
  };

  const question = text(raw.question, 'question', QUIZ_CAPS.question, true);
  let answer = text(raw.answer, 'answer', QUIZ_CAPS.answer, true);
  if (!question || !answer) return undefined;

  let kind: QuizKind = 'flashcard';
  if (raw.kind !== undefined && raw.kind !== null) {
    if (typeof raw.kind === 'string' && (QUIZ_KINDS as string[]).includes(raw.kind)) {
      kind = raw.kind as QuizKind;
    } else {
      warn(`unknown kind “${String(raw.kind)}” (expected ${QUIZ_KINDS.join(', ')}); removed.`);
      return undefined;
    }
  }

  let choices: string[] | undefined;
  if (kind === 'choice') {
    if (!Array.isArray(raw.choices)) {
      warn('kind “choice” needs a choices array of 2–6 options; removed.');
      return undefined;
    }
    const seen = new Set<string>();
    choices = [];
    for (const entry of raw.choices) {
      const choice = text(entry, 'choices', QUIZ_CAPS.choice, false);
      if (!choice) {
        warn('empty/non-string choice dropped.');
        continue;
      }
      const key = choice.toLowerCase();
      if (seen.has(key)) {
        warn(`duplicate choice “${choice}” dropped.`);
        continue;
      }
      seen.add(key);
      choices.push(choice);
    }
    if (choices.length > QUIZ_CAPS.maxChoices) {
      warn(`${choices.length} choices; kept the first ${QUIZ_CAPS.maxChoices}.`);
      choices = choices.slice(0, QUIZ_CAPS.maxChoices);
    }
    if (choices.length < 2) {
      warn('kind “choice” needs at least 2 distinct choices; removed.');
      return undefined;
    }
    const match = choices.find((c) => c.toLowerCase() === answer!.toLowerCase());
    if (!match) {
      warn(`answer “${answer}” is not one of the choices; removed.`);
      return undefined;
    }
    answer = match; // canonicalize case/spelling to the choice text
  } else if (raw.choices !== undefined) {
    warn(`choices dropped (only kind “choice” carries choices).`);
  }

  const explanation = text(raw.explanation, 'explanation', QUIZ_CAPS.explanation, false);
  const hint = text(raw.hint, 'hint', QUIZ_CAPS.hint, false);
  return {
    question,
    kind,
    ...(choices ? { choices } : {}),
    answer,
    ...(explanation ? { explanation } : {}),
    ...(hint ? { hint } : {}),
  };
}

/* ---------------- deck building ---------------- */

export type QuizCardSource = 'authored' | 'toggle' | 'structure' | 'note' | 'equation';

export interface QuizCard {
  /** Stable hash id (see cardId) — SRS state keys on this. */
  id: string;
  source: QuizCardSource;
  pageId: string;
  pageName: string;
  objectId?: string;
  question: string;
  kind: QuizKind;
  choices?: string[];
  answer: string;
  explanation?: string;
  hint?: string;
}

/** FNV-1a + djb2, 16 hex chars — stable across runs and reordering. */
function hashId(text: string): string {
  let fnv = 0x811c9dc5;
  let djb = 5381;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    fnv = Math.imul(fnv ^ code, 0x01000193) >>> 0;
    djb = (Math.imul(djb, 33) ^ code) >>> 0;
  }
  return `q-${fnv.toString(16).padStart(8, '0')}${djb.toString(16).padStart(8, '0')}`;
}

function makeCard(
  card: Omit<QuizCard, 'id'>,
): QuizCard {
  return {
    ...card,
    id: hashId(
      [card.pageId, card.objectId ?? '', card.source, card.question, card.answer].join('\u0000'),
    ),
  };
}

const capText = (text: string, cap: number): string =>
  text.length > cap ? `${text.slice(0, cap - 1).trimEnd()}…` : text;

/** Strip inline Markdown for card text (headings, bold, links, code…). */
function stripMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SEQUENTIAL_KINDS = new Set(['flow', 'cycle', 'timeline', 'staircase', 'funnel', 'pyramid']);

/** Insert the answer into distractors at a deterministic rotating slot. */
function choiceList(answer: string, distractors: string[], rotate: number): string[] {
  const choices = [...distractors];
  const slot = choices.length === 0 ? 0 : ((rotate % (choices.length + 1)) + choices.length + 1) % (choices.length + 1);
  choices.splice(slot, 0, answer);
  return choices;
}

function authoredCards(page: Page, obj: StudioObject): QuizCard[] {
  const quiz = normalizeQuiz(obj.properties.quiz);
  if (!quiz) return [];
  return [
    makeCard({
      source: 'authored',
      pageId: page.id,
      pageName: page.name,
      objectId: obj.id,
      question: quiz.question,
      kind: quiz.kind,
      ...(quiz.choices ? { choices: [...quiz.choices] } : {}),
      answer: quiz.answer,
      ...(quiz.explanation ? { explanation: quiz.explanation } : {}),
      ...(quiz.hint ? { hint: quiz.hint } : {}),
    }),
  ];
}

function equationCards(page: Page, obj: StudioObject): QuizCard[] {
  const config = normalizeEquation(obj.properties.equation);
  if (!config || config.states.length < 2) return [];
  const label =
    typeof obj.properties.text === 'string' && obj.properties.text.trim()
      ? obj.properties.text.trim()
      : 'the derivation';
  const cards: QuizCard[] = [];
  for (let i = 0; i + 1 < config.states.length; i += 1) {
    const from = equationPlainText(config.states[i]);
    const to = equationPlainText(config.states[i + 1]);
    if (!from || !to || from === to) continue;
    cards.push(
      makeCard({
        source: 'equation',
        pageId: page.id,
        pageName: page.name,
        objectId: obj.id,
        question: capText(
          `∑ ${label} (state ${i + 1}/${config.states.length}): ${from} — what is the next state?`,
          QUIZ_CAPS.question,
        ),
        kind: 'flashcard',
        answer: capText(to, QUIZ_CAPS.answer),
      }),
    );
  }
  return cards;
}

function toggleCards(project: Project, page: Page, obj: StudioObject, config: StructureConfig): QuizCard[] {
  const cards: QuizCard[] = [];
  for (const item of config.items) {
    let answer = '';
    if (item.content && item.content.trim()) answer = item.content.trim();
    else if (item.steps && item.steps.length > 0) answer = item.steps.join(' → ');
    else if (item.pageId) {
      const target = project.pages.find((p) => p.id === item.pageId);
      if (target) answer = `Open “${target.name}”`;
    }
    if (!answer || !item.label.trim()) continue;
    cards.push(
      makeCard({
        source: 'toggle',
        pageId: page.id,
        pageName: page.name,
        objectId: obj.id,
        question: capText(item.label.trim(), QUIZ_CAPS.question),
        kind: 'flashcard',
        answer: capText(answer, QUIZ_CAPS.answer),
        ...(item.description ? { explanation: item.description } : {}),
      }),
    );
  }
  return cards;
}

function structureCards(
  page: Page,
  obj: StudioObject,
  config: StructureConfig,
  distractorPool: string[],
): QuizCard[] {
  const labels = config.items.map((item) => item.label.trim()).filter(Boolean);
  if (labels.length < 3) return [];
  const cards: QuizCard[] = [];
  const title = config.title.trim() || 'this diagram';
  if (SEQUENTIAL_KINDS.has(config.kind)) {
    labels.forEach((answer, i) => {
      // Cycle wraps (last → first); linear kinds have no "before the first".
      const prev = i > 0 ? labels[i - 1] : config.kind === 'cycle' ? labels[labels.length - 1] : undefined;
      if (prev === undefined || prev === answer) return;
      const distractors: string[] = [];
      for (let step = 1; step < labels.length && distractors.length < 2; step += 1) {
        const candidate = labels[(i + step) % labels.length];
        if (candidate !== answer && !distractors.includes(candidate)) distractors.push(candidate);
      }
      if (distractors.length === 0) return;
      cards.push(
        makeCard({
          source: 'structure',
          pageId: page.id,
          pageName: page.name,
          objectId: obj.id,
          question: `In “${title}”, what comes after “${prev}”?`,
          kind: 'choice',
          choices: choiceList(answer, distractors, i),
          answer,
        }),
      );
    });
    return cards;
  }
  // Non-sequential: distractors come from other structures in scope,
  // rotated by item index so the deck build stays deterministic.
  labels.forEach((answer, i) => {
    const pool = distractorPool.filter((label) => label !== answer && !labels.includes(label));
    if (pool.length === 0) return;
    const distractors: string[] = [];
    for (let step = 0; step < pool.length && distractors.length < 2; step += 1) {
      const candidate = pool[(i + step) % pool.length];
      if (!distractors.includes(candidate)) distractors.push(candidate);
    }
    cards.push(
      makeCard({
        source: 'structure',
        pageId: page.id,
        pageName: page.name,
        objectId: obj.id,
        question: `Which of these is part of “${title}”?`,
        kind: 'choice',
        choices: choiceList(answer, distractors, i),
        answer,
      }),
    );
  });
  return cards;
}

/** Heading + first-block and **term**: definition cards from Markdown. */
function markdownCards(
  page: Page,
  markdown: string,
  objectId: string | undefined,
): QuizCard[] {
  const cards: QuizCard[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const push = (question: string, answer: string) => {
    const q = capText(stripMarkdown(question), QUIZ_CAPS.question);
    const a = capText(stripMarkdown(answer), QUIZ_CAPS.answer);
    if (!q || !a || q.toLowerCase() === a.toLowerCase()) return;
    cards.push(
      makeCard({
        source: 'note',
        pageId: page.id,
        pageName: page.name,
        ...(objectId ? { objectId } : {}),
        question: q,
        kind: 'flashcard',
        answer: a,
      }),
    );
  };
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      // First block after the heading: paragraph or list, until a blank
      // line or the next heading.
      const block: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const next = lines[j];
        if (!next.trim()) {
          if (block.length > 0) break;
          continue;
        }
        if (/^\s{0,3}#{1,6}\s+/.test(next) || /^\s*```/.test(next)) break;
        if (/^\s*\|?[\s:|-]+\|?\s*$/.test(next) && next.includes('-')) continue; // table rule
        block.push(
          next
            .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')
            .replace(/^\s*\|/, '')
            .replace(/\|\s*$/, '')
            .replace(/\s*\|\s*/g, ' · ')
            .trim(),
        );
      }
      if (block.length > 0) push(heading[1], block.join(' '));
      continue;
    }
    const term = /^\s*(?:[-*+]\s+)?\*\*(.+?)\*\*\s*[:：]\s*(.+)$/.exec(line);
    if (term) push(term[1], term[2]);
  }
  return cards;
}

/**
 * Build the quiz deck for one page or the whole project. Deterministic:
 * same project → same cards in the same order (shuffle separately with
 * shuffleDeck). Duplicate cards (same stable id) keep the first copy.
 */
export function buildQuizDeck(
  project: Project,
  scope: 'page' | 'project',
  pageId?: string,
): QuizCard[] {
  const pages =
    scope === 'project'
      ? project.pages
      : project.pages.filter((p) => p.id === (pageId ?? project.activePageId));
  // Distractor pool for non-sequential structures: labels of every other
  // structure in scope (toggles excluded — their labels are questions).
  const structureLabels = new Map<string, string[]>();
  for (const page of pages) {
    for (const obj of page.objects) {
      const config = obj.type === 'structure' ? obj.properties.structure : undefined;
      if (config && config.kind !== 'toggles' && Array.isArray(config.items)) {
        structureLabels.set(
          obj.id,
          config.items.map((item) => item.label.trim()).filter(Boolean),
        );
      }
    }
  }

  const cards: QuizCard[] = [];
  for (const page of pages) {
    if (page.kind === 'document' && page.markdown) {
      cards.push(...markdownCards(page, page.markdown, undefined));
    }
    for (const obj of page.objects) {
      cards.push(...authoredCards(page, obj));
      const config = obj.type === 'structure' ? obj.properties.structure : undefined;
      if (config && Array.isArray(config.items)) {
        if (config.kind === 'toggles') {
          cards.push(...toggleCards(project, page, obj, config));
        } else {
          const pool = [...structureLabels.entries()]
            .filter(([id]) => id !== obj.id)
            .flatMap(([, labels]) => labels);
          cards.push(...structureCards(page, obj, config, [...new Set(pool)]));
        }
      }
      if (obj.type === 'equation') {
        cards.push(...equationCards(page, obj));
      }
      if (obj.type === 'note' && typeof obj.properties.text === 'string') {
        cards.push(...markdownCards(page, obj.properties.text, obj.id));
      }
    }
  }
  const seen = new Set<string>();
  return cards.filter((card) => {
    if (seen.has(card.id)) return false;
    seen.add(card.id);
    return true;
  });
}

/** Fisher–Yates shuffle on a copy; the input deck is never mutated. */
export function shuffleDeck(cards: QuizCard[], rng: () => number = Math.random): QuizCard[] {
  const out = [...cards];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.max(0, Math.floor(rng() * (i + 1))));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/* ---------------- answer matching ---------------- */

/**
 * Lenient answer comparison form: trimmed, whitespace-collapsed,
 * lowercased, edge punctuation stripped, German umlauts expanded
 * (ä→ae, ö→oe, ü→ue, ß→ss) and other diacritics removed (NFD), so
 * "Mädchen", "maedchen" and " Maedchen. " all match.
 */
export function normalizeAnswerText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}]+$/u, '')
    .trim();
}

/**
 * Does typed input match the answer? Normalized equality; the stored
 * answer may list alternatives separated by `|` or `/`
 * (e.g. "Danke|Vielen Dank", "er/sie" style pairs).
 */
export function matchAnswer(input: string, answer: string): boolean {
  const given = normalizeAnswerText(input);
  if (!given) return false;
  return answer
    .split(/[|/]/)
    .map((alternative) => normalizeAnswerText(alternative))
    .filter(Boolean)
    .includes(given);
}

/* ---------------- spaced repetition ---------------- */

export type SrsGrade = 'again' | 'hard' | 'good' | 'easy';
export type SrsStateName = 'new' | 'learning' | 'review' | 'mastered';

export interface SrsRecord {
  state: Exclude<SrsStateName, 'new'>;
  /**
   * Next ladder rung a `good` grade will earn (0-based). A new card has
   * no record; its first `good` earns ladder[0] and leaves step 1.
   */
  step: number;
  /** Interval the last grade scheduled, in days (0 after `again`). */
  intervalDays: number;
  /** Epoch ms when the card is due again. */
  dueAt: number;
  /** Total grades given. */
  reps: number;
  /** Times graded `again`. */
  lapses: number;
  lastGrade?: SrsGrade;
  updatedAt: number;
}

export const DEFAULT_SRS_LADDER: number[] = [1, 3, 7, 14, 30];
export const SRS_STORE_KEY = 'ves.quizSrs.v1';
export const SRS_LADDER_KEY = 'ves.quizSrsLadder.v1';

const DAY_MS = 24 * 60 * 60 * 1000;
const AGAIN_DELAY_MS = 10 * 60 * 1000;

/** Valid ladder: 1–8 strictly ascending positive integers, else default. */
export function normalizeSrsLadder(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 8) {
    return [...DEFAULT_SRS_LADDER];
  }
  const ladder: number[] = [];
  for (const entry of raw) {
    const value = Number(entry);
    if (!Number.isInteger(value) || value <= 0) return [...DEFAULT_SRS_LADDER];
    if (ladder.length > 0 && value <= ladder[ladder.length - 1]) {
      return [...DEFAULT_SRS_LADDER];
    }
    ladder.push(value);
  }
  return ladder;
}

/**
 * Grade a card and schedule its next review.
 * - again: back to step 0, learning, due in 10 minutes, lapses + 1.
 * - hard:  step unchanged; interval = half the current interval
 *   (the rung about to be earned for a new card), at least 1 day.
 * - good:  earns ladder[step], step advances one rung (capped).
 * - easy:  earns the rung after next (skips one), step advances two.
 * State is `mastered` once the earned interval reaches the top of the
 * ladder (30 days on the default ladder), `review` for other earned
 * intervals, `learning` while still on the first rung / after `again`.
 */
export function gradeSrs(
  prev: SrsRecord | undefined,
  grade: SrsGrade,
  now: number,
  ladder: number[] = DEFAULT_SRS_LADDER,
): SrsRecord {
  const rungs = normalizeSrsLadder(ladder);
  const last = rungs.length - 1;
  const step = Math.min(Math.max(prev?.step ?? 0, 0), last);
  const base: SrsRecord = {
    state: 'learning',
    step,
    intervalDays: prev?.intervalDays ?? 0,
    dueAt: now,
    reps: (prev?.reps ?? 0) + 1,
    lapses: prev?.lapses ?? 0,
    lastGrade: grade,
    updatedAt: now,
  };
  const masteredAt = Math.min(30, rungs[last]);
  const earned = (intervalDays: number, nextStep: number): SrsRecord => ({
    ...base,
    step: Math.min(nextStep, last),
    intervalDays,
    dueAt: now + intervalDays * DAY_MS,
    state:
      intervalDays >= masteredAt ? 'mastered' : intervalDays > rungs[0] || nextStep > 1 ? 'review' : 'learning',
  });
  switch (grade) {
    case 'again':
      return {
        ...base,
        state: 'learning',
        step: 0,
        intervalDays: 0,
        dueAt: now + AGAIN_DELAY_MS,
        lapses: base.lapses + 1,
      };
    case 'hard': {
      const current = prev && prev.intervalDays > 0 ? prev.intervalDays : rungs[step];
      const intervalDays = Math.max(1, Math.round(current / 2));
      return { ...earned(intervalDays, step), step };
    }
    case 'good':
      return earned(rungs[step], step + 1);
    case 'easy':
      return earned(rungs[Math.min(step + 1, last)], step + 2);
  }
}

/** New cards (no record) are always due. */
export function isDue(record: SrsRecord | undefined, now: number): boolean {
  return !record || record.dueAt <= now;
}

export function srsStateName(record: SrsRecord | undefined): SrsStateName {
  return record?.state ?? 'new';
}

export const srsKey = (projectId: string, cardId: string): string =>
  `${projectId}:${cardId}`;

function storage(): Storage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

const SRS_STATES = new Set(['learning', 'review', 'mastered']);
const SRS_GRADES = new Set(['again', 'hard', 'good', 'easy']);

function validSrsRecord(raw: unknown): SrsRecord | undefined {
  if (!isRecord(raw)) return undefined;
  const num = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
  const step = num(raw.step);
  const intervalDays = num(raw.intervalDays);
  const dueAt = num(raw.dueAt);
  const reps = num(raw.reps);
  const lapses = num(raw.lapses);
  const updatedAt = num(raw.updatedAt);
  if (
    typeof raw.state !== 'string' ||
    !SRS_STATES.has(raw.state) ||
    step === undefined ||
    intervalDays === undefined ||
    dueAt === undefined ||
    reps === undefined ||
    lapses === undefined ||
    updatedAt === undefined
  ) {
    return undefined;
  }
  return {
    state: raw.state as SrsRecord['state'],
    step: Math.floor(step),
    intervalDays,
    dueAt,
    reps: Math.floor(reps),
    lapses: Math.floor(lapses),
    ...(typeof raw.lastGrade === 'string' && SRS_GRADES.has(raw.lastGrade)
      ? { lastGrade: raw.lastGrade as SrsGrade }
      : {}),
    updatedAt,
  };
}

/** All SRS records, keyed by srsKey(projectId, cardId). Never throws. */
export function loadSrsStore(): Record<string, SrsRecord> {
  try {
    const raw = storage()?.getItem(SRS_STORE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const store: Record<string, SrsRecord> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const record = validSrsRecord(value);
      if (record) store[key] = record;
    }
    return store;
  } catch {
    return {};
  }
}

export function saveSrsStore(store: Record<string, SrsRecord>): void {
  try {
    storage()?.setItem(SRS_STORE_KEY, JSON.stringify(store));
  } catch {
    /* storage full/blocked: SRS is best-effort, never break a session */
  }
}

export function loadSrsLadder(): number[] {
  try {
    const raw = storage()?.getItem(SRS_LADDER_KEY);
    if (!raw) return [...DEFAULT_SRS_LADDER];
    return normalizeSrsLadder(JSON.parse(raw) as unknown);
  } catch {
    return [...DEFAULT_SRS_LADDER];
  }
}

/** Persist a validated ladder; returns the ladder actually stored. */
export function saveSrsLadder(ladder: number[]): number[] {
  const valid = normalizeSrsLadder(ladder);
  try {
    storage()?.setItem(SRS_LADDER_KEY, JSON.stringify(valid));
  } catch {
    /* best-effort, see saveSrsStore */
  }
  return valid;
}

/* ---------------- German A1 sample ---------------- */

/**
 * A ready-to-study German A1 quiz project: authored choice / fill-blank /
 * flashcard cards (sein/haben, Akkusativ, articles, modal verbs; German
 * content, Arabic hints/explanations), an “Im Café” toggles structure and
 * a “Tagesablauf” flow that also generate cards, plus a note page whose
 * headings become flashcards. Separate sample — loading it never touches
 * the user's own projects.
 */
export function germanSampleQuizProject(): Project {
  const project = createProject('Deutsch A1 Quiz 🇩🇪');
  project.id = 'project-deutsch-a1-quiz';
  const page = project.pages[0];
  page.id = 'page-deutsch-quiz';
  page.name = 'Quiz: sein, haben & mehr';
  page.background = {
    color: '#10121d',
    pattern: 'dots',
    patternColor: 'rgba(148, 163, 255, 0.20)',
    gradient: { from: '#171d38', to: '#0c0f1e', angle: 135 },
  };

  const title = createObject('text', { x: 60, y: 30 }, {
    id: 'quiz-title',
    size: { width: 720, height: 56 },
    properties: {
      text: 'Deutsch A1 Quiz 🇩🇪 — اختبر نفسك',
      fontSize: 34,
      color: '#f4f4f8',
    },
  });

  const authored: Array<{
    id: string;
    type: 'text' | 'shape';
    fill?: string;
    quiz: QuizConfig;
  }> = [
    {
      id: 'quiz-sein-ich', type: 'shape', fill: '#4f6df5',
      quiz: {
        question: 'Ich ___ müde.', kind: 'choice',
        choices: ['bin', 'bist', 'ist'], answer: 'bin',
        hint: 'مع ich نستخدم صيغة خاصة من sein.',
        explanation: 'ich bin — مع الضمير ich يأتي الفعل sein بصيغة bin.',
      },
    },
    {
      id: 'quiz-haben-du', type: 'text',
      quiz: {
        question: 'Du ___ Zeit.', kind: 'fill-blank', answer: 'hast',
        hint: 'صرّف haben مع du.',
        explanation: 'du hast — مع du ينتهي الفعل haben بـ st: du hast.',
      },
    },
    {
      id: 'quiz-akkusativ-mann', type: 'shape', fill: '#7c5cff',
      quiz: {
        question: 'Ich sehe ___ Mann.', kind: 'choice',
        choices: ['der', 'den', 'dem'], answer: 'den',
        hint: 'Mann مذكر، وهو مفعول به هنا (Akkusativ).',
        explanation: 'في حالة Akkusativ يتحول der إلى den للمذكر: Ich sehe den Mann.',
      },
    },
    {
      id: 'quiz-akkusativ-ihn', type: 'text',
      quiz: {
        question: 'Kennst du ___? (er)', kind: 'fill-blank', answer: 'ihn',
        hint: 'ضمير er في حالة Akkusativ.',
        explanation: 'er تصبح ihn في Akkusativ: Kennst du ihn?',
      },
    },
    {
      id: 'quiz-artikel-buch', type: 'shape', fill: '#0ea47a',
      quiz: {
        question: '___ Buch ist neu.', kind: 'choice',
        choices: ['der', 'die', 'das'], answer: 'das',
        hint: 'كلمة Buch محايدة (Neutrum).',
        explanation: 'das Buch — الكتب المحايدة تأخذ das.',
      },
    },
    {
      id: 'quiz-artikel-frau', type: 'text',
      quiz: {
        question: '___ Frau arbeitet hier.', kind: 'choice',
        choices: ['der', 'die', 'das'], answer: 'die',
        hint: 'Frau مؤنثة (Femininum).',
        explanation: 'die Frau — المؤنث يأخذ die.',
      },
    },
    {
      id: 'quiz-modal-moechten', type: 'shape', fill: '#f59e0b',
      quiz: {
        question: 'Ich ___ Deutsch lernen. (möchten)', kind: 'fill-blank',
        answer: 'möchte',
        hint: 'مع ich لا نضيف نهاية للفعل möchten.',
        explanation: 'ich möchte — الفعل möchten مع ich وer/sie بدون نهاية.',
      },
    },
    {
      id: 'quiz-modal-muss', type: 'text',
      quiz: {
        question: 'Er ___ heute arbeiten.', kind: 'choice',
        choices: ['muss', 'musst', 'müssen'], answer: 'muss',
        hint: 'صرّف müssen مع er.',
        explanation: 'er muss — مع er/sie/es نستخدم muss.',
      },
    },
    {
      id: 'quiz-danke', type: 'shape', fill: '#ff6b7a',
      quiz: {
        question: 'Wie sagt man „شكرًا“ auf Deutsch?', kind: 'flashcard',
        answer: 'Danke / Vielen Dank',
        hint: 'كلمة قصيرة تبدأ بحرف D.',
        explanation: 'Danke يعني شكرًا، وVielen Dank يعني شكرًا جزيلًا.',
      },
    },
    {
      id: 'quiz-sein-wir', type: 'text',
      quiz: {
        question: 'Wir ___ Studenten.', kind: 'fill-blank', answer: 'sind',
        hint: 'صرّف sein مع wir.',
        explanation: 'wir sind — مع wir نستخدم sind.',
      },
    },
    {
      id: 'quiz-haben-ihr', type: 'shape', fill: '#22b8cf',
      quiz: {
        question: 'Ihr ___ einen Hund.', kind: 'choice',
        choices: ['habe', 'habt', 'hat'], answer: 'habt',
        hint: 'مع ihr ينتهي الفعل غالبًا بـ t.',
        explanation: 'ihr habt — مع ihr ينتهي haben بـ t: ihr habt.',
      },
    },
    {
      id: 'quiz-modal-kannst', type: 'text',
      quiz: {
        question: '___ du mir helfen? (können)', kind: 'fill-blank',
        answer: 'Kannst',
        hint: 'في السؤال يأتي الفعل أولًا، مصرّفًا مع du.',
        explanation: 'Kannst du mir helfen? — الفعل können مع du يصبح kannst.',
      },
    },
  ];

  const cardObjects = authored.map((entry, i) => {
    const x = 60 + (i % 3) * 340;
    const y = 120 + Math.floor(i / 3) * 150;
    return createObject(entry.type, { x, y }, {
      id: entry.id,
      size: { width: 300, height: 110 },
      properties: {
        text: entry.quiz.question,
        fontSize: 20,
        color: entry.type === 'shape' ? '#ffffff' : '#f4f4f8',
        ...(entry.fill ? { fill: entry.fill } : {}),
        ...(entry.type === 'shape' ? { shape: 'rect' as const } : {}),
        quiz: entry.quiz,
      },
    });
  });

  const cafe = createObject('structure', { x: 60, y: 760 }, {
    id: 'quiz-cafe',
    size: { width: 520, height: 380 },
    properties: {
      text: 'Im Café',
      fontSize: 16,
      color: '#f4f4f8',
      structure: {
        kind: 'toggles',
        title: 'Im Café',
        reveal: { mode: 'click-steps', effect: 'pop' },
        items: [
          {
            id: 'cafe-kaffee', label: 'Wie bestellst du einen Kaffee?',
            color: '#f59e0b', contentType: 'explanation',
            content: 'Ich hätte gern einen Kaffee, bitte. — أود قهوة من فضلك.',
          },
          {
            id: 'cafe-rechnung', label: 'Wie verlangst du die Rechnung?',
            color: '#4f6df5', contentType: 'explanation',
            content: 'Die Rechnung, bitte. — الحساب من فضلك.',
          },
          {
            id: 'cafe-wasser', label: 'Wie fragst du nach Wasser?',
            color: '#22b8cf', contentType: 'explanation',
            content: 'Ein Glas Wasser, bitte. — كوب ماء من فضلك.',
          },
          {
            id: 'cafe-bezahlen', label: 'Wie sagst du „أريد أن أدفع“?',
            color: '#0ea47a', contentType: 'explanation',
            content: 'Ich möchte bezahlen. — أريد أن أدفع.',
          },
        ],
      },
    },
  });

  const tagesablauf = createObject('structure', { x: 640, y: 760 }, {
    id: 'quiz-tagesablauf',
    size: { width: 680, height: 240 },
    properties: {
      text: 'Mein Tagesablauf',
      fontSize: 16,
      color: '#f4f4f8',
      structure: {
        kind: 'flow',
        title: 'Mein Tagesablauf',
        options: { direction: 'horizontal', variant: 'chevron' },
        reveal: { mode: 'stagger', staggerMs: 250, effect: 'fade' },
        items: [
          'aufstehen',
          'frühstücken',
          'zur Arbeit gehen',
          'zu Mittag essen',
          'nach Hause kommen',
          'schlafen gehen',
        ].map((label, i) => ({ id: `tag-${i + 1}`, label })),
      },
    },
  });

  page.objects = [title, ...cardObjects, cafe, tagesablauf];
  page.steps = [
    {
      id: 'quiz-step-cards',
      title: 'Die Quizkarten',
      objectIds: [title.id, ...cardObjects.map((o) => o.id)],
      note: 'Zwölf Karten: sein/haben, Akkusativ, Artikel und Modalverben. Dann 🎓 Quiz öffnen!',
    },
    {
      id: 'quiz-step-cafe',
      title: 'Im Café + Tagesablauf',
      objectIds: [cafe.id, tagesablauf.id],
      note: 'Die Toggles und der Ablauf werden auch zu Quizkarten.',
    },
  ];

  const notePage = createPage('Merkblatt', null, {
    kind: 'document',
    markdown: [
      '## Grammatik: sein und haben',
      '',
      'Das Verb **sein** bedeutet „يكون“ und **haben** bedeutet „يملك / عنده“. Ich bin, du bist, er ist — ich habe, du hast, er hat.',
      '',
      '- wir sind / wir haben',
      '- ihr seid / ihr habt',
      '',
      '**der Akkusativ**: حالة المفعول به — der wird zu den, ein wird zu einen.',
      '',
      '## Der Akkusativ',
      '',
      'Nach Verben wie sehen, kaufen und haben steht das Objekt im Akkusativ: Ich sehe den Mann, ich kaufe einen Apfel, sie hat einen Hund.',
      '',
      '**das Modalverb**: فعل مساعد مثل können وmüssen وmöchten، ويأتي الفعل الأساسي في نهاية الجملة.',
      '',
      '## Modalverben',
      '',
      'Modalverben stehen auf Position 2 und der Infinitiv steht am Satzende: Ich muss heute arbeiten. Kannst du mir helfen?',
      '',
      '**die Satzstellung**: ترتيب الجملة — الفعل دائمًا في المكان الثاني في الجملة الخبرية.',
    ].join('\n'),
  });
  notePage.id = 'page-deutsch-merkblatt';
  project.pages.push(notePage);
  project.activePageId = page.id;
  return project;
}
