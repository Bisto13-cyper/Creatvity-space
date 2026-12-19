/**
 * Event-triggered animations — pure logic, no DOM, Node-testable.
 *
 * A trigger lives on a source object (`properties.triggers`, max 8) and
 * plays a one-off animation on itself or another object on the same page:
 *
 *   { id, event: 'click'|'hover'|'step-enter'|'after-delay', delayMs?,
 *     action: { type: 'animate', targetId?, preset?, keyframes? } }
 *
 * Motion resolution: explicit `keyframes` win over `preset`; when neither
 * is set the target's own motion replays (its keyframes if present, else
 * its preset — the inspector's "use target's keyframes"). Triggered
 * playback is a temporary override (like studio.animate): it wins over the
 * target's resting/ambient motion while it runs, then releases. Ambient
 * 'infinite' repeats are capped to 3 in the override so it always
 * releases; the stored model is never mutated by playback.
 *
 * Presentation click precedence (documented in README/AGENT.md):
 *   click-trigger script  >  portal navigation  >  click animation
 *   trigger  >  advance to next step.
 * Hover/step-enter/after-delay triggers are independent of that chain.
 * Hover fires in presentation only — never while editing.
 */

import {
  defaultAnimation,
  keyframeCount,
  motionOverrideTotalMs,
  normalizeKeyframes,
} from './animation';
import type {
  AnimationPreset,
  AnimationTrigger,
  ObjectAnimation,
  ObjectKeyframes,
  Page,
  StudioObject,
  TriggerEvent,
} from './types';

export const MAX_TRIGGERS_PER_OBJECT = 8;
export const MAX_TRIGGER_DELAY_MS = 60_000;
/** Ambient repeats in a triggered override are capped so it releases. */
export const TRIGGER_REPEAT_CAP = 3;

export const TRIGGER_EVENTS: Array<{ value: TriggerEvent; label: string; hint: string }> = [
  { value: 'click', label: 'Click', hint: 'Clicked during presentation (instead of advancing)' },
  { value: 'hover', label: 'Hover', hint: 'Pointer enters it during presentation' },
  { value: 'step-enter', label: 'Step enter', hint: 'Revealed by a story step' },
  { value: 'after-delay', label: 'After delay', hint: 'A delay after it is revealed' },
];

