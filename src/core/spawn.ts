/**
 * Spawn placement for newly added objects (palette, plugin types, image
 * insert/paste). Pure geometry, no DOM: given the rects already on the
 * page, the visible world rect, and the new object's size, pick a
 * position near the preferred center (viewport center, or a drop point)
 * that avoids stacking exactly on top of existing objects.
 *
 * Candidates form a grid over the viewport (plus the exact preferred
 * spot); each is scored by overlap area with existing rects (dominant),
 * overflow outside the viewport, and distance from the preferred center.
 * The best score wins, so on an empty page the object lands dead center,
 * repeated spawns cascade into free space, and on a crowded page the
 * least-overlapping near-center spot is chosen instead of an exact stack.
 */

export interface SpawnRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpawnSize {
  width: number;
  height: number;
}

export interface SpawnOptions {
  /** World point to stay near (default: viewport center). */
  preferredCenter?: { x: number; y: number };
  /** Grid step between candidates, world units (default 28). */
  step?: number;
  /** Keep this much clearance from the viewport edges when possible. */
  margin?: number;
}

function overlapArea(a: SpawnRect, b: SpawnRect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Area of `rect` falling outside `viewport`. */
function overflowArea(rect: SpawnRect, viewport: SpawnRect): number {
  return rect.width * rect.height - overlapArea(rect, viewport);
}

/**
 * Pick a top-left position for a new object of `size`.
 * `existing` are the rects already on the page (any position; only those
 * near the viewport influence the result). `viewport` is the visible
 * world rect. The result is rounded to whole world units.
 */
export function findSpawnPosition(
  existing: SpawnRect[],
  viewport: SpawnRect,
  size: SpawnSize,
  opts: SpawnOptions = {},
): { x: number; y: number } {
  const step = Math.max(8, opts.step ?? 28);
  const margin = opts.margin ?? 12;
  const center = opts.preferredCenter ?? {
    x: viewport.x + viewport.width / 2,
    y: viewport.y + viewport.height / 2,
  };
  const preferred = {
    x: center.x - size.width / 2,
    y: center.y - size.height / 2,
  };

  // Only rects that could overlap a viewport candidate matter; this keeps
  // scoring cheap on huge pages.
  const reach: SpawnRect = {
    x: viewport.x - size.width,
    y: viewport.y - size.height,
    width: viewport.width + size.width * 2,
    height: viewport.height + size.height * 2,
  };
  const nearby = existing.filter((r) => overlapArea(r, reach) > 0);

  const score = (x: number, y: number): number => {
    const rect: SpawnRect = { x, y, width: size.width, height: size.height };
    let overlap = 0;
    for (const other of nearby) overlap += overlapArea(rect, other);
    const overflow = overflowArea(rect, viewport);
    const dx = x + size.width / 2 - center.x;
    const dy = y + size.height / 2 - center.y;
    const dist = Math.hypot(dx, dy);
    // Overlap dominates (exact stacks are the bug being fixed), then
    // staying on screen, then closeness to the preferred center. The
    // distance term is scaled so a fully-free spot a few steps away
    // beats a half-covered spot at the center, but a slightly-overlapping
    // spot near the drop point beats a free spot across the canvas.
    return overlap * 4 + overflow * 2 + dist * step * 0.9;
  };

  let best = preferred;
  let bestScore = score(preferred.x, preferred.y);

  // Candidate top-lefts: grid over the viewport area where the object
  // fits (with margin), anchored on the preferred spot so the cascade
  // steps outward from center rather than from a corner. If the object
  // is larger than the viewport, the range collapses to the preferred
  // spot and the search is a no-op.
  const minX = viewport.x + margin;
  const maxX = viewport.x + viewport.width - margin - size.width;
  const minY = viewport.y + margin;
  const maxY = viewport.y + viewport.height - margin - size.height;
  if (maxX >= minX && maxY >= minY) {
    // Ring offsets from the preferred spot, nearest first; stop early
    // once a zero-overlap, on-screen candidate is found close by — the
    // distance term means later (farther) rings cannot beat it by much,
    // but we still scan a bounded neighborhood for a better score.
    const maxRing = Math.ceil(
      Math.max(viewport.width, viewport.height) / step,
    );
    for (let ring = 1; ring <= maxRing; ring++) {
      for (let gx = -ring; gx <= ring; gx++) {
        for (let gy = -ring; gy <= ring; gy++) {
          if (Math.max(Math.abs(gx), Math.abs(gy)) !== ring) continue;
          const x = Math.min(maxX, Math.max(minX, preferred.x + gx * step));
          const y = Math.min(maxY, Math.max(minY, preferred.y + gy * step));
          const s = score(x, y);
          if (s < bestScore) {
            bestScore = s;
            best = { x, y };
          }
        }
      }
      // A free, fully-visible spot within a couple of steps of center is
      // as good as it gets; don't scan the whole viewport for it.
      if (bestScore <= ring * step * step * 0.9 && ring >= 2) break;
      // Safety bound for enormous viewports (zoomed far out): the grid
      // is capped so a spawn never scans millions of candidates.
      if (ring >= 64) break;
    }
  }

  return { x: Math.round(best.x), y: Math.round(best.y) };
}

/**
 * Place several new objects in sequence, each avoiding the existing
 * rects plus the ones placed before it in this batch (multi-file image
 * drops, multi-paste). Sizes may differ per object.
 */
export function findSpawnPositions(
  existing: SpawnRect[],
  viewport: SpawnRect,
  sizes: SpawnSize[],
  opts: SpawnOptions = {},
): Array<{ x: number; y: number }> {
  const placed: SpawnRect[] = [...existing];
  return sizes.map((size) => {
    const pos = findSpawnPosition(placed, viewport, size, opts);
    placed.push({ ...pos, width: size.width, height: size.height });
    return pos;
  });
}
