/**
 * Viewport culling — pure geometry for deciding which objects to mount.
 *
 * On large pages the DOM cost is proportional to mounted objects, not to
 * what's on screen. Culling mounts only objects intersecting the visible
 * world rect (plus a generous margin so panning doesn't pop objects in at
 * the edges), plus an explicit keep-set of objects that must stay mounted
 * for correctness (selection, active drag/resize, connect source,
 * animation playback, search highlight — assembled by the caller).
 *
 * Pages below CULL_THRESHOLD objects skip culling entirely: typical
 * explanation pages see zero behavior change.
 *
 * See docs/KONVA-EVALUATION.md for the measurements behind this.
 */

import type { Connection, StudioObject } from './types';

export interface WorldRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CameraLike {
  /** Screen-space translate in px (matches the editor viewport). */
  x: number;
  y: number;
  scale: number;
}

/** Pages with at most this many objects never cull. */
export const CULL_THRESHOLD = 150;

/**
 * Margin around the visible rect, as a fraction of the visible size on
 * each side. 0.35 = mount objects up to 35% of a screen beyond each edge,
 * so a pan has to travel a third of the screen before anything mounts or
 * unmounts (anti-thrash hysteresis by geometry).
 */
export const CULL_MARGIN_FRACTION = 0.35;

/** Minimum margin in world units, so zoomed-in views still pre-mount. */
export const CULL_MIN_MARGIN_WORLD = 160;

/**
 * Extra world-space padding around each object when testing intersection:
 * covers animation offsets (slide-in travels ~90 units, float ±11, pulse
 * scale), selection outlines, code/portal badges, and drawing stroke
 * overflow, so an object animating into view is already mounted.
 */
export const OBJECT_CULL_PAD = 120;

/** Visible world rect for a camera + canvas size, expanded by the margin. */
export function visibleWorldRect(
  camera: CameraLike,
  viewport: { width: number; height: number },
  marginFraction: number = CULL_MARGIN_FRACTION,
): WorldRect {
  const scale = camera.scale > 0 ? camera.scale : 1;
  const width = viewport.width / scale;
  const height = viewport.height / scale;
  const marginX = Math.max(width * marginFraction, CULL_MIN_MARGIN_WORLD);
  const marginY = Math.max(height * marginFraction, CULL_MIN_MARGIN_WORLD);
  return {
    x: -camera.x / scale - marginX,
    y: -camera.y / scale - marginY,
    width: width + marginX * 2,
    height: height + marginY * 2,
  };
}

/** Axis-aligned rect intersection (touching edges count as intersecting). */
export function rectsIntersect(a: WorldRect, b: WorldRect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

/** Object bounds (position/size are the bounding box, drawings included). */
export function objectRect(obj: StudioObject, pad: number = OBJECT_CULL_PAD): WorldRect {
  return {
    x: obj.position.x - pad,
    y: obj.position.y - pad,
    width: obj.size.width + pad * 2,
    height: obj.size.height + pad * 2,
  };
}

export interface CullOptions {
  /** Ids that must stay mounted regardless of position. */
  keepIds?: ReadonlySet<string>;
  /** Override the page-size threshold (tests). */
  threshold?: number;
}

/**
 * Decide which objects to mount. Returns null when culling is inactive
 * (small page or unknown viewport) meaning "mount everything" — callers
 * treat null as no filtering, preserving exact legacy behavior.
 *
 * Group members are culled individually: a partially visible group mounts
 * its visible members (plus any in keepIds, e.g. the whole selection when
 * the group is selected). Hidden/locked semantics are the caller's job;
 * this only answers "is it near the screen".
 */
export function culledObjectIds(
  objects: readonly StudioObject[],
  camera: CameraLike,
  viewport: { width: number; height: number } | null,
  options: CullOptions = {},
): Set<string> | null {
  const threshold = options.threshold ?? CULL_THRESHOLD;
  if (objects.length <= threshold) return null;
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) return null;
  const rect = visibleWorldRect(camera, viewport);
  const keep = options.keepIds;
  const mounted = new Set<string>();
  for (const obj of objects) {
    if (keep?.has(obj.id) || rectsIntersect(objectRect(obj), rect)) {
      mounted.add(obj.id);
    }
  }
  return mounted;
}

/**
 * Should a connection be mounted? Yes when either endpoint is mounted
 * (the curve may cross the screen toward an off-screen object), or when
 * the endpoints' bounding box (the quadratic curve stays inside it,
 * control point included) intersects the visible rect — a long connection
 * between two off-screen objects can still cross the viewport.
 * `mountedIds === null` means culling inactive: mount everything.
 */
export function connectionMounted(
  connection: Connection,
  from: StudioObject,
  to: StudioObject,
  mountedIds: ReadonlySet<string> | null,
  camera: CameraLike,
  viewport: { width: number; height: number } | null,
): boolean {
  if (mountedIds === null) return true;
  if (mountedIds.has(connection.fromId) || mountedIds.has(connection.toId)) return true;
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) return true;
  const a = { x: from.position.x + from.size.width / 2, y: from.position.y + from.size.height / 2 };
  const b = { x: to.position.x + to.size.width / 2, y: to.position.y + to.size.height / 2 };
  // Quadratic control point used by the renderers: midpoint raised 40.
  const control = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 40 };
  const minX = Math.min(a.x, b.x, control.x);
  const minY = Math.min(a.y, b.y, control.y);
  const bbox: WorldRect = {
    x: minX,
    y: minY,
    width: Math.max(a.x, b.x, control.x) - minX,
    height: Math.max(a.y, b.y, control.y) - minY,
  };
  return rectsIntersect(bbox, visibleWorldRect(camera, viewport));
}