const EVENT_SET = new Set<string>(TRIGGER_EVENTS.map((e) => e.value));
const PRESET_SET = new Set<string>([
  'fade-in',
  'slide-in',
  'pop',
  'pulse',
  'float',
  'spin',
  'draw-on',
]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function makeTriggerId(): string {
  return `trigger-${Math.random().toString(36).slice(2, 9)}`;
}

export interface NormalizeTriggersOptions {
  /**
   * When given, triggers whose targetId is not in this set (same-page
   * object ids) are dropped as dangling. Omit to keep targets unchecked
   * (shape-only validation).
   */
  validTargetIds?: ReadonlySet<string>;
  /** Source object id: an explicit self-target is canonicalized to absent. */
  selfId?: string;
  warnings?: string[];
  label?: string;
}

/**
 * Sanitize untrusted trigger data (import). Invalid entries are dropped
 * with warnings; the list is capped; duplicate ids are renamed. Returns
 * undefined when nothing usable remains.
 */
export function normalizeTriggers(
  raw: unknown,
  opts: NormalizeTriggersOptions = {},
): AnimationTrigger[] | undefined {
  const { validTargetIds, selfId, warnings, label = 'triggers' } = opts;
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    warnings?.push(`Ignored invalid ${label}; expected an array of triggers.`);
    return undefined;
  }
  const out: AnimationTrigger[] = [];
  const seenIds = new Set<string>();
  raw.forEach((entry, i) => {
    const at = `${label}[${i}]`;
    if (!isRecord(entry)) {
      warnings?.push(`Dropped ${at}; a trigger must be an object.`);
      return;
    }
    if (typeof entry.event !== 'string' || !EVENT_SET.has(entry.event)) {
      warnings?.push(
        `Dropped ${at}; event must be one of: ${[...EVENT_SET].join(', ')}.`,
      );
      return;
    }
    const actionRaw = entry.action;
    if (!isRecord(actionRaw) || actionRaw.type !== 'animate') {
      warnings?.push(`Dropped ${at}; action must be {type: 'animate', …}.`);
      return;
    }
    let targetId: string | undefined;
    if (actionRaw.targetId !== undefined && actionRaw.targetId !== null) {
      if (typeof actionRaw.targetId !== 'string' || !actionRaw.targetId) {
        warnings?.push(`Dropped ${at}; action.targetId must be an object id string.`);
        return;
      }
      targetId = actionRaw.targetId;
      if (selfId && targetId === selfId) targetId = undefined;
      else if (validTargetIds && !validTargetIds.has(targetId)) {
        warnings?.push(
          `Dropped ${at}; it targeted missing object “${targetId}” (targets must be on the same page).`,
        );
        return;
      }
    }
    let preset: AnimationPreset | undefined;
    if (actionRaw.preset !== undefined && actionRaw.preset !== null) {
      if (typeof actionRaw.preset !== 'string' || !PRESET_SET.has(actionRaw.preset)) {
        warnings?.push(`Dropped ${at}; unknown animation preset “${String(actionRaw.preset)}”.`);
        return;
      }
      preset = actionRaw.preset as AnimationPreset;
    }
    let keyframes: ObjectKeyframes | undefined;
    if (actionRaw.keyframes !== undefined && actionRaw.keyframes !== null) {
      keyframes = normalizeKeyframes(actionRaw.keyframes);
      if (!keyframes) {
        warnings?.push(`Dropped ${at}; its keyframes were invalid/empty.`);
        return;
      }
      if (preset) {
        warnings?.push(`${at} had both preset and keyframes; keyframes win, preset dropped.`);
        preset = undefined;
      }
    }
    let delayMs: number | undefined;
    if (entry.delayMs !== undefined && entry.delayMs !== null) {
      const n = Number(entry.delayMs);
      if (!Number.isFinite(n)) {
        warnings?.push(`Dropped ${at}; delayMs must be a finite number.`);
        return;
      }
      delayMs = Math.round(Math.min(MAX_TRIGGER_DELAY_MS, Math.max(0, n)));
      if (delayMs === 0) delayMs = undefined;
    }
    let id = typeof entry.id === 'string' && entry.id ? entry.id : `trigger-${i + 1}`;
    if (seenIds.has(id)) {
      let suffix = 2;
      while (seenIds.has(`${id}-${suffix}`)) suffix += 1;
      warnings?.push(`Duplicate trigger id “${id}” in ${label} renamed to “${id}-${suffix}”.`);
      id = `${id}-${suffix}`;
    }
    seenIds.add(id);
    out.push({
      id,
      event: entry.event as TriggerEvent,
      ...(delayMs !== undefined ? { delayMs } : {}),
      action: {
        type: 'animate',
        ...(targetId ? { targetId } : {}),
        ...(preset ? { preset } : {}),
        ...(keyframes ? { keyframes } : {}),
      },
    });
  });
  if (out.length > MAX_TRIGGERS_PER_OBJECT) {
    warnings?.push(
      `${label} had ${out.length} triggers; kept the first ${MAX_TRIGGERS_PER_OBJECT}.`,
    );
    out.length = MAX_TRIGGERS_PER_OBJECT;
  }
  return out.length > 0 ? out : undefined;
}

export function triggersOf(object: StudioObject): AnimationTrigger[] {
  return Array.isArray(object.properties.triggers) ? object.properties.triggers : [];
}

export function triggersForEvent(
  object: StudioObject,
  event: TriggerEvent,
): AnimationTrigger[] {
  return triggersOf(object).filter((t) => t.event === event);
}

export interface ResolvedTriggerMotion {
  trigger: AnimationTrigger;
  sourceId: string;
  target: StudioObject;
  /** Finite override motion (delay folded in, infinite capped). */
  animation: ObjectAnimation | ObjectKeyframes;
  totalMs: number;
}

function finiteOverride(
  motion: ObjectAnimation | ObjectKeyframes,
  extraDelayMs: number,
): ObjectAnimation | ObjectKeyframes {
  if ('preset' in motion) {
    return {
      ...motion,
      delayMs: Math.min(MAX_TRIGGER_DELAY_MS, motion.delayMs + extraDelayMs),
      repeat: motion.repeat === 'infinite' ? TRIGGER_REPEAT_CAP : motion.repeat,
    };
  }
  const clone = JSON.parse(JSON.stringify(motion)) as ObjectKeyframes;
  const delayMs = Math.min(MAX_TRIGGER_DELAY_MS, (clone.delayMs ?? 0) + extraDelayMs);
  if (delayMs > 0) clone.delayMs = delayMs;
  else delete clone.delayMs;
  if (clone.repeat === 'infinite') clone.repeat = TRIGGER_REPEAT_CAP;
  return clone;
}

/**
 * Resolve one trigger to the motion it would play right now, or null when
 * it cannot play (target missing from the page, or "use target's motion"
 * on a target that has none).
 */
