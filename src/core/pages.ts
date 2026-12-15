import type { Page, Project } from './types';

/**
 * Nested workspaces: pages form a tree via `parentPageId` (absent/null =
 * top level). Pure logic only — no DOM/React — so it is Node-testable.
 *
 * Invariants maintained here and by import normalization:
 * - a page's parent always exists and is never itself or a descendant
 *   (cycles are impossible by construction);
 * - depth (top level = 1) never exceeds MAX_PAGE_DEPTH;
 * - sibling order is the order pages appear in `project.pages`
 *   (depth-first traversal is the canonical reading/presentation order).
 */

export const MAX_PAGE_DEPTH = 8;

export interface PageNode {
  page: Page;
  depth: number; // 1 = top level
  children: PageNode[];
}

export function pageById(pages: Page[]): Map<string, Page> {
  return new Map(pages.map((p) => [p.id, p]));
}

/** Direct children of a page (or top-level pages when parentId is null). */
export function childPages(pages: Page[], parentId: string | null): Page[] {
  return pages.filter((p) => (p.parentPageId ?? null) === parentId);
}

/** Ancestor chain from the top-level ancestor down to (excluding) the page. */
export function ancestorsOf(pages: Page[], pageId: string): Page[] {
  const byId = pageById(pages);
  const chain: Page[] = [];
  const seen = new Set<string>([pageId]);
  let cur = byId.get(pageId);
  while (cur?.parentPageId) {
    const parent = byId.get(cur.parentPageId);
    if (!parent || seen.has(parent.id)) break; // dangling/cycle: stop safely
    seen.add(parent.id);
    chain.unshift(parent);
    cur = parent;
  }
  return chain;
}

/** Breadcrumb path: ancestors + the page itself. */
export function pagePath(pages: Page[], pageId: string): Page[] {
  const byId = pageById(pages);
  const page = byId.get(pageId);
  if (!page) return [];
  return [...ancestorsOf(pages, pageId), page];
}

/** "Parent / Child / Leaf" display path. */
export function pagePathLabel(pages: Page[], pageId: string): string {
  return pagePath(pages, pageId)
    .map((p) => p.name)
    .join(' / ');
}

/** Depth of a page: top level = 1. Unknown page = 0. */
export function pageDepth(pages: Page[], pageId: string): number {
  if (!pageById(pages).has(pageId)) return 0;
  return ancestorsOf(pages, pageId).length + 1;
}

/** All descendant ids of a page (excluding itself). Cycle-safe. */
export function descendantIds(pages: Page[], pageId: string): Set<string> {
  const out = new Set<string>();
  const queue = [pageId];
  while (queue.length > 0) {
    const cur = queue.pop()!;
    for (const child of childPages(pages, cur)) {
      if (child.id === pageId || out.has(child.id)) continue;
      out.add(child.id);
      queue.push(child.id);
    }
  }
  return out;
}

/** Height of the subtree rooted at a page (leaf = 1). */
export function subtreeHeight(pages: Page[], pageId: string): number {
  const kids = childPages(pages, pageId);
  if (kids.length === 0) return 1;
  return 1 + Math.max(...kids.map((k) => subtreeHeight(pages, k.id)));
}

/** Build the page tree (roots in project order, children likewise). */
export function buildPageTree(pages: Page[]): PageNode[] {
  const build = (parentId: string | null, depth: number, seen: Set<string>): PageNode[] =>
    childPages(pages, parentId)
      .filter((p) => !seen.has(p.id))
      .map((page) => {
        const nextSeen = new Set(seen).add(page.id);
        return { page, depth, children: build(page.id, depth + 1, nextSeen) };
      });
  const roots = build(null, 1, new Set());
  // Pages unreachable from roots (only possible with un-normalized cycles)
  // are surfaced as extra roots rather than vanishing from the UI.
  const placed = new Set<string>();
  const collect = (nodes: PageNode[]) => {
    for (const n of nodes) {
      placed.add(n.page.id);
      collect(n.children);
    }
  };
  collect(roots);
  for (const page of pages) {
    if (!placed.has(page.id)) roots.push({ page, depth: 1, children: [] });
  }
  return roots;
}

/** Canonical reading order: depth-first, parent before its children. */
export function depthFirstPages(pages: Page[]): Page[] {
  const out: Page[] = [];
  const walk = (nodes: PageNode[]) => {
    for (const n of nodes) {
      out.push(n.page);
      walk(n.children);
    }
  };
  walk(buildPageTree(pages));
  return out;
}

/**
 * Why a page cannot be moved under `newParentId` (null = top level),
 * or null when the move is legal.
 */
export function movePageError(
  pages: Page[],
  pageId: string,
  newParentId: string | null,
): string | null {
  const byId = pageById(pages);
  if (!byId.has(pageId)) return 'That page no longer exists.';
  if (newParentId === null) return null;
  if (!byId.has(newParentId)) return 'The destination page no longer exists.';
  if (newParentId === pageId) return 'A page cannot be nested inside itself.';
  if (descendantIds(pages, pageId).has(newParentId)) {
    return 'A page cannot be moved inside one of its own nested pages.';
  }
  const resultingDepth = pageDepth(pages, newParentId) + subtreeHeight(pages, pageId);
  if (resultingDepth > MAX_PAGE_DEPTH) {
    return `That would nest pages ${resultingDepth} levels deep (max ${MAX_PAGE_DEPTH}).`;
  }
  return null;
}

