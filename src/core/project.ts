import {
  PROJECT_FORMAT,
  PROJECT_FORMAT_VERSION,
  type Connection,
  type Group,
  type ObjectType,
  type Page,
  type Project,
  type ShapeKind,
  type StudioObject,
  type Vec2,
} from './types';
import { normalizeAnimation, normalizeKeyframes, normalizeSteps } from './animation';
import { normalizeTriggers } from './triggers';
import { normalizeQuiz } from './quiz';
import { defaultChart, defaultSlider, normalizeChart, normalizeSlider } from './liveData';
import { defaultEquation, normalizeEquation, quadraticEquation } from './equation';
import { defaultStructure, normalizeExplodedFrom, normalizeStructure } from './structures';
import { normalizePageHierarchy } from './pages';
import {
  normalizePageBackground,
  normalizePageGroups,
  normalizePageKind,
  pruneDanglingPageGroupRefs,
} from './pageFeatures';
import type { PageBackground, PageKind } from './types';
import { normalizePluginObjectProps } from './plugins';
import {
  SAMPLE_OBJECT_CODE,
  SAMPLE_PROJECT_CODE,
  normalizeCode,
  normalizeCodeTrigger,
} from './code';

export function uid(prefix = 'obj'): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}`;
}

const now = () => new Date().toISOString();

export function createObject(
  type: ObjectType,
  position: Vec2,
  overrides: Partial<StudioObject> = {},
): StudioObject {
  const defaults: Record<ObjectType, Partial<StudioObject>> = {
    text: {
      size: { width: 260, height: 64 },
      properties: { text: 'Double-click the inspector to edit me', fontSize: 24, color: '#f4f4f8' },
    },
    shape: {
      size: { width: 200, height: 120 },
      properties: { text: 'Block', shape: 'rect' as ShapeKind, fill: '#4f6df5', color: '#ffffff', fontSize: 18 },
    },
    note: {
      size: { width: 220, height: 150 },
      properties: {
        text: '## A note\n\nNotes speak **Markdown**.\n\n- [ ] Try a task\n- Edit me in the inspector',
        fill: '#f7d774',
        color: '#3a2f10',
        fontSize: 16,
      },
    },
    image: {
      size: { width: 300, height: 200 },
      properties: { src: '', text: '', alt: '' },
    },
    container: {
      size: { width: 420, height: 300 },
      properties: { text: 'Container', fill: 'rgba(124, 92, 255, 0.08)', color: '#c9bcff', fontSize: 16 },
    },
    drawing: {
      size: { width: 200, height: 120 },
      properties: { points: [], stroke: '#ffb020', strokeWidth: 3 },
    },
    structure: {
      size: { width: 460, height: 420 },
      properties: {
        text: 'The Cycle',
        fontSize: 16,
        color: '#f4f4f8',
        structure: defaultStructure('cycle'),
      },
    },
    chart: {
      size: { width: 460, height: 320 },
      properties: {
        text: 'Chart',
        fontSize: 16,
        color: '#f4f4f8',
        fill: 'rgba(255, 255, 255, 0.04)',
        chart: defaultChart(),
      },
    },
    slider: {
      size: { width: 340, height: 110 },
      properties: {
        text: 'Value',
        fontSize: 16,
        color: '#f4f4f8',
        fill: 'rgba(255, 255, 255, 0.04)',
        slider: defaultSlider(),
      },
    },
    equation: {
      size: { width: 520, height: 160 },
      properties: {
        text: 'Equation',
        fontSize: 28,
        color: '#f4f4f8',
        fill: 'rgba(255, 255, 255, 0.04)',
        equation: defaultEquation(),
      },
    },
    plugin: {
      size: { width: 220, height: 150 },
      properties: {
        text: 'Plugin card',
        fill: '#2a2e45',
        color: '#f4f4f8',
        fontSize: 16,
        pluginId: 'unknown',
        pluginType: 'card',
        pluginTitle: 'Plugin card',
        pluginIcon: '🧩',
      },
    },
  };
  const base = defaults[type];
  return {
    id: uid(type),
    type,
    position,
    size: base.size ?? { width: 200, height: 120 },
    properties: { ...(base.properties ?? {}) },
    children: [],
    connections: [],
    ...overrides,
  };
}

/**
 * Build a drawing object from stroke points in workspace (world) coordinates.
 * The bounding box is padded by half the stroke width so the stroke is not
 * clipped; stored points are relative to the padded box's top-left.
 */
export function createDrawingObject(
  worldPoints: Vec2[],
  stroke = '#ffb020',
  strokeWidth = 3,
): StudioObject {
  const xs = worldPoints.map((p) => p.x);
  const ys = worldPoints.map((p) => p.y);
  const pad = strokeWidth / 2 + 2;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const width = Math.max(12, Math.max(...xs) + pad - minX);
  const height = Math.max(12, Math.max(...ys) + pad - minY);
  return createObject('drawing', { x: minX, y: minY }, {
    size: { width, height },
    properties: {
      points: worldPoints.map((p) => ({
        x: Math.round((p.x - minX) * 10) / 10,
        y: Math.round((p.y - minY) * 10) / 10,
      })),
      stroke,
      strokeWidth,
    },
  });
}

export interface CreatePageOptions {
  /** 'document' makes a Markdown note page (objects stay empty). */
  kind?: PageKind;
  markdown?: string;
  groupId?: string | null;
  background?: PageBackground;
}

export function createPage(
  name: string,
  parentPageId?: string | null,
  options: CreatePageOptions = {},
): Page {
  const document = options.kind === 'document';
  return {
    id: uid('page'),
    name,
    ...(parentPageId ? { parentPageId } : {}),
    ...(options.groupId ? { groupId: options.groupId } : {}),
    ...(options.background ? { background: options.background } : {}),
    ...(document ? { kind: 'document' as const, markdown: options.markdown ?? '' } : {}),
    objects: [],
    connections: [],
    groups: [],
    steps: [],
  };
}

export function createProject(name = 'Untitled Explanation'): Project {
  const page = createPage('Page 1');
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_FORMAT_VERSION,
    id: uid('project'),
    name,
    createdAt: now(),
    updatedAt: now(),
    pages: [page],
    activePageId: page.id,
  };
}

export function touch(project: Project): Project {
  return { ...project, updatedAt: now() };
}

export function cloneProject(project: Project): Project {
  return JSON.parse(JSON.stringify(project)) as Project;
}

export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}

export interface ProjectValidation {
  project?: Project;
  errors: string[];
  warnings: string[];
}

const KNOWN_OBJECT_TYPES = new Set<ObjectType>([
  'text',
  'shape',
  'note',
  'image',
  'container',
  'drawing',
  'plugin',
  'structure',
  'chart',
  'slider',
  'equation',
]);

/**
 * Detailed validation for imports (Phase 9): never throws. Hard problems
 * (not an object, wrong format, version from the future, no pages) land in
 * `errors` with no project; recoverable problems are repaired and reported
 * in `warnings` (unknown object types skipped, dangling
 * connections/groups/steps pruned, duplicate ids renamed, missing fields
 * defaulted). The returned project is fully normalized like parseProject's.
 */
export function validateProjectDetailed(raw: unknown): ProjectValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { errors: ['Project must be a JSON object.'], warnings };
  }
  const p = raw as Partial<Project> & Record<string, unknown>;
  if (p.format !== undefined && p.format !== PROJECT_FORMAT) {
    errors.push(
      `Wrong format “${String(p.format)}” — expected “${PROJECT_FORMAT}”. This does not look like a Leklaro project.`,
    );
  } else if (p.format === undefined) {
    warnings.push('Missing "format" field; assumed a Leklaro project.');
  }
  if (typeof p.version === 'number' && p.version > PROJECT_FORMAT_VERSION) {
    errors.push(
      `Project format version ${p.version} is newer than this app supports (v${PROJECT_FORMAT_VERSION}). Update the app to open it.`,
    );
  } else if (typeof p.version !== 'number') {
    warnings.push(`Missing/invalid "version"; assumed v${PROJECT_FORMAT_VERSION}.`);
  }
  if (!Array.isArray(p.pages) || p.pages.length === 0) {
    errors.push('Project has no pages.');
  }
  if (errors.length > 0) return { errors, warnings };

  const seenPageIds = new Set<string>();
  const pages: Page[] = [];
  (p.pages as unknown[]).forEach((rawPage, i) => {
    if (typeof rawPage !== 'object' || rawPage === null) {
      warnings.push(`Page ${i + 1} was not an object and was skipped.`);
      return;
    }
    const page = rawPage as Partial<Page>;
    let pageId = typeof page.id === 'string' && page.id ? page.id : uid('page');
    if (typeof page.id !== 'string' || !page.id) {
      warnings.push(`Page ${i + 1} had no id; generated one.`);
    }
    if (seenPageIds.has(pageId)) {
      const fixed = uid('page');
      warnings.push(`Duplicate page id “${pageId}” renamed to “${fixed}”.`);
      pageId = fixed;
    }
    seenPageIds.add(pageId);
    const pageName = typeof page.name === 'string' && page.name ? page.name : `Page ${i + 1}`;
    if (typeof page.name !== 'string' || !page.name) {
      warnings.push(`Page ${i + 1} had no name; called it “${pageName}”.`);
    }

    const rawObjects = Array.isArray(page.objects) ? page.objects : [];
    if (!Array.isArray(page.objects)) {
      warnings.push(`“${pageName}” had no objects array; treated as empty.`);
    }
    const objects: StudioObject[] = [];
    const seenObjectIds = new Set<string>();
    rawObjects.forEach((rawObj, j) => {
      const o = rawObj as Partial<StudioObject> | null;
      if (!o || typeof o !== 'object') {
        warnings.push(`Object ${j + 1} on “${pageName}” was not an object and was skipped.`);
        return;
      }
      if (typeof o.type !== 'string' || !KNOWN_OBJECT_TYPES.has(o.type as ObjectType)) {
        warnings.push(
          `Object ${j + 1} on “${pageName}” had unknown type “${String(o.type)}” and was skipped.`,
        );
        return;
      }
      let id = typeof o.id === 'string' && o.id ? o.id : uid(o.type);
      if (typeof o.id !== 'string' || !o.id) {
        warnings.push(`A ${o.type} object on “${pageName}” had no id; generated one.`);
      }
      if (seenObjectIds.has(id)) {
        const fixed = uid(o.type);
        warnings.push(
          `Duplicate object id “${id}” on “${pageName}” renamed to “${fixed}” (connections keep pointing at the first).`,
        );
        id = fixed;
      }
      seenObjectIds.add(id);

      const minSize = o.type === 'drawing' ? 8 : 24;
      const posX = Number(o.position?.x);
      const posY = Number(o.position?.y);
      if (!Number.isFinite(posX) || !Number.isFinite(posY)) {
        warnings.push(`Object “${id}” on “${pageName}” had an invalid position; placed at 0,0.`);
      }
      const rawW = Number(o.size?.width);
      const rawH = Number(o.size?.height);
      if (!Number.isFinite(rawW) || !Number.isFinite(rawH)) {
        warnings.push(`Object “${id}” on “${pageName}” had an invalid size; defaulted.`);
      }
      const properties = { ...(o.properties ?? {}) };
      if (o.type === 'drawing') {
        const rawPoints = Array.isArray(properties.points) ? properties.points : [];
        const points = rawPoints
          .filter(
            (pt): pt is Vec2 =>
              !!pt &&
              typeof pt === 'object' &&
              Number.isFinite(Number((pt as Vec2).x)) &&
              Number.isFinite(Number((pt as Vec2).y)),
          )
          .map((pt) => ({ x: Number(pt.x), y: Number(pt.y) }));
        if (points.length !== rawPoints.length) {
          warnings.push(
            `Drawing “${id}” on “${pageName}” had ${rawPoints.length - points.length} invalid stroke point(s) dropped.`,
          );
        }
        properties.points = points;
        properties.stroke =
          typeof properties.stroke === 'string' ? properties.stroke : '#ffb020';
        const w = Number(properties.strokeWidth);
        properties.strokeWidth = Number.isFinite(w) ? Math.min(40, Math.max(0.5, w)) : 3;
      }
      if (properties.animation !== undefined) {
        const animation = normalizeAnimation(properties.animation);
        if (animation) properties.animation = animation;
        else {
          delete properties.animation;
          warnings.push(`Object “${id}” on “${pageName}” had an invalid animation; removed it.`);
        }
      }
      if (properties.keyframes !== undefined) {
        const keyframes = normalizeKeyframes(properties.keyframes);
        if (keyframes) properties.keyframes = keyframes;
        else {
          delete properties.keyframes;
          warnings.push(
            `Object “${id}” on “${pageName}” had invalid/empty keyframes; removed them.`,
          );
        }
      }
      if (properties.rotation !== undefined) {
        const rotation = Number(properties.rotation);
        if (Number.isFinite(rotation)) {
          properties.rotation = Math.min(3600, Math.max(-3600, rotation));
          if (properties.rotation === 0) delete properties.rotation;
        } else {
          delete properties.rotation;
          warnings.push(`Object “${id}” on “${pageName}” had an invalid rotation; removed it.`);
        }
      }
      if (o.type === 'structure') {
        const structure = normalizeStructure(
          properties.structure,
          warnings,
          `structure object “${id}”`,
        );
        if (structure) {
          properties.structure = structure;
          properties.text = structure.title;
        } else {
          // Keep the object (position/size/selection survive) with a
          // rebuildable default rather than dropping user work.
          properties.structure = defaultStructure('cycle');
          properties.text = 'The Cycle';
          warnings.push(
            `Structure object “${id}” on “${pageName}” was reset to a default Cycle; double-click to rebuild it.`,
          );
        }
      }
      if (o.type === 'chart') {
        const chart = normalizeChart(properties.chart, warnings, `chart object “${id}”`);
        properties.chart = chart ?? defaultChart();
        properties.text = properties.chart.title;
        if (!chart) {
          warnings.push(
            `Chart object “${id}” on “${pageName}” was reset to a default chart; edit its data in the inspector.`,
          );
        }
      }
      if (o.type === 'slider') {
        const slider = normalizeSlider(properties.slider, warnings, `slider object “${id}”`);
        properties.slider = slider ?? defaultSlider();
        properties.text = properties.slider.label;
        if (!slider) {
          warnings.push(
            `Slider object “${id}” on “${pageName}” was reset to a default slider; rename its variable in the inspector.`,
          );
        }
      }
      if (o.type === 'equation') {
        const equation = normalizeEquation(
          properties.equation,
          warnings,
          `equation object “${id}”`,
        );
        properties.equation = equation ?? defaultEquation();
        if (typeof properties.text !== 'string' || !properties.text) {
          properties.text = 'Equation';
        }
        if (!equation) {
          warnings.push(
            `Equation object “${id}” on “${pageName}” was reset to a default equation; edit its LaTeX in the inspector.`,
          );
        }
      }
      if (properties.explodedFrom !== undefined) {
        const snapshot = normalizeExplodedFrom(properties.explodedFrom);
        if (snapshot) properties.explodedFrom = snapshot;
        else {
          delete properties.explodedFrom;
          warnings.push(
            `Object “${id}” on “${pageName}” had an invalid exploded-structure snapshot; removed it.`,
          );
        }
      }
      if (o.type === 'plugin') {
        // Identity only; a missing/disabled plugin never drops the card.
        normalizePluginObjectProps(properties, warnings, `plugin object “${id}”`);
      }
      // Code is data: normalize shape/length only. It is never executed by
      // the host — only inside the sandboxed Code Studio iframe on demand.
      if (properties.code !== undefined) {
        const code = normalizeCode(properties.code, warnings, `code on object “${id}”`);
        if (code) properties.code = code;
        else delete properties.code;
      }
      // Quiz Mode card: any object type may carry one; repaired/dropped
      // like a structure config, never fatal to the object itself.
      if (properties.quiz !== undefined) {
        const quiz = normalizeQuiz(properties.quiz, warnings, `quiz on object “${id}”`);
        if (quiz) properties.quiz = quiz;
        else delete properties.quiz;
      }
      if (properties.codeTrigger !== undefined) {
        const trigger = normalizeCodeTrigger(
          properties.codeTrigger,
          warnings,
          `codeTrigger on object “${id}”`,
        );
        if (trigger) properties.codeTrigger = trigger;
        else delete properties.codeTrigger;
      }
      objects.push({
        ...o,
        id,
        position: {
          x: Number.isFinite(posX) ? posX : 0,
          y: Number.isFinite(posY) ? posY : 0,
        },
        size: {
          width: Math.max(minSize, Number.isFinite(rawW) ? rawW : 200),
          height: Math.max(minSize, Number.isFinite(rawH) ? rawH : 120),
        },
        properties,
        children: Array.isArray(o.children) ? o.children.filter((c) => typeof c === 'string') : [],
        connections: Array.isArray(o.connections)
          ? o.connections.filter((c) => typeof c === 'string')
          : [],
      } as StudioObject);
    });

    const ids = new Set(objects.map((o) => o.id));
    for (const o of objects) {
      const keptChildren = o.children.filter((c) => ids.has(c));
      if (keptChildren.length !== o.children.length) {
        warnings.push(
          `Object “${o.id}” on “${pageName}” referenced ${o.children.length - keptChildren.length} missing child object(s); pruned.`,
        );
        o.children = keptChildren;
      }
    }

    // Event triggers: validated once every object id on the page is known,
    // so dangling same-page targets are pruned like connections.
    for (const o of objects) {
      if (o.properties.triggers !== undefined) {
        const triggers = normalizeTriggers(o.properties.triggers, {
          validTargetIds: ids,
          selfId: o.id,
          warnings,
          label: `triggers on object “${o.id}”`,
        });
        if (triggers) o.properties.triggers = triggers;
        else delete o.properties.triggers;
      }
    }

    const rawGroups = Array.isArray(page.groups) ? page.groups : [];
    const groups: Group[] = [];
    const groupIds = new Set<string>();
    for (const g of rawGroups) {
      if (!g || typeof g.id !== 'string' || !g.id) {
        warnings.push(`A group on “${pageName}” had no id and was dropped.`);
        continue;
      }
      if (groupIds.has(g.id)) {
        warnings.push(`Duplicate group id “${g.id}” on “${pageName}” dropped.`);
        continue;
      }
      groupIds.add(g.id);
      const explodedFrom = normalizeExplodedFrom(
        (g as { explodedFrom?: unknown }).explodedFrom,
      );
      groups.push({
        id: g.id,
        name: typeof g.name === 'string' ? g.name : 'Group',
        visible: g.visible !== false,
        locked: g.locked === true,
        ...(explodedFrom ? { explodedFrom } : {}),
      });
    }
    let danglingGroupRefs = 0;
    for (const o of objects) {
      if (typeof o.groupId === 'string' && o.groupId && !groupIds.has(o.groupId)) {
        danglingGroupRefs += 1;
      }
      o.groupId = typeof o.groupId === 'string' && groupIds.has(o.groupId) ? o.groupId : null;
      o.visible = o.visible !== false;
      o.locked = o.locked === true;
    }
    if (danglingGroupRefs > 0) {
      warnings.push(
        `${danglingGroupRefs} object(s) on “${pageName}” referenced missing groups; ungrouped.`,
      );
    }
    const memberCount = new Map<string, number>();
    for (const o of objects) {
      if (o.groupId) memberCount.set(o.groupId, (memberCount.get(o.groupId) ?? 0) + 1);
    }
    const liveGroups = groups.filter((g) => (memberCount.get(g.id) ?? 0) >= 2);
    if (liveGroups.length !== groups.length) {
      warnings.push(
        `${groups.length - liveGroups.length} group(s) on “${pageName}” had fewer than two members and were dissolved.`,
      );
    }
    const liveIds = new Set(liveGroups.map((g) => g.id));
    for (const o of objects) if (o.groupId && !liveIds.has(o.groupId)) o.groupId = null;

    const rawConnections = Array.isArray(page.connections) ? page.connections : [];
    const connections: Connection[] = [];
    const seenConnectionIds = new Set<string>();
    for (const c of rawConnections) {
      if (!c || !ids.has(c.fromId) || !ids.has(c.toId)) {
        warnings.push(`A connection on “${pageName}” pointed at a missing object and was pruned.`);
        continue;
      }
      let cid = typeof c.id === 'string' && c.id ? c.id : uid('conn');
      if (seenConnectionIds.has(cid)) {
        const fixed = uid('conn');
        warnings.push(`Duplicate connection id “${cid}” on “${pageName}” renamed to “${fixed}”.`);
        cid = fixed;
      }
      seenConnectionIds.add(cid);
      connections.push({ ...c, id: cid });
    }

    // Steps: count dangling refs before normalization prunes them silently.
    const rawSteps = Array.isArray(page.steps) ? page.steps : [];
    let danglingStepRefs = 0;
    const seenRawStepIds = new Set<string>();
    let duplicateStepIds = 0;
    for (const s of rawSteps) {
      if (!s || typeof s !== 'object') continue;
      if (typeof s.id === 'string' && s.id) {
        if (seenRawStepIds.has(s.id)) duplicateStepIds += 1;
        seenRawStepIds.add(s.id);
      }
      if (Array.isArray(s.objectIds)) {
        danglingStepRefs += s.objectIds.filter(
          (oid) => typeof oid !== 'string' || !ids.has(oid),
        ).length;
      }
    }
    if (danglingStepRefs > 0) {
      warnings.push(
        `${danglingStepRefs} step reference(s) on “${pageName}” pointed at missing objects; pruned.`,
      );
    }
    if (duplicateStepIds > 0) {
      warnings.push(`${duplicateStepIds} duplicate step id(s) on “${pageName}” renamed.`);
    }

    pages.push({
      id: pageId,
      name: pageName,
      parentPageId: (page as Partial<Page>).parentPageId,
      // Page features (additive v1): folder, designed background, note-page
      // kind/markdown. Background repairs here; kind/markdown and dangling
      // folder refs are normalized after the loop (they need every page).
      groupId: (page as Partial<Page>).groupId,
      background: normalizePageBackground(
        (page as Partial<Page>).background,
        warnings,
        `background of “${pageName}”`,
      ),
      kind: (page as Partial<Page>).kind,
      markdown: (page as Partial<Page>).markdown,
      objects,
      connections,
      groups: liveGroups,
      steps: normalizeSteps(page.steps, ids),
    });
  });

  if (pages.length === 0) {
    return { errors: ['Project has no valid pages.'], warnings };
  }
  // Nested workspaces: repair dangling/cyclic/over-deep parents and
  // looping or dangling portal links (reported in warnings).
  normalizePageHierarchy(pages, warnings);
  // Page groups (sidebar folders): normalize the folder list, then prune
  // page refs pointing at folders that did not survive.
  const pageGroups = normalizePageGroups(
    (p as Record<string, unknown>).pageGroups,
    warnings,
  );
  const prunedGroupRefs = pruneDanglingPageGroupRefs(pages, pageGroups);
  if (prunedGroupRefs > 0) {
    warnings.push(
      `${prunedGroupRefs} page(s) referenced missing page groups; moved to Ungrouped.`,
    );
  }
  // Note pages: kind/markdown types, length cap, canvas content dropped.
  for (const page of pages) normalizePageKind(page, warnings);
  // Live data: duplicate slider variable names — first in page order
  // wins at render; flag the rest instead of silently shadowing.
  {
    const seenNames = new Map<string, string>();
    for (const page of pages) {
      for (const obj of page.objects) {
        if (obj.type !== 'slider' || !obj.properties.slider) continue;
        const name = obj.properties.slider.name;
        const first = seenNames.get(name);
        if (first) {
          warnings.push(
            `Slider “${obj.id}” reuses variable name “${name}” (first defined by “${first}”); ` +
              'bindings keep using the first slider. Rename one in the inspector.',
          );
        } else {
          seenNames.set(name, obj.id);
        }
      }
    }
  }
  let activePageId = pages[0].id;
  if (typeof p.activePageId === 'string' && pages.some((pg) => pg.id === p.activePageId)) {
    activePageId = p.activePageId;
  } else if (p.activePageId !== undefined) {
    warnings.push('activePageId did not match any page; opened the first page instead.');
  }
  if (typeof p.id !== 'string' || !p.id) warnings.push('Project had no id; generated one.');
  if (typeof p.name !== 'string' || !p.name) warnings.push('Project had no name; called it “Imported Project”.');
  const projectCode = normalizeCode(p.code, warnings, 'project code');
  return {
    project: {
      format: PROJECT_FORMAT,
      version: typeof p.version === 'number' ? p.version : PROJECT_FORMAT_VERSION,
      id: typeof p.id === 'string' && p.id ? p.id : uid('project'),
      name: typeof p.name === 'string' && p.name ? p.name : 'Imported Project',
      createdAt: typeof p.createdAt === 'string' ? p.createdAt : now(),
      // Preserve the stored timestamp: sync divergence detection compares it,
      // and re-stamping on every load would make untouched projects look edited.
      updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : now(),
      pages,
      ...(pageGroups.length > 0 ? { pageGroups } : {}),
      activePageId,
      ...(projectCode ? { code: projectCode } : {}),
    },
    errors,
    warnings,
  };
}

/** Validation-lite: enough to reject garbage and normalize old/partial files. */
export function parseProject(raw: unknown): Project {
  const { project, errors } = validateProjectDetailed(raw);
  if (!project) throw new Error(errors[0] ?? 'Invalid project.');
  return project;
}

export function parseProjectJson(json: string): Project {
  return parseProject(JSON.parse(json));
}

/** A lively sample so the first open shows what the studio is for. */
export function sampleProject(): Project {
  const project = createProject('How the Internet Works');
  const page1 = project.pages[0];
  page1.name = 'The Journey of a Click';

  const title = createObject('text', { x: 60, y: 30 }, {
    properties: { text: 'How the Internet Works 🌐', fontSize: 38, color: '#f4f4f8', animation: { preset: 'fade-in', delayMs: 0, durationMs: 700, easing: 'ease-out', repeat: 1 } },
    size: { width: 560, height: 60 },
  });
  const browser = createObject('shape', { x: 60, y: 170 }, {
    properties: { text: '🧭 Your Browser', shape: 'rect', fill: '#4f6df5', color: '#fff', fontSize: 19, animation: { preset: 'slide-in', delayMs: 150, durationMs: 700, easing: 'ease-out', repeat: 1, direction: 'left' } },
  });
  const dns = createObject('shape', { x: 360, y: 170 }, {
    properties: { text: '📖 DNS\n(the phone book)', shape: 'rect', fill: '#7c5cff', color: '#fff', fontSize: 17, animation: { preset: 'pop', delayMs: 100, durationMs: 800, easing: 'bounce', repeat: 1 } },
    size: { width: 210, height: 120 },
  });
  const server = createObject('shape', { x: 680, y: 170 }, {
    properties: { text: '🖥️ Web Server', shape: 'rect', fill: '#0ea47a', color: '#fff', fontSize: 19, animation: { preset: 'slide-in', delayMs: 0, durationMs: 700, easing: 'ease-out', repeat: 1, direction: 'right' } },
  });
  const packets = createObject('shape', { x: 360, y: 400 }, {
    properties: {
      text: '📦 Packets', shape: 'circle', fill: '#f59e0b', color: '#231600', fontSize: 18,
      // Timeline showcase: a keyframed hop (select it, open 🎬 Timeline,
      // scrub it). Ambient loop; click code below still runs on click.
      keyframes: {
        durationMs: 1800,
        repeat: 'infinite',
        tracks: {
          x: [
            { t: 0, value: 0, easing: 'ease-in-out' },
            { t: 0.5, value: 46, easing: 'ease-in-out' },
            { t: 1, value: 0 },
          ],
          y: [
            { t: 0, value: 0, easing: 'ease-out' },
            { t: 0.25, value: -42, easing: 'ease-in' },
            { t: 0.5, value: 0, easing: 'ease-out' },
            { t: 0.75, value: -42, easing: 'ease-in' },
            { t: 1, value: 0 },
          ],
          rotation: [
            { t: 0, value: -7, easing: 'ease-in-out' },
            { t: 0.5, value: 7, easing: 'ease-in-out' },
            { t: 1, value: -7 },
          ],
          scale: [
            { t: 0, value: 1, easing: 'ease-out' },
            { t: 0.25, value: 1.06, easing: 'ease-in' },
            { t: 0.5, value: 0.96, easing: 'ease-out' },
            { t: 0.75, value: 1.06, easing: 'ease-in' },
            { t: 1, value: 1 },
          ],
        },
      },
      // Code Studio showcase: click Packets while presenting.
      code: SAMPLE_OBJECT_CODE,
      codeTrigger: 'click',
    },
    size: { width: 170, height: 170 },
  });
  const note = createObject('note', { x: 680, y: 400 }, {
    size: { width: 280, height: 230 },
    properties: {
      text: [
        '## Everything is an object',
        '',
        'Notes speak **Markdown** — headings, *emphasis*, `code`, lists:',
        '',
        '- Drag me, resize me',
        '- Connect me to something',
        '- [ ] Sketch with the ✏️ Draw tool',
        '- [x] Read this note',
        '',
        '> Double-click a note to edit it.',
      ].join('\n'),
      fill: '#f7d774',
      color: '#3a2f10',
      fontSize: 15,
      animation: { preset: 'fade-in', delayMs: 350, durationMs: 800, easing: 'ease-out', repeat: 1 },
    },
  });
  // A hand-drawn underline swoosh under the title, showcasing freehand strokes.
  const swooshPoints: Vec2[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    swooshPoints.push({ x: 66 + t * 470, y: 104 + Math.sin(t * Math.PI * 2.2) * 7 });
  }
  const swoosh = createDrawingObject(swooshPoints, '#ffb020', 4);
  swoosh.properties.animation = {
    preset: 'draw-on', delayMs: 250, durationMs: 1100, easing: 'ease-in-out', repeat: 1,
  };
  // Portal doorway into the nested "Inside DNS" page (created below).
  const dnsPortal = createObject('container', { x: 360, y: 312 }, {
    size: { width: 210, height: 62 },
    properties: {
      text: '⤵ Dive inside DNS',
      fill: 'rgba(124, 92, 255, 0.16)',
      color: '#c9bcff',
      fontSize: 15,
    },
  });
  // Event-trigger showcase (presentation only): hover the browser to pulse
  // it; once DNS is revealed, click the browser to pop DNS instead of
  // advancing. Packets keeps its click script and the portal its dive —
  // precedence is slider track > code > portal > equation state > trigger > advance.
  browser.properties.triggers = [
    {
      id: 'sample-hover-browser',
      event: 'hover',
      action: { type: 'animate', preset: 'pulse' },
    },
    {
      id: 'sample-click-browser-dns',
      event: 'click',
      action: { type: 'animate', targetId: dns.id, preset: 'pop' },
    },
  ];
  page1.objects = [title, swoosh, browser, dns, dnsPortal, server, packets, note];
  const link = (from: StudioObject, to: StudioObject, label: string): Connection => ({
    id: uid('conn'),
    fromId: from.id,
    toId: to.id,
    label,
  });
  page1.connections = [
    link(browser, dns, '“where is example.com?”'),
    link(dns, server, 'IP address found'),
    link(browser, packets, 'request split up'),
    link(packets, server, 'reassembled'),
    link(server, browser, 'the page comes back'),
  ];
  // Story steps: Present mode reveals the diagram beat by beat.
  page1.steps = [
    {
      id: uid('step'),
      title: 'A click begins',
      objectIds: [title.id, swoosh.id, browser.id],
      note: 'You type an address and hit Enter. Your browser has to find the computer that hosts the page. (Hover 🧭 Your Browser — it pulses.)',
    },
    {
      id: uid('step'),
      title: 'Ask DNS, the phone book',
      objectIds: [dns.id, dnsPortal.id],
      note: 'DNS translates the human name (example.com) into an IP address machines can route to. (Click 🧭 Your Browser to pop DNS; click ⤵ Dive inside DNS to enter the nested page.)',
    },
    {
      id: uid('step'),
      title: 'The request travels as packets',
      objectIds: [packets.id],
      note: 'The request is split into small packets that can take different routes across the network.',
    },
    {
      id: uid('step'),
      title: 'The server answers',
      objectIds: [server.id, note.id],
      note: 'The web server reassembles the packets, builds the page, and sends it back the same way.',
    },
  ];

  const page2 = createPage('Pyramid of Blocks');
  const levels: Array<[string, string, number]> = [
    ['Wisdom', '#7c5cff', 200],
    ['Knowledge', '#4f6df5', 320],
    ['Information', '#0ea47a', 440],
    ['Data', '#f59e0b', 560],
  ];
  const pyramidGroupId = uid('group');
  page2.groups = [{ id: pyramidGroupId, name: 'Pyramid', visible: true, locked: false }];
  page2.objects = [
    createObject('text', { x: 200, y: 20 }, {
      properties: { text: 'From Data to Wisdom', fontSize: 32, color: '#f4f4f8' },
      size: { width: 460, height: 52 },
    }),
    ...levels.map(([label, fill, width], i) =>
      createObject('shape', { x: 430 - width / 2, y: 110 + i * 118 }, {
        size: { width, height: 104 },
        properties: { text: label, shape: 'rect', fill, color: '#fff', fontSize: 20 },
        groupId: pyramidGroupId,
      }),
    ),
    createObject('note', { x: 820, y: 160 }, {
      properties: {
        text: 'Composite structures\n(pyramids, blocks, diagrams)\nare just objects arranged\nwith intent.',
        fill: '#f7d774',
        color: '#3a2f10',
        fontSize: 16,
      },
      size: { width: 240, height: 170 },
    }),
  ];
  // Nested workspace showcase: a child page of page 1, entered through the
  // DNS portal container. Presentation flows depth-first, so after page 1's
  // story it dives in here before moving on to the pyramid page.
  const dnsPage = createPage('Inside DNS', page1.id);
  dnsPortal.properties.linkedPageId = dnsPage.id;
  const dnsTitle = createObject('text', { x: 60, y: 30 }, {
    properties: { text: 'Inside DNS 📖', fontSize: 34, color: '#f4f4f8', animation: { preset: 'fade-in', delayMs: 0, durationMs: 700, easing: 'ease-out', repeat: 1 } },
    size: { width: 480, height: 56 },
  });
  const resolver = createObject('shape', { x: 60, y: 160 }, {
    properties: { text: '🔎 Resolver\n(asks on your behalf)', shape: 'rect', fill: '#4f6df5', color: '#fff', fontSize: 16, animation: { preset: 'slide-in', delayMs: 100, durationMs: 700, easing: 'ease-out', repeat: 1, direction: 'left' } },
    size: { width: 230, height: 120 },
  });
  const cache = createObject('shape', { x: 380, y: 160 }, {
    properties: { text: '⚡ Cache\n(remembered answers)', shape: 'rect', fill: '#f59e0b', color: '#231600', fontSize: 16, animation: { preset: 'pop', delayMs: 100, durationMs: 800, easing: 'bounce', repeat: 1 } },
    size: { width: 230, height: 120 },
  });
  const root = createObject('shape', { x: 700, y: 160 }, {
    properties: { text: '🌳 Root servers\n(know where .com lives)', shape: 'rect', fill: '#0ea47a', color: '#fff', fontSize: 16, animation: { preset: 'slide-in', delayMs: 0, durationMs: 700, easing: 'ease-out', repeat: 1, direction: 'right' } },
    size: { width: 250, height: 120 },
  });
  const dnsNote = createObject('note', { x: 380, y: 360 }, {
    size: { width: 300, height: 170 },
    properties: {
      text: '## You are inside a nested page\n\nThis page lives **inside** “The Journey of a Click”. Use the breadcrumbs above the canvas to climb back out.',
      fill: '#f7d774',
      color: '#3a2f10',
      fontSize: 15,
    },
  });
  // 🎨 Customization showcase: a Toggles structure as ONE object —
  // double-click to edit it in the builder; in presentation its titles
  // expand in place and the page-link toggle jumps to the pyramid page.
  const dnsToggles = createObject('structure', { x: 720, y: 330 }, {
    size: { width: 340, height: 310 },
    properties: {
      text: 'Explore DNS',
      fontSize: 16,
      color: '#f4f4f8',
      structure: {
        kind: 'toggles',
        title: 'Explore DNS',
        // Step-reveal showcase: each presentation advance reveals the
        // next toggle title bar (clicking a revealed one expands it).
        reveal: { mode: 'click-steps', effect: 'pop' },
        items: [
          {
            id: 'sample-toggle-why',
            label: 'Why caching matters',
            color: '#f59e0b',
            contentType: 'explanation',
            content:
              'Most lookups never leave your machine: the resolver remembers recent answers, so repeat visits skip the whole tree walk.',
          },
          {
            id: 'sample-toggle-walk',
            label: 'The lookup walk',
            color: '#4f6df5',
            contentType: 'workflow',
            steps: ['Ask cache', 'Ask root', 'Ask .com', 'Ask domain'],
          },
          {
            id: 'sample-toggle-next',
            label: 'Next: the pyramid',
            color: '#0ea47a',
            contentType: 'page',
            content: 'Data becomes wisdom, layer by layer.',
            pageId: page2.id,
          },
        ],
      },
    },
  });
  dnsPage.objects = [dnsTitle, resolver, cache, root, dnsNote, dnsToggles];
  dnsPage.connections = [
    link(resolver, cache, 'seen it before?'),
    link(cache, root, 'not cached — ask up the tree'),
  ];
  dnsPage.steps = [
    {
      id: uid('step'),
      title: 'Inside the phone book',
      objectIds: [dnsTitle.id, resolver.id, cache.id],
      note: 'The resolver first checks its cache — most answers are remembered, so most lookups are instant.',
    },
    {
      id: uid('step'),
      title: 'Asking the root',
      objectIds: [root.id, dnsNote.id, dnsToggles.id],
      note: 'On a cache miss the resolver walks the tree: root, then .com, then the domain\'s own servers. (Press Next to reveal each 🎛️ Explore DNS toggle, then click one to expand it.)',
    },
  ];
  project.pages.push(dnsPage);
  project.pages.push(page2);
  // 📊 Live data showcase: a slider variable drives a chart + bound text.
  // Drag the slider while presenting — the bars and the sentence follow,
  // and the drag never advances the story.
  const livePage = createPage('Live data');
  const liveTitle = createObject('text', { x: 60, y: 30 }, {
    properties: { text: 'Live data 📊 — drag the slider', fontSize: 34, color: '#f4f4f8', animation: { preset: 'fade-in', delayMs: 0, durationMs: 700, easing: 'ease-out', repeat: 1 } },
    size: { width: 620, height: 56 },
  });
  const usersSlider = createObject('slider', { x: 60, y: 130 }, {
    size: { width: 420, height: 110 },
    properties: {
      text: 'Users',
      fontSize: 16,
      color: '#f4f4f8',
      fill: 'rgba(255, 255, 255, 0.04)',
      slider: { name: 'users', label: 'Users', value: 120, min: 0, max: 500, step: 10, unit: ' users' },
    },
  });
  const liveText = createObject('text', { x: 60, y: 280 }, {
    properties: {
      text: 'With {{users}} users, about {{round(users * 0.4)}} are active daily and {{round(users * 0.1)}} pay.',
      fontSize: 22,
      color: '#dfe3f5',
    },
    size: { width: 420, height: 90 },
  });
  const liveChart = createObject('chart', { x: 540, y: 130 }, {
    size: { width: 520, height: 360 },
    properties: {
      text: 'Audience by segment',
      fontSize: 16,
      color: '#f4f4f8',
      fill: 'rgba(255, 255, 255, 0.04)',
      chart: {
        kind: 'bar',
        title: 'Audience by segment',
        xLabel: 'Segment',
        yLabel: 'People',
        rows: [
          { label: 'Visitors', value: 120, valueExpr: 'users' },
          { label: 'Active', value: 48, valueExpr: 'round(users * 0.4)' },
          { label: 'Paying', value: 12, valueExpr: 'round(users * 0.1)' },
        ],
      },
    },
  });
  livePage.objects = [liveTitle, usersSlider, liveText, liveChart];
  livePage.steps = [
    {
      id: uid('step'),
      title: 'One variable, many views',
      objectIds: [liveTitle.id, usersSlider.id],
      note: 'The slider defines the variable {{users}}. Drag it — even while presenting — and everything bound to it updates live.',
    },
    {
      id: uid('step'),
      title: 'Text and chart follow',
      objectIds: [liveText.id, liveChart.id],
      note: 'The sentence uses {{users}} and {{round(users * 0.4)}}; each bar is an expression over the same variable. Dragging the slider never advances the story.',
    },
  ];
  project.pages.push(livePage);
  // ∑ Math showcase: a 4-state derivation (click/advance while
  // presenting steps through it, changed terms highlighted) plus a
  // slider-bound equation ({{a}} substitutes before KaTeX renders).
  const mathPage = createPage('Math');
  const mathTitle = createObject('text', { x: 60, y: 30 }, {
    properties: { text: 'Math ∑ — equations that derive', fontSize: 34, color: '#f4f4f8', animation: { preset: 'fade-in', delayMs: 0, durationMs: 700, easing: 'ease-out', repeat: 1 } },
    size: { width: 640, height: 56 },
  });
  const quadratic = createObject('equation', { x: 60, y: 120 }, {
    size: { width: 720, height: 190 },
    properties: {
      text: 'Quadratic formula derivation',
      fontSize: 32,
      color: '#f4f4f8',
      fill: 'rgba(255, 255, 255, 0.04)',
      equation: { ...quadraticEquation(), fontSize: 32 },
    },
  });
  const mathNote = createObject('text', { x: 60, y: 340 }, {
    properties: {
      text: 'Present and click the equation (or press →): each advance transforms it to the next state, highlighting what changed, before the story moves on. Prev steps back.',
      fontSize: 20,
      color: '#dfe3f5',
    },
    size: { width: 720, height: 80 },
  });
  const aSlider = createObject('slider', { x: 60, y: 460 }, {
    size: { width: 340, height: 110 },
    properties: {
      text: 'a',
      fontSize: 16,
      color: '#f4f4f8',
      fill: 'rgba(255, 255, 255, 0.04)',
      slider: { name: 'a', label: 'a', value: 2, min: 1, max: 5, step: 1 },
    },
  });
  const boundEquation = createObject('equation', { x: 440, y: 460 }, {
    size: { width: 420, height: 130 },
    properties: {
      text: 'Slider-bound equation',
      fontSize: 30,
      color: '#f4f4f8',
      fill: 'rgba(255, 255, 255, 0.04)',
      equation: {
        states: ['f(x) = {{a}}x^2 + {{a * 3}}x + 1'],
        fontSize: 30,
      },
    },
  });
  mathPage.objects = [mathTitle, quadratic, mathNote, aSlider, boundEquation];
  mathPage.steps = [
    {
      id: uid('step'),
      title: 'Derive it, state by state',
      objectIds: [mathTitle.id, quadratic.id, mathNote.id],
      note: 'Click the equation or press → to transform it through its 4 states — the discriminant b²−4ac is highlighted when it appears. Only after the last state does the story advance.',
    },
    {
      id: uid('step'),
      title: 'A slider inside the math',
      objectIds: [aSlider.id, boundEquation.id],
      note: 'The equation contains {{a}} and {{a * 3}} bindings. Drag the a slider — the coefficients update live, even while presenting.',
    },
  ];
  project.pages.push(mathPage);
  // Page-design showcase: page 1 gets a subtle designed background (dark
  // indigo gradient + faint dots — light text keeps full contrast), and
  // the story pages sit in a sidebar folder. Inside DNS is in the folder
  // too so its nesting under Journey stays visually together; folders and
  // nesting are otherwise independent (see core/pageFeatures.ts).
  page1.background = {
    color: '#10121d',
    pattern: 'dots',
    patternColor: 'rgba(148, 163, 255, 0.20)',
    gradient: { from: '#171d38', to: '#0c0f1e', angle: 135 },
  };
  const storyGroupId = uid('pagegroup');
  project.pageGroups = [{ id: storyGroupId, name: 'Story', color: '#7c5cff' }];
  page1.groupId = storyGroupId;
  dnsPage.groupId = storyGroupId;
  page2.groupId = storyGroupId;
  livePage.groupId = storyGroupId;
  mathPage.groupId = storyGroupId;
  // Code Studio showcase: a project script that builds with the studio API.
  project.code = SAMPLE_PROJECT_CODE;
  return project;
}
