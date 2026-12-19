import type {
  StructureConfig,
  StructureItem,
  StructureReveal,
  StructureRevealEffect,
  StructureRevealMode,
} from './types';

/**
 * Structure item step-reveal (presentation). Pure logic, no DOM/React:
 * - reveal config normalization (shared by import/code/builder; the
 *   backend mirrors it in backend/app/objects.py)
 * - the ordered list of reveal "units" per kind (title/center first, then
 *   items in the kind's reading order, arrows after their endpoints,
 *   children after their parent)
 * - stagger / click-step sampling: unit key -> 0..1 progress
 * - the presentation sub-step state machine (click-steps queue)
 *
 * Defaults: absent reveal = 'all' (existing structures never change
 * behavior); structures created in the builder default to stagger 250ms.
 */

export const REVEAL_MODES: StructureRevealMode[] = ['all', 'stagger', 'click-steps'];
export const REVEAL_EFFECTS: StructureRevealEffect[] = ['fade', 'pop', 'slide', 'draw'];
export const DEFAULT_STAGGER_MS = 250;
export const MAX_STAGGER_MS = 5000;
/** Per-item entrance duration once its turn comes. */
export const REVEAL_ITEM_MS = 450;

export const DEFAULT_NEW_STRUCTURE_REVEAL: StructureReveal = {
  mode: 'stagger',
  staggerMs: DEFAULT_STAGGER_MS,
  effect: 'fade',
};

/**
 * Normalize an untrusted reveal config. Absent/invalid-mode -> undefined
 * (meaning 'all'); numeric fields clamp; unknown fields drop. Repairs
 * are reported via `warnings` when provided.
 */
export function normalizeReveal(
  raw: unknown,
  warnings?: string[],
  label = 'structure',
): StructureReveal | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warnings?.push(`${label}: reveal was not an object; items will show all at once.`);
    return undefined;
  }
  const r = raw as Record<string, unknown>;
  if (!REVEAL_MODES.includes(r.mode as StructureRevealMode)) {
    warnings?.push(
      `${label}: unknown reveal mode “${String(r.mode)}”; items will show all at once.`,
    );
    return undefined;
  }
  const mode = r.mode as StructureRevealMode;
  if (mode === 'all') return { mode };
  const out: StructureReveal = { mode };
  const stagger = Number(r.staggerMs);
  out.staggerMs = Number.isFinite(stagger)
    ? Math.round(Math.min(MAX_STAGGER_MS, Math.max(0, stagger)))
    : DEFAULT_STAGGER_MS;
  if (REVEAL_EFFECTS.includes(r.effect as StructureRevealEffect)) {
    out.effect = r.effect as StructureRevealEffect;
  } else {
    if (r.effect !== undefined) {
      warnings?.push(`${label}: unknown reveal effect “${String(r.effect)}”; using fade.`);
    }
    out.effect = 'fade';
  }
  if (r.order === 'reverse') out.order = 'reverse';
  else if (r.order !== undefined && r.order !== 'forward') {
    warnings?.push(`${label}: unknown reveal order “${String(r.order)}”; using forward.`);
  }
  return out;
}

/** Effective reveal for a config (absent = all-at-once). */
export function revealOf(config: StructureConfig): Required<StructureReveal> {
  const r = config.reveal;
  return {
    mode: r?.mode ?? 'all',
    staggerMs: r?.staggerMs ?? DEFAULT_STAGGER_MS,
    effect: r?.effect ?? 'fade',
    order: r?.order ?? 'forward',
  };
}

/* ---------------- reveal units ---------------- */

/**
 * Unit keys the renderer tags elements with:
 *  'title' | 'center' | 'line' | 'vs' | 'overlap'
 *  `item:<id>`            an item block
 *  `label:<id>`           venn label (after all circles)
 *  `child:<id>:<index>`   a child row/card/chip/trait
 *  `arrow:<index>`        connector from item index to the next
 */
export type RevealUnit = string;
export const itemUnit = (id: string) => `item:${id}`;
export const labelUnit = (id: string) => `label:${id}`;
export const childUnit = (id: string, index: number) => `child:${id}:${index}`;
export const arrowUnit = (index: number) => `arrow:${index}`;