/** Move a page under a new parent (or top level). Caller checks movePageError. */
export function movePage(pages: Page[], pageId: string, newParentId: string | null): Page[] {
  return pages.map((p) =>
    p.id === pageId ? { ...p, parentPageId: newParentId ?? undefined } : p,
  );
}

/**
 * Delete a page without orphaning its subtree: children are reparented to
 * the deleted page's parent, and portal containers anywhere in the project
 * that linked to the deleted page are unlinked. Returns the new page list.
 */
export function deletePageReparenting(pages: Page[], pageId: string): Page[] {
  const target = pages.find((p) => p.id === pageId);
  if (!target) return pages;
  const adoptiveParent = target.parentPageId ?? null;
  return pages
    .filter((p) => p.id !== pageId)
    .map((p) => {
      let next = p;
      if ((next.parentPageId ?? null) === pageId) {
        next = { ...next, parentPageId: adoptiveParent ?? undefined };
      }
      if (next.objects.some((o) => o.properties.linkedPageId === pageId)) {
        next = {
          ...next,
          objects: next.objects.map((o) =>
            o.properties.linkedPageId === pageId
              ? { ...o, properties: { ...o.properties, linkedPageId: undefined } }
              : o,
          ),
        };
      }
      return next;
    });
}

/**
 * Why a container on `fromPageId` cannot link (portal) to `targetPageId`,
 * or null when legal. Portals dive *inward*: linking to your own page or
 * an ancestor would create navigation loops, so those are refused.
 * Linking to a descendant, sibling, or unrelated page is fine.
 */
export function portalLinkError(
  pages: Page[],
  fromPageId: string,
  targetPageId: string,
): string | null {
  const byId = pageById(pages);
  if (!byId.has(targetPageId)) return 'That page no longer exists.';
  if (targetPageId === fromPageId) {
    return 'A portal cannot link to the page it sits on — create a nested page inside instead.';
  }
  if (ancestorsOf(pages, fromPageId).some((a) => a.id === targetPageId)) {
    return 'A portal cannot link back up to an ancestor page (that would loop). Use the breadcrumbs to go up.';
  }
  return null;
}

/**
 * Repair page hierarchy + portal links on import. Mutates the given page
 * copies (normalization owns them) and appends human-readable warnings:
 * dangling/self parents and cycle members are reparented to top level,
 * over-deep pages are lifted, portals to missing/own/ancestor pages are
 * unlinked.
 */
export function normalizePageHierarchy(pages: Page[], warnings: string[]): void {
  const byId = pageById(pages);
  for (const page of pages) {
    const raw = page.parentPageId;
    if (raw === undefined || raw === null) {
      page.parentPageId = undefined;
      continue;
    }
    if (typeof raw !== 'string' || !byId.has(raw)) {
      warnings.push(
        `Page “${page.name}” was nested under a missing page; moved to the top level.`,
      );
      page.parentPageId = undefined;
    } else if (raw === page.id) {
      warnings.push(`Page “${page.name}” was nested inside itself; moved to the top level.`);
      page.parentPageId = undefined;
    }
  }
  // Break cycles: walk each page's ancestor chain; on revisiting a page,
  // lift the page where the loop closes to the top level.
  for (const page of pages) {
    const seen = new Set<string>();
    let cur: Page | undefined = page;
    while (cur?.parentPageId) {
      if (seen.has(cur.id)) {
        warnings.push(
          `Pages “${page.name}” formed a nesting loop; “${cur.name}” was moved to the top level to break it.`,
        );
        cur.parentPageId = undefined;
        break;
      }
      seen.add(cur.id);
      cur = byId.get(cur.parentPageId);
    }
  }
  // Enforce max depth by lifting over-deep pages to the top level.
  for (const page of pages) {
    if (pageDepth(pages, page.id) > MAX_PAGE_DEPTH) {
      warnings.push(
        `Page “${page.name}” was nested deeper than ${MAX_PAGE_DEPTH} levels; moved to the top level.`,
      );
      page.parentPageId = undefined;
    }
  }
  // Portal links: must point at an existing page that is not the object's
  // own page or an ancestor of it.
  for (const page of pages) {
    for (const obj of page.objects) {
      const linked = obj.properties.linkedPageId;
      if (linked === undefined) continue;
      if (typeof linked !== 'string' || portalLinkError(pages, page.id, linked) !== null) {
        warnings.push(
          `A portal on “${page.name}” linked to a missing or looping page; unlinked it.`,
        );
        obj.properties = { ...obj.properties, linkedPageId: undefined };
      }
    }
  }
}

/** Convenience for callers holding a whole project. */
export function projectPagePath(project: Project, pageId: string): Page[] {
  return pagePath(project.pages, pageId);
}
