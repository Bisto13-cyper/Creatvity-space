import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { Sidebar } from './components/Sidebar';
import { Inspector } from './components/Inspector';
import { ObjectView } from './components/ObjectView';
import { useProjectStore } from './core/store';
import {
  cloneProject,
  createObject,
  createPage,
  createProject,
  parseProjectJson,
  sampleProject,
  serializeProject,
  uid,
} from './core/project';
import type { ObjectType, Page, Project, StudioObject } from './core/types';

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

type DragState =
  | { kind: 'pan'; startX: number; startY: number; view: Viewport }
  | { kind: 'move'; id: string; startX: number; startY: number; orig: StudioObject; snapshot: Project; moved: boolean }
  | { kind: 'resize'; id: string; startX: number; startY: number; orig: StudioObject; snapshot: Project; moved: boolean };

export default function App() {
  const store = useProjectStore();
  const { project } = store;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<Viewport>({ x: 40, y: 30, scale: 1 });
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const drag = useRef<DragState | null>(null);
  const spaceDown = useRef(false);

  const page: Page = useMemo(
    () => project.pages.find((p) => p.id === project.activePageId) ?? project.pages[0],
    [project],
  );
  const selected = page.objects.find((o) => o.id === selectedId) ?? null;

  const updatePage = useCallback(
    (nextPage: Page, coalesceKey?: string) => {
      store.commit(
        { ...project, pages: project.pages.map((p) => (p.id === nextPage.id ? nextPage : p)) },
        coalesceKey,
      );
    },
    [project, store],
  );

  const updateObject = useCallback(
    (obj: StudioObject, coalesceKey?: string) => {
      updatePage(
        { ...page, objects: page.objects.map((o) => (o.id === obj.id ? obj : o)) },
        coalesceKey,
      );
    },
    [page, updatePage],
  );

  /* ---------- object actions ---------- */

  const addObject = (type: ObjectType, shape?: 'rect' | 'circle') => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const cx = rect ? (rect.width / 2 - view.x) / view.scale : 200;
    const cy = rect ? (rect.height / 2 - view.y) / view.scale : 200;
    let obj = createObject(type, { x: cx - 110, y: cy - 60 });
    if (type === 'shape' && shape) {
      obj = { ...obj, properties: { ...obj.properties, shape, text: shape === 'circle' ? 'Idea' : 'Block' } };
    }
    if (type === 'image') {
      const src = window.prompt('Image URL (leave empty to set it later in the inspector):', '');
      if (src === null) return;
      obj = { ...obj, properties: { ...obj.properties, src } };
    }
    updatePage({ ...page, objects: [...page.objects, obj] });
    setSelectedId(obj.id);
  };

  const deleteObject = useCallback(
    (id: string) => {
      updatePage({
        ...page,
        objects: page.objects.filter((o) => o.id !== id),
        connections: page.connections.filter((c) => c.fromId !== id && c.toId !== id),
      });
      if (selectedId === id) setSelectedId(null);
    },
    [page, selectedId, updatePage],
  );

  const duplicateObject = (id: string) => {
    const orig = page.objects.find((o) => o.id === id);
    if (!orig) return;
    const copy: StudioObject = {
      ...JSON.parse(JSON.stringify(orig)),
      id: uid(orig.type),
      position: { x: orig.position.x + 28, y: orig.position.y + 28 },
      connections: [],
    };
    updatePage({ ...page, objects: [...page.objects, copy] });
    setSelectedId(copy.id);
  };

  const reorderObject = (id: string, dir: 1 | -1) => {
    const idx = page.objects.findIndex((o) => o.id === id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= page.objects.length) return;
    const objects = [...page.objects];
    [objects[idx], objects[swap]] = [objects[swap], objects[idx]];
    updatePage({ ...page, objects });
  };

  /* ---------- connections ---------- */

  const startConnect = (id: string) => setConnectFrom((cur) => (cur === id ? null : id));

  const completeConnect = (targetId: string) => {
    if (!connectFrom || connectFrom === targetId) {
      setConnectFrom(null);
      return;
    }
    const label = window.prompt('Connection label (optional):', '') ?? '';
    const conn = { id: uid('conn'), fromId: connectFrom, toId: targetId, label: label || undefined };
    updatePage({ ...page, connections: [...page.connections, conn] });
    setConnectFrom(null);
    setSelectedId(targetId);
  };

  /* ---------- pointer interaction ---------- */

  const onCanvasPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, view };
    setSelectedId(null);
    setConnectFrom(null);
  };

  const onObjectPointerDown = (e: PointerEvent, obj: StudioObject) => {
    e.stopPropagation();
    if (spaceDown.current) {
      onCanvasPointerDown(e);
      return;
    }
    if (connectFrom) {
      completeConnect(obj.id);
      return;
    }
    setSelectedId(obj.id);
    (canvasRef.current as HTMLElement)?.setPointerCapture(e.pointerId);
    drag.current = {
      kind: 'move',
      id: obj.id,
      startX: e.clientX,
      startY: e.clientY,
      orig: obj,
      snapshot: cloneProject(project),
      moved: false,
    };
  };

  const onResizePointerDown = (e: PointerEvent, obj: StudioObject) => {
    e.stopPropagation();
    (canvasRef.current as HTMLElement)?.setPointerCapture(e.pointerId);
    drag.current = {
      kind: 'resize',
      id: obj.id,
      startX: e.clientX,
      startY: e.clientY,
      orig: obj,
      snapshot: cloneProject(project),
      moved: false,
    };
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.kind === 'pan') {
      setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
      return;
    }
    if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
    const wdx = dx / view.scale;
    const wdy = dy / view.scale;
    const nextObj: StudioObject =
      d.kind === 'move'
        ? { ...d.orig, position: { x: d.orig.position.x + wdx, y: d.orig.position.y + wdy } }
        : {
            ...d.orig,
            size: {
              width: Math.max(36, d.orig.size.width + wdx),
              height: Math.max(30, d.orig.size.height + wdy),
            },
          };
    store.replace({
      ...project,
      pages: project.pages.map((p) =>
        p.id === page.id
          ? { ...p, objects: p.objects.map((o) => (o.id === nextObj.id ? nextObj : o)) }
          : p,
      ),
    });
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.kind !== 'pan' && d.moved) store.commitSnapshot(d.snapshot);
  };

  const onWheel = (e: WheelEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const scale = Math.min(3, Math.max(0.15, view.scale * factor));
    const k = scale / view.scale;
    setView({ scale, x: mx - (mx - view.x) * k, y: my - (my - view.y) * k });
  };

  const zoomBy = (factor: number) =>
    setView((v) => ({ ...v, scale: Math.min(3, Math.max(0.15, v.scale * factor)) }));

  /* ---------- project actions ---------- */

  const exportJson = () => {
    const blob = new Blob([serializeProject(project)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.replace(/[^\w-]+/g, '-').toLowerCase() || 'project'}.ves.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importJson = async (file: File) => {
    try {
      const imported = parseProjectJson(await file.text());
      store.commit(imported);
      setSelectedId(null);
      setView({ x: 40, y: 30, scale: 1 });
    } catch (err) {
      window.alert(`Could not import project: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const saveNow = () => {
    try {
      localStorage.setItem('visual-explanation-studio:project', serializeProject(project));
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1400);
    } catch {
      window.alert('Local storage is unavailable; use Export to save a file instead.');
    }
  };

  /* ---------- keyboard ---------- */

  useEffect(() => {
    const isTyping = () => {
      const el = document.activeElement;
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping()) spaceDown.current = true;
      if (isTyping()) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        deleteObject(selectedId);
      } else if (e.key === 'Escape') {
        setConnectFrom(null);
        setSelectedId(null);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceDown.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [store, selectedId, deleteObject]);

  const center = (o: StudioObject) => ({
    x: o.position.x + o.size.width / 2,
    y: o.position.y + o.size.height / 2,
  });

  return (
    <div className="app">
      <Sidebar
        project={project}
        onRenameProject={(name) => store.commit({ ...project, name }, 'project-name')}
        onSelectPage={(pageId) => {
          store.replace({ ...project, activePageId: pageId });
          setSelectedId(null);
          setConnectFrom(null);
        }}
        onAddPage={() => {
          const p = createPage(`Page ${project.pages.length + 1}`);
          store.commit({ ...project, pages: [...project.pages, p], activePageId: p.id });
          setSelectedId(null);
        }}
        onRenamePage={(pageId, name) =>
          store.commit(
            { ...project, pages: project.pages.map((p) => (p.id === pageId ? { ...p, name } : p)) },
            `page-name-${pageId}`,
          )
        }
        onDeletePage={(pageId) => {
          const pages = project.pages.filter((p) => p.id !== pageId);
          store.commit({
            ...project,
            pages,
            activePageId: project.activePageId === pageId ? pages[0].id : project.activePageId,
          });
          setSelectedId(null);
        }}
        onAddObject={addObject}
      />

      <main className="workspace-wrap">
        <header className="toolbar">
          <div className="toolbar-group">
            <button className="btn" disabled={!store.canUndo} onClick={store.undo} title="Undo (Ctrl+Z)">↩ Undo</button>
            <button className="btn" disabled={!store.canRedo} onClick={store.redo} title="Redo (Ctrl+Shift+Z)">↪ Redo</button>
          </div>
          <div className="toolbar-group">
            <button className="btn" onClick={() => zoomBy(1 / 1.2)}>−</button>
            <span className="zoom-label">{Math.round(view.scale * 100)}%</span>
            <button className="btn" onClick={() => zoomBy(1.2)}>＋</button>
            <button className="btn" onClick={() => setView({ x: 40, y: 30, scale: 1 })}>Reset view</button>
          </div>
          <div className="toolbar-group">
            <button className="btn" onClick={saveNow}>{savedFlash ? '✓ Saved' : 'Save'}</button>
            <button className="btn" onClick={exportJson}>Export JSON</button>
            <button className="btn" onClick={() => fileRef.current?.click()}>Import</button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importJson(f);
                e.target.value = '';
              }}
            />
            <button
              className="btn"
              onClick={() => {
                store.commit(sampleProject());
                setSelectedId(null);
              }}
            >
              Load sample
            </button>
            <button
              className="btn danger"
              onClick={() => {
                if (window.confirm('Start a new empty project? Export first if you want to keep this one.')) {
                  store.commit(createProject());
                  setSelectedId(null);
                }
              }}
            >
              New
            </button>
          </div>
        </header>

        {connectFrom && (
          <div className="connect-banner">
            Connecting… click the target object (Esc to cancel)
          </div>
        )}

        <div
          ref={canvasRef}
          className="canvas"
          onPointerDown={onCanvasPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onWheel={onWheel}
          style={{
            backgroundSize: `${28 * view.scale}px ${28 * view.scale}px`,
            backgroundPosition: `${view.x}px ${view.y}px`,
          }}
        >
          <div
            className="world"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          >
            <svg className="connections" width="1" height="1">
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#9db4ff" />
                </marker>
              </defs>
              {page.connections.map((c) => {
                const from = page.objects.find((o) => o.id === c.fromId);
                const to = page.objects.find((o) => o.id === c.toId);
                if (!from || !to) return null;
                const a = center(from);
                const b = center(to);
                const mx = (a.x + b.x) / 2;
                const my = (a.y + b.y) / 2 - 40;
                return (
                  <g key={c.id} className="connection">
                    <path
                      d={`M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`}
                      fill="none"
                      stroke="#9db4ff"
                      strokeWidth={2.5}
                      markerEnd="url(#arrow)"
                    />
                    {c.label && (
                      <text x={mx} y={my - 8} textAnchor="middle" className="connection-label">
                        {c.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
            {page.objects.map((obj) => (
              <ObjectView
                key={obj.id}
                object={obj}
                selected={obj.id === selectedId}
                connectSource={obj.id === connectFrom}
                onPointerDown={onObjectPointerDown}
                onResizePointerDown={onResizePointerDown}
              />
            ))}
          </div>
        </div>

        <footer className="statusbar">
          <span>{page.name}</span>
          <span>{page.objects.length} objects</span>
          <span>{page.connections.length} connections</span>
          <span className="muted">Autosaved locally · format v{project.version}</span>
        </footer>
      </main>

      <Inspector
        object={selected}
        page={page}
        connecting={connectFrom !== null}
        onChange={updateObject}
        onDelete={deleteObject}
        onDuplicate={duplicateObject}
        onReorder={reorderObject}
        onStartConnect={startConnect}
        onDeleteConnection={(id) =>
          updatePage({ ...page, connections: page.connections.filter((c) => c.id !== id) })
        }
        onRenameConnection={(id, label) =>
          updatePage(
            {
              ...page,
              connections: page.connections.map((c) =>
                c.id === id ? { ...c, label: label || undefined } : c,
              ),
            },
            `conn-label-${id}`,
          )
        }
      />
    </div>
  );
}