const childrenOf = (it: StructureItem): RevealUnit[] =>
  (it.children ?? []).map((_, j) => childUnit(it.id, j));

/**
 * Ordered reveal units for a structure. Title first, then the kind's
 * reading order:
 *  cycle around the ring (arrow after each node, closing arrow last)
 *  flow/timeline/staircase in item order (arrows between)
 *  pyramid bottom→top (items are stored top→bottom), funnel top→bottom
 *  radial center → branch → its chips → next branch
 *  nested outer→core; toggles title bars in order
 *  comparison/kanban/matrix column header → its rows/cards/points
 *    (VS badge last)
 *  venn circles → labels+traits → overlap badge
 * reveal.order 'reverse' flips everything after the title/center/line.
 */
export function revealUnits(config: StructureConfig): RevealUnit[] {
  const { kind, items } = config;
  const showTitle = config.options?.showTitle !== false && config.title.trim().length > 0;
  const head: RevealUnit[] = showTitle ? ['title'] : [];
  let rest: RevealUnit[] = [];
  switch (kind) {
    case 'cycle':
      head.push('center');
      items.forEach((it, i) => rest.push(itemUnit(it.id), arrowUnit(i)));
      break;
    case 'radial':
      head.push('center');
      for (const it of items) {
        rest.push(arrowUnit(items.indexOf(it)), itemUnit(it.id), ...childrenOf(it));
      }
      break;
    case 'flow':
      items.forEach((it, i) => {
        rest.push(itemUnit(it.id));
        if (i < items.length - 1) rest.push(arrowUnit(i));
      });
      break;
    case 'pyramid':
      // Stored top→bottom; build the story from the base up.
      rest = [...items].reverse().map((it) => itemUnit(it.id));
      break;
    case 'timeline':
      head.push('line');
      rest = items.map((it) => itemUnit(it.id));
      break;
    case 'venn':
      rest = [
        ...items.map((it) => itemUnit(it.id)),
        ...items.flatMap((it) => [labelUnit(it.id), ...childrenOf(it)]),
        'overlap',
      ];
      break;
    case 'comparison':
    case 'kanban':
    case 'matrix':
      for (const it of items) rest.push(itemUnit(it.id), ...childrenOf(it));
      if (kind === 'comparison' && items.length === 2) rest.push('vs');
      break;
    default:
      // funnel (top→bottom), nested (outer→core), toggles, staircase.
      rest = items.map((it) => itemUnit(it.id));
  }
  if (revealOf(config).order === 'reverse') rest.reverse();
  return [...head, ...rest];
}

export function revealUnitCount(config: StructureConfig): number {
  return revealUnits(config).length;
}

/* ---------------- sampling ---------------- */

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
/** Ease-out cubic; pop overshoots in the renderer via scale mapping. */
const easeOut = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);

export type RevealProgress = ReadonlyMap<RevealUnit, number>;

/**
 * Stagger sampling: unit i starts at i*staggerMs and eases in over
 * REVEAL_ITEM_MS. elapsedMs is time since the structure was revealed.
 */
export function sampleStaggerReveal(
  config: StructureConfig,
  elapsedMs: number,
): RevealProgress {
  const { staggerMs } = revealOf(config);
  const units = revealUnits(config);
  const out = new Map<RevealUnit, number>();
  units.forEach((unit, i) => {
    out.set(unit, easeOut((elapsedMs - i * staggerMs) / REVEAL_ITEM_MS));
  });
  return out;
}

/** Total stagger runtime (last unit fully in). */
export function staggerTotalMs(config: StructureConfig): number {
  const n = revealUnitCount(config);
  return n === 0 ? 0 : (n - 1) * revealOf(config).staggerMs + REVEAL_ITEM_MS;
}

/**
 * Click-steps sampling: the first `count` units are in; the most recent
 * one eases in over REVEAL_ITEM_MS from `elapsedSinceLastMs`. count is
 * clamped to [0, total]. Unrevealing (count decreases) is instant for
 * the removed unit — the new last unit stays fully in.
 */
