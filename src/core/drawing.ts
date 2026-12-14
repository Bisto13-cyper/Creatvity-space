import type { Vec2 } from './types';

/**
 * Freehand stroke helpers.
 *
 * Model: a drawing object's `properties.points` are stored relative to the
 * object's bounding-box top-left (position), in workspace units at creation
 * time. Rendering uses an SVG viewBox of the object's size with
 * preserveAspectRatio="none", so resizing the object scales the stroke.
 */

/** Drop points closer than `minDistance` to the last kept point. */
export function thinPoints(points: Vec2[], minDistance: number): Vec2[] {
  if (points.length <= 2) return [...points];
  const out: Vec2[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const last = out[out.length - 1];
    if (Math.hypot(points[i].x - last.x, points[i].y - last.y) >= minDistance) {
      out.push(points[i]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Total polyline length, for rejecting accidental clicks. */
export function strokeLength(points: Vec2[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

/** Smooth SVG path through points (quadratic curves via midpoints). */
export function strokePath(points: Vec2[]): string {
  if (points.length === 0) return '';
  const r = (n: number) => Math.round(n * 10) / 10;
  if (points.length === 1) {
    const p = points[0];
    return `M ${r(p.x)} ${r(p.y)} L ${r(p.x + 0.1)} ${r(p.y)}`;
  }
  let d = `M ${r(points[0].x)} ${r(points[0].y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mid = {
      x: (points[i].x + points[i + 1].x) / 2,
      y: (points[i].y + points[i + 1].y) / 2,
    };
    d += ` Q ${r(points[i].x)} ${r(points[i].y)} ${r(mid.x)} ${r(mid.y)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${r(last.x)} ${r(last.y)}`;
  return d;
}
