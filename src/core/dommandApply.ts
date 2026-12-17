/**
 * Applying a Dommand-built project to the open project.
 *
 * "Add to current" merges the built pages into the open project as one
 * undoable commit. Every incoming id is remapped to a fresh id so a script
 * can never collide with (or silently overwrite) existing pages/objects —
 * connections, groups, steps, triggers, portals, structure page-links,
 * page parents, and page folders all follow the remap.
 */
import { cloneProject, uid } from './project';
import type { Page, Project } from './types';

export function mergeDommandProject(current: Project, built: Project): Project {
  const next = cloneProject(current);
  const pageIdMap = new Map<string, string>();
  const groupFolderMap = new Map<string, string>();

  for (const folder of built.pageGroups ?? []) {
    const existing = (next.pageGroups ?? []).find(
      (g) => g.name.toLowerCase() === folder.name.toLowerCase(),
    );
    if (existing) {
      groupFolderMap.set(folder.id, existing.id);
    } else {
      const id = uid('pagegroup');
      groupFolderMap.set(folder.id, id);
      next.pageGroups = [...(next.pageGroups ?? []), { ...folder, id }];
    }
  }
  for (const page of built.pages) pageIdMap.set(page.id, uid('page'));

  const remappedPages: Page[] = built.pages.map((page) => {
    const objectIdMap = new Map(page.objects.map((o) => [o.id, uid('obj')]));
    const groupIdMap = new Map(page.groups.map((g) => [g.id, uid('group')]));
    const mapObject = (id: string) => objectIdMap.get(id) ?? id;
    return {
      ...page,
      id: pageIdMap.get(page.id)!,
      parentPageId: page.parentPageId
        ? (pageIdMap.get(page.parentPageId) ?? null)
        : (page.parentPageId ?? null),
      groupId: page.groupId ? (groupFolderMap.get(page.groupId) ?? null) : (page.groupId ?? null),
      objects: page.objects.map((obj) => ({
        ...obj,
        id: mapObject(obj.id),
        children: obj.children.map(mapObject),
        connections: [],
        groupId: obj.groupId ? (groupIdMap.get(obj.groupId) ?? null) : (obj.groupId ?? null),
        properties: {
          ...obj.properties,
          linkedPageId: obj.properties.linkedPageId
            ? (pageIdMap.get(obj.properties.linkedPageId) ?? obj.properties.linkedPageId)
            : obj.properties.linkedPageId,
          triggers: obj.properties.triggers?.map((t) => ({
            ...t,
            id: uid('trigger'),
            action: {
              ...t.action,
              targetId: t.action.targetId ? mapObject(t.action.targetId) : t.action.targetId,
            },
          })),
          structure: obj.properties.structure
            ? {
                ...obj.properties.structure,
                items: obj.properties.structure.items.map((item) => ({
                  ...item,
                  pageId: item.pageId ? (pageIdMap.get(item.pageId) ?? item.pageId) : item.pageId,
                })),
              }
            : obj.properties.structure,
        },
      })),
      connections: page.connections.map((c) => ({
        ...c,
        id: uid('conn'),
        fromId: mapObject(c.fromId),
        toId: mapObject(c.toId),
      })),
      groups: page.groups.map((g) => ({ ...g, id: groupIdMap.get(g.id)! })),
      steps: page.steps?.map((s) => ({
        ...s,
        id: uid('step'),
        objectIds: s.objectIds.map(mapObject),
      })),
    };
  });
  // Mirror connection ids onto objects (model invariant).
  for (const page of remappedPages) {
    for (const conn of page.connections) {
      for (const obj of page.objects) {
        if (obj.id === conn.fromId || obj.id === conn.toId) obj.connections.push(conn.id);
      }
    }
  }

  next.pages = [...next.pages, ...remappedPages];
  const builtActive = built.activePageId ? pageIdMap.get(built.activePageId) : undefined;
  next.activePageId = builtActive ?? remappedPages[0]?.id ?? next.activePageId;
  return next;
}

/** Append imported pages (PDF/HTML) to the open project, ids already fresh. */
export function appendImportedPages(current: Project, pages: Page[]): Project {
  const next = cloneProject(current);
  next.pages = [...next.pages, ...pages];
  if (pages.length > 0) next.activePageId = pages[0].id;
  return next;
}