export function resolveTriggerMotion(
  trigger: AnimationTrigger,
  source: StudioObject,
  page: Page,
): ResolvedTriggerMotion | null {
  const targetId = trigger.action.targetId ?? source.id;
  const target = page.objects.find((o) => o.id === targetId);
  if (!target) return null;
  const delayMs = trigger.delayMs ?? 0;
  let motion: ObjectAnimation | ObjectKeyframes | undefined;
  if (trigger.action.keyframes && keyframeCount(trigger.action.keyframes) > 0) {
    motion = trigger.action.keyframes;
  } else if (trigger.action.preset) {
    motion = defaultAnimation(trigger.action.preset);
  } else if (keyframeCount(target.properties.keyframes) > 0) {
    motion = target.properties.keyframes;
  } else if (target.properties.animation) {
    motion = target.properties.animation;
  }
  if (!motion) return null;
  const animation = finiteOverride(motion, delayMs);
  return {
    trigger,
    sourceId: source.id,
    target,
    animation,
    totalMs: motionOverrideTotalMs(animation),
  };
}

/** All playable motions for one event on one source object. */
export function resolveEventTriggers(
  source: StudioObject,
  page: Page,
  event: TriggerEvent,
): ResolvedTriggerMotion[] {
  return triggersForEvent(source, event)
    .map((t) => resolveTriggerMotion(t, source, page))
    .filter((r): r is ResolvedTriggerMotion => r !== null);
}

export type PresentationClickAction = 'code' | 'portal' | 'equation' | 'trigger' | 'advance';

/**
 * What clicking this object does in presentation mode. Precedence:
 * slider track (captures its own events, never reaches here) >
 * click-trigger script > portal navigation > equation state advance
 * (a multi-state equation not yet on its last state) > click animation
 * trigger > advance. A click trigger only claims the click when it can actually
 * play (target exists and has/resolves motion) — otherwise the click
 * falls through so the story never feels stuck.
 */
export function resolvePresentationClick(
  object: StudioObject,
  page: Page,
  portalTargetExists: boolean,
  equationCanAdvance = false,
): PresentationClickAction {
  const clickCode =
    object.properties.codeTrigger === 'click' &&
    typeof object.properties.code === 'string' &&
    object.properties.code.trim().length > 0;
  if (clickCode) return 'code';
  if (object.type === 'container' && object.properties.linkedPageId && portalTargetExists) {
    return 'portal';
  }
  if (object.type === 'equation' && equationCanAdvance) return 'equation';
  if (resolveEventTriggers(object, page, 'click').length > 0) return 'trigger';
  return 'advance';
}

/**
 * Remove triggers pointing at deleted objects from the survivors.
 * Returns the original array when nothing changed.
 */
export function pruneDanglingTriggers(
  objects: StudioObject[],
  deletedIds: ReadonlySet<string>,
): StudioObject[] {
  if (deletedIds.size === 0) return objects;
  let changed = false;
  const next = objects.map((o) => {
    const triggers = triggersOf(o);
    if (triggers.length === 0) return o;
    const kept = triggers.filter(
      (t) => !t.action.targetId || !deletedIds.has(t.action.targetId),
    );
    if (kept.length === triggers.length) return o;
    changed = true;
    const properties = { ...o.properties };
    if (kept.length > 0) properties.triggers = kept;
    else delete properties.triggers;
    return { ...o, properties };
  });
  return changed ? next : objects;
}

/**
 * Remap a duplicated object's triggers: fresh trigger ids, and targets
 * inside the duplicated set point at the copies (targets outside keep
 * pointing at the originals; self stays self via absent targetId).
 */
export function remapDuplicatedTriggers(
  object: StudioObject,
  idMap: ReadonlyMap<string, string>,
): StudioObject {
  const triggers = triggersOf(object);
  if (triggers.length === 0) return object;
  return {
    ...object,
    properties: {
      ...object.properties,
      triggers: triggers.map((t) => ({
        ...t,
        id: makeTriggerId(),
        action: {
          ...t.action,
          ...(t.action.targetId
            ? { targetId: idMap.get(t.action.targetId) ?? t.action.targetId }
            : {}),
        },
      })),
    },
  };
}

/** Short human summary for inspector rows / tooltips. */
export function describeTrigger(
  trigger: AnimationTrigger,
  source: StudioObject,
  page: Page,
): string {
  const eventLabel =
    TRIGGER_EVENTS.find((e) => e.value === trigger.event)?.label ?? trigger.event;
  const targetId = trigger.action.targetId ?? source.id;
  const target = page.objects.find((o) => o.id === targetId);
  const targetLabel =
    targetId === source.id
      ? 'itself'
      : target
        ? `“${(target.properties.text ?? '').split('\n')[0].slice(0, 24) || target.type}”`
        : '(missing target)';
  const motion = trigger.action.keyframes
    ? 'custom keyframes'
    : trigger.action.preset
      ? `${trigger.action.preset} preset`
      : "target's own motion";
  const delay = trigger.delayMs ? ` after ${trigger.delayMs}ms` : '';
  return `${eventLabel}${delay} → ${motion} on ${targetLabel}`;
}