export function sampleClickReveal(
  config: StructureConfig,
  count: number,
  elapsedSinceLastMs: number,
): RevealProgress {
  const units = revealUnits(config);
  const shown = Math.min(units.length, Math.max(0, Math.floor(count)));
  const out = new Map<RevealUnit, number>();
  units.forEach((unit, i) => {
    if (i < shown - 1) out.set(unit, 1);
    else if (i === shown - 1) out.set(unit, easeOut(elapsedSinceLastMs / REVEAL_ITEM_MS));
    else out.set(unit, 0);
  });
  return out;
}

/** Fully revealed progress (editor, export, jump-to-frame). */
export function fullReveal(config: StructureConfig): RevealProgress {
  return new Map(revealUnits(config).map((u) => [u, 1]));
}

/* ---------------- presentation sub-step state machine ---------------- */

export interface ClickStepEntry {
  objectId: string;
  title: string;
  total: number;
  /**
   * 'structure' (default): count = revealed units. 'equation': count =
   * current state + 1, so the same queue machine drives the equation
   * step transform (forward landing = first state, backward/jump =
   * last state, Prev un-advances one state).
   */
  kind?: 'structure' | 'equation';
}

export interface SubStepState {
  /** Click-step structures entering this frame, in reading order. */
  queue: ClickStepEntry[];
  /** Revealed unit count per object id (starts at 1: title/center). */
  counts: Readonly<Record<string, number>>;
}

/** Units shown before any advance: title/center/first unit only. */
export const INITIAL_REVEALED = 1;

export function initialSubSteps(queue: ClickStepEntry[]): SubStepState {
  const counts: Record<string, number> = {};
  for (const e of queue) counts[e.objectId] = Math.min(INITIAL_REVEALED, e.total);
  return { queue, counts };
}

export function fullSubSteps(queue: ClickStepEntry[]): SubStepState {
  const counts: Record<string, number> = {};
  for (const e of queue) counts[e.objectId] = e.total;
  return { queue, counts };
}

/** First incomplete entry (the one Next will feed), else the last. */
export function activeSubStep(state: SubStepState): ClickStepEntry | null {
  return (
    state.queue.find((e) => (state.counts[e.objectId] ?? 0) < e.total) ??
    state.queue[state.queue.length - 1] ??
    null
  );
}

export function hasSubStepAdvance(state: SubStepState): boolean {
  return state.queue.some((e) => (state.counts[e.objectId] ?? 0) < e.total);
}

export function hasSubStepRetreat(state: SubStepState): boolean {
  return state.queue.some(
    (e) => (state.counts[e.objectId] ?? 0) > Math.min(INITIAL_REVEALED, e.total),
  );
}

/**
 * Advance one sub-step. Returns the object id that gained a unit, or
 * null when the queue is exhausted (caller advances the story frame).
 */
export function advanceSubStep(
  state: SubStepState,
): { state: SubStepState; revealedId: string | null } {
  const active = state.queue.find((e) => (state.counts[e.objectId] ?? 0) < e.total);
  if (!active) return { state, revealedId: null };
  return {
    state: {
      queue: state.queue,
      counts: { ...state.counts, [active.objectId]: (state.counts[active.objectId] ?? 0) + 1 },
    },
    revealedId: active.objectId,
  };
}

/**
 * Retreat one sub-step: unreveals from the last entry that is beyond its
 * initial count. Returns the affected object id, or null when at the
 * floor (caller goes to the previous frame, fully revealed).
 */
export function retreatSubStep(
  state: SubStepState,
): { state: SubStepState; hiddenId: string | null } {
  for (let i = state.queue.length - 1; i >= 0; i -= 1) {
    const e = state.queue[i];
    const count = state.counts[e.objectId] ?? 0;
    if (count > Math.min(INITIAL_REVEALED, e.total)) {
      return {
        state: { queue: state.queue, counts: { ...state.counts, [e.objectId]: count - 1 } },
        hiddenId: e.objectId,
      };
    }
  }
  return { state, hiddenId: null };
}

/** Aggregate progress across the queue, for the presentation bar. */
export function subStepProgress(
  state: SubStepState,
): { shown: number; total: number; active: ClickStepEntry | null } {
  const total = state.queue.reduce((s, e) => s + e.total, 0);
  const shown = state.queue.reduce((s, e) => s + (state.counts[e.objectId] ?? 0), 0);
  return { shown, total, active: activeSubStep(state) };
}
