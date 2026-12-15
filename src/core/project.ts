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
import { normalizeAnimation, normalizeSteps } from './animation';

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
      properties: { src: '', text: '' },
    },
    container: {
      size: { width: 420, height: 300 },
      properties: { text: 'Container', fill: 'rgba(124, 92, 255, 0.08)', color: '#c9bcff', fontSize: 16 },
    },
    drawing: {
      size: { width: 200, height: 120 },
      properties: { points: [], stroke: '#ffb020', strokeWidth: 3 },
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

export function createPage(name: string): Page {
  return { id: uid('page'), name, objects: [], connections: [], groups: [], steps: [] };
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

/** Validation-lite: enough to reject garbage and normalize old/partial files. */
export function parseProject(raw: unknown): Project {
  if (typeof raw !== 'object' || raw === null) throw new Error('Project must be a JSON object.');
  const p = raw as Partial<Project>;
  if (!Array.isArray(p.pages) || p.pages.length === 0) {
    throw new Error('Project has no pages.');
  }
  const pages: Page[] = p.pages.map((page, i) => {
    if (typeof page !== 'object' || page === null) throw new Error(`Page ${i} is invalid.`);
    const objects = (Array.isArray(page.objects) ? page.objects : []).map((o, j) => {
      if (!o || typeof o.id !== 'string' || typeof o.type !== 'string') {
        throw new Error(`Object ${j} on page ${i} is missing id/type.`);
      }
      const minSize = o.type === 'drawing' ? 8 : 24;
      const properties = { ...(o.properties ?? {}) };
      if (o.type === 'drawing') {
        // Sanitize stroke data; additive type, so pre-drawing v1 files are
        // unaffected. Points are relative to the bounding-box top-left.
        const rawPoints = Array.isArray(properties.points) ? properties.points : [];
        properties.points = rawPoints
          .filter(
            (pt): pt is Vec2 =>
              !!pt &&
              typeof pt === 'object' &&
              Number.isFinite(Number((pt as Vec2).x)) &&
              Number.isFinite(Number((pt as Vec2).y)),
          )
          .map((pt) => ({ x: Number(pt.x), y: Number(pt.y) }));
        properties.stroke =
          typeof properties.stroke === 'string' ? properties.stroke : '#ffb020';
        const w = Number(properties.strokeWidth);
        properties.strokeWidth = Number.isFinite(w) ? Math.min(40, Math.max(0.5, w)) : 3;
      }
      // Sanitize animation (additive optional); drop it when unusable.
      const animation = normalizeAnimation(properties.animation);
      if (animation) properties.animation = animation;
      else delete properties.animation;
      return {
        ...o,
        position: { x: Number(o.position?.x ?? 0), y: Number(o.position?.y ?? 0) },
        size: {
          width: Math.max(minSize, Number(o.size?.width ?? 200)),
          height: Math.max(minSize, Number(o.size?.height ?? 120)),
        },
        properties,
        children: Array.isArray(o.children) ? o.children : [],
        connections: Array.isArray(o.connections) ? o.connections : [],
      } as StudioObject;
    });
    const rawGroups = Array.isArray((page as Page).groups) ? (page as Page).groups : [];
    const groups: Group[] = [];
    const groupIds = new Set<string>();
    for (const g of rawGroups) {
      if (g && typeof g.id === 'string' && !groupIds.has(g.id)) {
        groupIds.add(g.id);
        groups.push({
          id: g.id,
          name: typeof g.name === 'string' ? g.name : 'Group',
          visible: g.visible !== false,
          locked: g.locked === true,
        });
      }
    }
    for (const o of objects) {
      // Drop dangling group references; normalize additive optional fields so
      // pre-grouping v1 files (no groupId/visible/locked) load cleanly.
      o.groupId = typeof o.groupId === 'string' && groupIds.has(o.groupId) ? o.groupId : null;
      o.visible = o.visible !== false;
      o.locked = o.locked === true;
    }
    // Dissolve groups left with fewer than two members.
    const memberCount = new Map<string, number>();
    for (const o of objects) if (o.groupId) memberCount.set(o.groupId, (memberCount.get(o.groupId) ?? 0) + 1);
    const liveGroups = groups.filter((g) => (memberCount.get(g.id) ?? 0) >= 2);
    const liveIds = new Set(liveGroups.map((g) => g.id));
    for (const o of objects) if (o.groupId && !liveIds.has(o.groupId)) o.groupId = null;
    const ids = new Set(objects.map((o) => o.id));
    const connections = (Array.isArray(page.connections) ? page.connections : []).filter(
      (c): c is Connection => !!c && ids.has(c.fromId) && ids.has(c.toId),
    );
    return {
      id: typeof page.id === 'string' ? page.id : uid('page'),
      name: typeof page.name === 'string' ? page.name : `Page ${i + 1}`,
      objects,
      connections,
      groups: liveGroups,
      steps: normalizeSteps((page as Page).steps, ids),
    };
  });
  const activePageId = pages.some((pg) => pg.id === p.activePageId) ? p.activePageId! : pages[0].id;
  return {
    format: PROJECT_FORMAT,
    version: typeof p.version === 'number' ? p.version : PROJECT_FORMAT_VERSION,
    id: typeof p.id === 'string' ? p.id : uid('project'),
    name: typeof p.name === 'string' ? p.name : 'Imported Project',
    createdAt: typeof p.createdAt === 'string' ? p.createdAt : now(),
    // Preserve the stored timestamp: sync divergence detection compares it,
    // and re-stamping on every load would make untouched projects look edited.
    updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : now(),
    pages,
    activePageId,
  };
}

export function parseProjectJson(json: string): Project {
  return parseProject(JSON.parse(json));
}

/** A lively two-page sample so the first open shows what the studio is for. */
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
    properties: { text: '📦 Packets', shape: 'circle', fill: '#f59e0b', color: '#231600', fontSize: 18, animation: { preset: 'float', delayMs: 0, durationMs: 2600, easing: 'ease-in-out', repeat: 'infinite' } },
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
  page1.objects = [title, swoosh, browser, dns, server, packets, note];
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
      note: 'You type an address and hit Enter. Your browser has to find the computer that hosts the page.',
    },
    {
      id: uid('step'),
      title: 'Ask DNS, the phone book',
      objectIds: [dns.id],
      note: 'DNS translates the human name (example.com) into an IP address machines can route to.',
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
  project.pages.push(page2);
  return project;
}
