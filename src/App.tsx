import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Sidebar } from './components/Sidebar';
import { Inspector } from './components/Inspector';
import { LayersPanel } from './components/LayersPanel';
import { StepsPanel } from './components/StepsPanel';
import { Presentation, type CodeAnimateSignal } from './components/Presentation';
import { CodeStudio, type CodeTarget } from './components/CodeStudio';
import { Timeline } from './components/Timeline';
import { useCodeRunner, type CodeRunRequest } from './core/useCodeRunner';
import { LibraryModal } from './components/LibraryModal';
import { ImportModal, type ImportReport } from './components/ImportModal';
import { SearchOverlay } from './components/SearchOverlay';
import { PanelShell } from './components/PanelShell';
import {
  PANEL_LAYOUT_STORAGE_KEY,
  isOverlayViewport,
  parsePanelLayout,
  resetPanelLayout,
  serializePanelLayout,
  type PanelId,
  type PanelLayout,
  type PanelState,
} from './core/panelLayout';
import { pinchView, wheelGesture, zoomAtPoint, type PinchStart } from './core/viewport';
import type { Command } from './core/commands';
import { PluginsModal } from './components/PluginsModal';
import { StructureBuilder } from './components/StructureBuilder';
import { STRUCTURE_META, cloneStructure, normalizeStructure } from './core/structures';
import {
  revealOf,
  revealUnitCount,
  sampleClickReveal,
  sampleStaggerReveal,
  staggerTotalMs,
} from './core/structureReveal';
import {
  explodeStructure,
  explodedSnapshotFor,
  inferStructureConfig,
  selectionBounds,
  suggestStructureKind,
} from './core/structureConvert';
import { AssetsModal } from './components/AssetsModal';
import { DocsView } from './components/DocsView';
import { QuizMode, type QuizModeFilter } from './components/QuizMode';
import {
  buildQuizDeck,
  germanSampleQuizProject,
  isDue,
  loadSrsStore,
  srsKey,
} from './core/quiz';
import { DommandPanel, type DommandApplyMode } from './components/DommandPanel';
import {
  FileImportModal,
  type HtmlImportChoices,
  type PdfImportChoices,
} from './components/FileImportModal';
import { projectToDommand } from './core/dommand';
import { buildAgentsMd } from './core/agentsMd';
import { appendImportedPages, mergeDommandProject } from './core/dommandApply';
import {
  htmlToMarkdown,
  isDommandFile,
  isHtmlFile,
  isPdfFile,
  layoutPdfPages,
  pdfTextItemsToMarkdown,
} from './core/fileImport';
import { DOCS_ARTICLES, type TryItActionId } from './docs/content';
import { THEMES, THEME_STORAGE_KEY, parseTheme, type ThemeId } from './core/theme';
import {
  LOGO3D_STORAGE_KEY,
  parseLogo3dSettings,
  serializeLogo3dSettings,
  type Logo3dSettings,
} from './core/logo3d';
import { defaultStructure } from './core/structures';
import { collectVariables, defaultSlider, normalizeSlider } from './core/liveData';
import { quadraticEquation } from './core/equation';
import { api, ApiError } from './core/api';
import {
  embedPageImages,
  fitImageSize,
  imageFileProblem,
  isImageFile,
  projectAssetReferenceCounts,
  referencedAssetIds,
  type AssetMetadata,
} from './core/assets';
import { usePlugins } from './core/usePlugins';
import type { PluginObjectTypeRegistration, PluginToolRegistration } from './core/plugins';
import type { SearchResult } from './core/search';
import type { LibrarySearchMatch } from './core/api';
import { ObjectView } from './components/ObjectView';
import { DocumentPage } from './components/DocumentPage';
import { CollapsibleSection } from './components/CollapsibleSection';
import { useDismiss } from './components/useDismiss';
import { findSpawnPosition, type SpawnRect } from './core/spawn';
import { useProjectStore } from './core/store';
import { useBackendSync } from './core/useBackendSync';
import { useSnapshots } from './core/useSnapshots';
import { useAnimationLibrary } from './core/useAnimationLibrary';
import {
  applyLibraryEntry,
  pasteOntoObjects,
  type AnimationLibraryEntry,
} from './core/animationLibrary';
import {
  backupFilename,
  isLibraryBackup,
  makeLibraryBackup,
  pageExportFilename,
  prepareImportedProject,
  projectExportFilename,
  validateLibraryBackup,
  type LibraryBackup,
  type ProjectSnapshot,
} from './core/backup';
import { pageToSvg } from './core/exportPage';
import {
  buildScrollyHtml,
  embedProjectImages,
  extractScrollySteps,
  scrollyFilename,
} from './core/scrolly';
import {
  cloneProject,
  createDrawingObject,
  createObject,
  createPage,
  createProject,
  sampleProject,
  validateProjectDetailed,
  serializeProject,
  uid,
} from './core/project';
import { strokeLength, strokePath, thinPoints } from './core/drawing';
import {
  MAX_PAGE_DEPTH,
  childPages,
  deletePageReparenting,
  movePage,
  movePageError,
  pageDepth,
  pagePath,
  pagePathLabel,
  portalLinkError,
} from './core/pages';
import { toggleMarkdownTask } from './core/markdown';
import {
  addPageGroup,
  deletePageGroup,
  documentPageMarkdown,
  isDocumentPage,
  markdownStats,
  movePageToGroup,
  pageBackgroundCss,
  renamePageGroup,
  setPageGroupCollapsed,
  setPageGroupColor,
} from './core/pageFeatures';
import { connectionMounted, culledObjectIds } from './core/culling';
import {
  pruneDanglingTriggers,
  remapDuplicatedTriggers,
  resolveTriggerMotion,
} from './core/triggers';
import {
  boundsOf,
  enteringAtStep,
  fitCamera,
  hasObjectMotion,
  interpolateCamera,
  motionOverrideTotalMs,
  objectMotionTotalMs,
  revealedAtStep,
  sampleKeyframes,
  sampleMotionOverride,
  sampleObjectMotion,
  sampleToStyle,
} from './core/animation';
import type {
  AnimationTrigger,
  CodeTrigger,
  Group,
  ObjectAnimation,
  ObjectKeyframes,
  ObjectType,
  Page,
  PageBackground,
  PageKind,
  Project,
  StructureConfig,
  StudioObject,
  Vec2,
} from './core/types';

const PEN_COLORS = ['#ffb020', '#ff6b7a', '#4f6df5', '#0ea47a', '#f4f4f8', '#7c5cff'];

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

type DragState =
  | {
      kind: 'pan';
      startX: number;
      startY: number;
      view: Viewport;
      startTime: number;
      altKey: boolean;
      closeOverlayOnTap: boolean;
    }
  | {
      kind: 'move';
      ids: string[];
      startX: number;
      startY: number;
      orig: Map<string, StudioObject>;
      snapshot: Project;
      moved: boolean;
    }
  | { kind: 'resize'; id: string; startX: number; startY: number; orig: StudioObject; snapshot: Project; moved: boolean }
  | { kind: 'marquee'; startX: number; startY: number; curX: number; curY: number }
  | { kind: 'draw'; points: Vec2[]; pressures: number[]; usedPen: boolean };

export default function App() {
  const store = useProjectStore();
  const { project } = store;
  const sync = useBackendSync(project, store.loadProject);
  const snapshots = useSnapshots(project);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  /* Theme (Leklaro default / Dark / Light) — CSS variables via
     data-theme on <html>; persisted per browser. Chrome only: page
     backgrounds and object colors are user content, never rethemed. */
  const [theme, setTheme] = useState<ThemeId>(() => {
    try { return parseTheme(localStorage.getItem(THEME_STORAGE_KEY)); }
    catch { return parseTheme(null); }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_STORAGE_KEY, theme); }
    catch { /* private mode: theme just won't persist */ }
  }, [theme]);
  /* Floating 3D logo badge for presentation — position/size/visibility
     persist per browser (ves.logo3d.v1). */
  const [logoSettings, setLogoSettings] = useState<Logo3dSettings>(() => {
    try { return parseLogo3dSettings(localStorage.getItem(LOGO3D_STORAGE_KEY)); }
    catch { return parseLogo3dSettings(null); }
  });
  useEffect(() => {
    try { localStorage.setItem(LOGO3D_STORAGE_KEY, serializeLogo3dSettings(logoSettings)); }
    catch { /* private mode: badge position just won't persist */ }
  }, [logoSettings]);
  const exportMenuRef = useDismiss<HTMLSpanElement>(exportMenuOpen, () => setExportMenuOpen(false));
  const moreMenuRef = useDismiss<HTMLSpanElement>(moreMenuOpen, () => setMoreMenuOpen(false));
  const [dragOver, setDragOver] = useState(false);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState('');
  const [searchNonce, setSearchNonce] = useState(0);
  /* Panel layout (dock/float/hide/resize) — persisted per browser. */
  const [panelLayout, setPanelLayout] = useState<PanelLayout>(() => {
    try { return parsePanelLayout(localStorage.getItem(PANEL_LAYOUT_STORAGE_KEY)); }
    catch { return resetPanelLayout(); }
  });
  /** Tablet/narrow: panels overlay the canvas; which drawers are open is
   *  session state (they start closed so the canvas gets the screen). */
  const [overlayOpen, setOverlayOpen] = useState<Record<PanelId, boolean>>({ left: false, right: false });
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [longPressId, setLongPressId] = useState<string | null>(null);
  const [draftPenWidth, setDraftPenWidth] = useState<number | null>(null);
  useEffect(() => {
    try { localStorage.setItem(PANEL_LAYOUT_STORAGE_KEY, serializePanelLayout(panelLayout)); }
    catch { /* private mode: layout just won't persist */ }
  }, [panelLayout]);
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const isNarrow = isOverlayViewport(viewportWidth);
  const panelVisible = (id: PanelId) =>
    panelLayout[id].visible && (!isNarrow || overlayOpen[id]);
  const updatePanel = (id: PanelId, next: PanelState) =>
    setPanelLayout((cur) => ({ ...cur, [id]: next }));
  const showPanel = (id: PanelId) => {
    setPanelLayout((cur) => ({ ...cur, [id]: { ...cur[id], visible: true } }));
    if (isNarrow) setOverlayOpen((cur) => ({ ...cur, [id]: true }));
  };
  const hidePanel = (id: PanelId) => {
    setPanelLayout((cur) => ({ ...cur, [id]: { ...cur[id], visible: false } }));
    setOverlayOpen((cur) => ({ ...cur, [id]: false }));
  };
  const togglePanelById = (id: PanelId) => {
    if (isNarrow) {
      if (overlayOpen[id]) setOverlayOpen((cur) => ({ ...cur, [id]: false }));
      else showPanel(id);
    } else if (panelLayout[id].visible) hidePanel(id);
    else showPanel(id);
  };
  const toggleBothPanels = () => {
    const anyVisible = panelVisible('left') || panelVisible('right');
    if (anyVisible) { hidePanel('left'); hidePanel('right'); }
    else { showPanel('left'); showPanel('right'); }
  };
  const resetLayout = () => {
    setPanelLayout(resetPanelLayout());
    setOverlayOpen({ left: false, right: false });
  };
  const openSearch = (initialQuery = '') => {
    setSearchInitialQuery(initialQuery);
    setSearchNonce((n) => n + 1);
    setSearchOpen(true);
  };
  const panelActionsRef = useRef({ togglePanelById, toggleBothPanels });
  panelActionsRef.current = { togglePanelById, toggleBothPanels };
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [pluginsInitialTab, setPluginsInitialTab] = useState<'installed' | 'marketplace'>('installed');
  /** 📖 Docs overlay: article id when open, null closed. Project state is
   *  untouched underneath, so closing returns exactly where you were. */
  const [docsArticleId, setDocsArticleId] = useState<string | null>(null);
  /** 🎓 Quiz Mode overlay. quizNonce remounts it per open (fresh start
      screen / initial filter); project.id in the key remounts it when
      the German sample replaces the project underneath. */
  const [quizOpen, setQuizOpen] = useState(false);
  const [quizInitialMode, setQuizInitialMode] = useState<QuizModeFilter>('all');
  const [quizNonce, setQuizNonce] = useState(0);
  /** ⌨️ Dommand panel + 📕/🌐 PDF/HTML import dialog. */
  const [dommandOpen, setDommandOpen] = useState(false);
  const [dommandInitial, setDommandInitial] = useState<string | null>(null);
  const [fileImport, setFileImport] = useState<{ file: File; kind: 'pdf' | 'html' } | null>(null);
  /** 🎨 Customization builder: null closed; editingId set when editing an
   *  existing structure object. nonce remounts the window per open. */
  const [builder, setBuilder] = useState<{
    editingId: string | null;
    initial: StructureConfig | null;
    nonce: number;
    /** Implode mode: Done replaces these objects with one structure. */
    implodeIds?: string[] | null;
    implodeObjects?: StudioObject[] | null;
  } | null>(null);
  /** Assets manager: closed, inserting a new image, or replacing one. */
  /** Bumped on asset upload/delete so canvas images refetch (see ObjectView). */
  const [imageEpoch, setImageEpoch] = useState(0);
  const [assetsMode, setAssetsMode] = useState<
    | { kind: 'insert' }
    | { kind: 'replace'; objectId: string }
    | null
  >(null);
  const [highlightIds, setHighlightIds] = useState<string[]>([]);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const highlightTimer = useRef<number | null>(null);
  /** Library-search jump waiting for the target project to load. */
  const pendingJump = useRef<{ pageId: string | null; objectId: string | null } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /** Group the user has double-clicked into: members select individually. */
  const [enteredGroupId, setEnteredGroupId] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [view, setView] = useState<Viewport>({ x: 40, y: 30, scale: 1 });
  /** Canvas element + its size, for viewport culling (core/culling.ts). */
  const [canvasEl, setCanvasEl] = useState<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number } | null>(null);
  /** Objects in an active move/resize drag: never culled mid-drag. */
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  /** Nested-workspace navigation: visited-page stack (Back) and per-page
   *  cameras. UI state only — deliberately not stored in the project file. */
  const [pageHistory, setPageHistory] = useState<string[]>([]);
  const pageCameras = useRef(new Map<string, Viewport>());
  const viewRef = useRef(view);
  viewRef.current = view;
  /** Latest project for async completions (image uploads). */
  const projectRef = useRef(project);
  projectRef.current = project;
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [penWidth, setPenWidth] = useState(3);
  const [draftStroke, setDraftStroke] = useState<Vec2[] | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [presenting, setPresenting] = useState(false);
  /** Editor animation playback: objects animating since startedAt (ms).
   *  `overrides` carries script-requested animations (studio.animate). */
  const [playback, setPlayback] = useState<{
    ids: string[];
    startedAt: number;
    overrides?: Record<string, ObjectAnimation | ObjectKeyframes>;
  } | null>(null);
  /* ---------- Keyframe timeline ---------- */
  const [timelineOpen, setTimelineOpen] = useState(false);
  /**
   * Live multi-object scrub pose from the timeline: every timeline object
   * sampled at one shared absolute playhead (ms from reveal, so each
   * object's delay/repeat applies). Never mutates the model.
   */
  const [timelineScrub, setTimelineScrub] = useState<{
    ids: string[];
    elapsedMs: number;
  } | null>(null);
  const handleTimelineScrub = useCallback(
    (ids: string[] | null, elapsedMs: number | null) => {
      setTimelineScrub((cur) => {
        if (ids === null || elapsedMs === null || ids.length === 0) {
          return cur === null ? cur : null;
        }
        if (
          cur &&
          cur.elapsedMs === elapsedMs &&
          cur.ids.length === ids.length &&
          cur.ids.every((id, i) => id === ids[i])
        ) {
          return cur;
        }
        return { ids, elapsedMs };
      });
    },
    [],
  );
  /* ---------- Code Studio ---------- */
  const [codeStudioOpen, setCodeStudioOpen] = useState(false);
  const [codeTarget, setCodeTarget] = useState<CodeTarget>({ kind: 'project' });
  const [codeToast, setCodeToast] = useState<{
    text: string;
    level: 'log' | 'warn' | 'error';
  } | null>(null);
  const codeToastTimer = useRef<number | null>(null);
  const [codeAnimateSignal, setCodeAnimateSignal] = useState<CodeAnimateSignal | null>(null);
  const presentingRef = useRef(false);
  presentingRef.current = presenting;
  const [previewStepIndex, setPreviewStepIndex] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(0);
  /** Editor preview of a structure's item step-reveal (inspector ▶). */
  const [structurePreview, setStructurePreview] = useState<{
    id: string;
    startedAt: number;
    count: number;
    countAt: number;
  } | null>(null);
  const viewTween = useRef<number | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const drag = useRef<DragState | null>(null);
  const spaceDown = useRef(false);
  // Manual double-click detection: pointer capture on the canvas retargets
  // click/dblclick away from objects, so the native dblclick never fires.
  const lastObjectTap = useRef<{ id: string; time: number } | null>(null);
  const doubleClickRef = useRef<(obj: StudioObject) => void>(() => {});
  /* Touch: active touch pointers (pinch), long-press timer, bg double-tap. */
  const touchPointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<PinchStart | null>(null);
  const longPressRef = useRef<{ timer: number; pointerId: number; x: number; y: number } | null>(null);
  const lastBgTap = useRef<{ time: number; x: number; y: number } | null>(null);

  const page: Page = useMemo(
    () => project.pages.find((p) => p.id === project.activePageId) ?? project.pages[0],
    [project],
  );
  const objectsById = useMemo(
    () => new Map(page.objects.map((o) => [o.id, o])),
    [page.objects],
  );
  const groupById = useMemo(() => new Map(page.groups.map((g) => [g.id, g])), [page.groups]);
  const pageNameById = useMemo(
    () => new Map(project.pages.map((pg) => [pg.id, pg.name])),
    [project.pages],
  );
  /** 📊 Live data: project-wide slider variables for {{bindings}}. */
  const variableScope = useMemo(() => collectVariables(project), [project]);
  const duplicateSliderIds = useMemo(
    () => new Set(variableScope.sliders.filter((r) => r.duplicate).map((r) => r.objectId)),
    [variableScope],
  );
  const selectedObjects = useMemo(
    () => page.objects.filter((o) => selectedIds.includes(o.id)),
    [page.objects, selectedIds],
  );
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  /** Note (document) pages replace the canvas with a Markdown editor. */
  const onDocumentPage = isDocumentPage(page);
  const highlightSet = useMemo(() => new Set(highlightIds), [highlightIds]);

  /* Track canvas size for culling; ResizeObserver covers window resizes,
     panel toggles, and the Code Studio drawer opening/closing. */
  useEffect(() => {
    if (!canvasEl) return;
    const measure = () => {
      const rect = canvasEl.getBoundingClientRect();
      setCanvasSize((cur) =>
        cur && cur.width === rect.width && cur.height === rect.height
          ? cur
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvasEl);
    return () => observer.disconnect();
  }, [canvasEl]);

  /**
   * Viewport culling: on large pages only mount objects near the screen.
   * The keep-set protects everything correctness depends on being mounted:
   * the selection (incl. whole selected groups), the active drag/resize,
   * the connect-mode source, animation playback, and the search-jump
   * highlight (which also selects + frames its target). Marquee selection
   * and all other interactions operate on the model, not the DOM, so
   * culled objects still select/group/delete normally. Null = small page,
   * mount everything (legacy behavior).
   */
  const mountedIds = useMemo(() => {
    const keep = new Set<string>([...selectedIds, ...highlightIds, ...draggingIds]);
    if (connectFrom) keep.add(connectFrom);
    if (playback) for (const id of playback.ids) keep.add(id);
    if (timelineScrub) for (const id of timelineScrub.ids) keep.add(id);
    return culledObjectIds(page.objects, view, canvasSize, { keepIds: keep });
  }, [page.objects, view, canvasSize, selectedIds, highlightIds, draggingIds, connectFrom, playback, timelineScrub]);

  /**
   * Switch the active page (nested-workspace navigation): remember the
   * current page's camera, restore the target's, push Back history.
   * Navigation is not a document edit, so it uses replace (no undo step).
   */
  const navigateToPage = useCallback(
    (pageId: string, opts: { pushHistory?: boolean; baseProject?: Project } = {}) => {
      const base = opts.baseProject ?? project;
      if (!base.pages.some((pg) => pg.id === pageId)) return;
      if (base.activePageId === pageId && !opts.baseProject) return;
      pageCameras.current.set(base.activePageId, viewRef.current);
      if (opts.pushHistory !== false && base.activePageId !== pageId) {
        setPageHistory((h) => [...h.slice(-49), base.activePageId]);
      }
      store.replace({ ...base, activePageId: pageId });
      setView(pageCameras.current.get(pageId) ?? { x: 40, y: 30, scale: 1 });
      setSelectedIds([]);
      setEnteredGroupId(null);
      setConnectFrom(null);
      if (base.pages.find((pg) => pg.id === pageId)?.kind === 'document') {
        // Canvas-only modes do not follow onto a note page.
        setDrawMode(false);
        setTimelineOpen(false);
      }
      setPreviewStepIndex(null);
      setPlayback(null);
    },
    // clearSelection is stable; store.replace is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, store],
  );

  const goBackPage = useCallback(() => {
    setPageHistory((h) => {
      const prev = h[h.length - 1];
      if (prev && project.pages.some((pg) => pg.id === prev)) {
        // Defer navigation out of the state updater.
        window.setTimeout(() => navigateToPage(prev, { pushHistory: false }), 0);
        return h.slice(0, -1);
      }
      return h;
    });
  }, [navigateToPage, project.pages]);

  // A different project (library open / import / new / sample) resets
  // navigation memory so Back/cameras never leak across projects.
  const lastProjectId = useRef(project.id);
  useEffect(() => {
    if (lastProjectId.current !== project.id) {
      lastProjectId.current = project.id;
      setPageHistory([]);
      pageCameras.current.clear();
    }
  }, [project.id]);

  const isVisible = useCallback(
    (o: StudioObject) => o.visible !== false && (!o.groupId || groupById.get(o.groupId)?.visible !== false),
    [groupById],
  );
  const isLocked = useCallback(
    (o: StudioObject) => o.locked === true || (!!o.groupId && groupById.get(o.groupId)?.locked === true),
    [groupById],
  );

  /** Expand ids to whole groups (unless that group is currently entered). */
  const expandToGroups = useCallback(
    (ids: string[]): string[] => {
      const out = new Set<string>();
      for (const id of ids) {
        const obj = page.objects.find((o) => o.id === id);
        if (!obj) continue;
        if (obj.groupId && obj.groupId !== enteredGroupId) {
          for (const m of page.objects) if (m.groupId === obj.groupId) out.add(m.id);
        } else {
          out.add(obj.id);
        }
      }
      return [...out];
    },
    [page.objects, enteredGroupId],
  );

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

  /** Commit several object edits as one undo step (timeline stagger/align). */
  const updateObjectsMany = useCallback(
    (objs: StudioObject[], coalesceKey?: string) => {
      if (objs.length === 0) return;
      const byId = new Map(objs.map((o) => [o.id, o]));
      updatePage(
        { ...page, objects: page.objects.map((o) => byId.get(o.id) ?? o) },
        coalesceKey,
      );
    },
    [page, updatePage],
  );

  /**
   * Slider drag/keyboard (editor or presentation, any page): writes the
   * new value into the slider object so bindings/chart rows re-render
   * live. Coalesced — a whole drag is one undo step. The value persists
   * in the project (autosave/sync), like any other edit.
   */
  const handleSliderValue = useCallback(
    (pageId: string, obj: StudioObject, value: number) => {
      const config = normalizeSlider(obj.properties.slider);
      if (!config || config.value === value) return;
      const next: StudioObject = {
        ...obj,
        properties: { ...obj.properties, slider: { ...config, value } },
      };
      store.commit(
        {
          ...project,
          pages: project.pages.map((pg) =>
            pg.id === pageId
              ? { ...pg, objects: pg.objects.map((o) => (o.id === obj.id ? next : o)) }
              : pg,
          ),
        },
        `slider-${obj.id}`,
      );
    },
    [project, store],
  );
  const stableSliderValue = useCallback(
    (obj: StudioObject, value: number) => handleSliderValue(page.id, obj, value),
    [handleSliderValue, page.id],
  );

  const clearSelection = useCallback(() => {
    setSelectedIds([]);
    setEnteredGroupId(null);
  }, []);

  /** Select ids (group-expanded); additive toggles them in/out. */
  const selectIds = useCallback(
    (ids: string[], additive: boolean) => {
      const expanded = expandToGroups(ids);
      if (!additive) {
        setSelectedIds(expanded);
        return;
      }
      setSelectedIds((cur) => {
        const allIn = expanded.every((id) => cur.includes(id));
        return allIn
          ? cur.filter((id) => !expanded.includes(id))
          : [...new Set([...cur, ...expanded])];
      });
    },
    [expandToGroups],
  );

  /* ---------- object actions ---------- */

  /** Visible world rect, for spawn placement (core/spawn.ts). */
  const viewportWorldRect = useCallback((): SpawnRect => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    if (!rect) return { x: 0, y: 0, width: 900, height: 600 };
    return {
      x: -v.x / v.scale,
      y: -v.y / v.scale,
      width: rect.width / v.scale,
      height: rect.height / v.scale,
    };
  }, []);

  const addObject = (type: ObjectType, shape?: 'rect' | 'circle') => {
    if (onDocumentPage) {
      setSearchNote('📝 Note pages hold Markdown, not objects — switch to a canvas page to add objects.');
      return;
    }
    if (type === 'image') {
      // Upload / pick from the asset library / paste a URL there.
      setAssetsMode({ kind: 'insert' });
      return;
    }
    let obj = createObject(type, { x: 0, y: 0 });
    if (type === 'slider') {
      // Fresh variable name so a second slider never silently shadows.
      const taken = new Set(variableScope.sliders.map((r) => r.config.name));
      let name = 'value';
      let n = 2;
      while (taken.has(name)) { name = `value${n}`; n += 1; }
      const slider = { ...defaultSlider(name), label: name === 'value' ? 'Value' : `Value ${n - 1}` };
      obj = { ...obj, properties: { ...obj.properties, text: slider.label, slider } };
    }
    if (type === 'shape' && shape) {
      obj = { ...obj, properties: { ...obj.properties, shape, text: shape === 'circle' ? 'Idea' : 'Block' } };
    }
    // Spawn near viewport center without stacking on existing objects;
    // the new object is selected, which also keeps it un-culled.
    const position = findSpawnPosition(
      page.objects.map((o) => ({ ...o.position, ...o.size })),
      viewportWorldRect(),
      obj.size,
    );
    obj = { ...obj, position };
    updatePage({ ...page, objects: [...page.objects, obj] });
    setSelectedIds([obj.id]);
    setEnteredGroupId(null);
    setDrawMode(false);
  };

  /* ---------- 🎨 Customization: Structure Builder ---------- */

  const openCustomization = useCallback(
    (initial: StructureConfig | null = null, editingId: string | null = null) => {
      setBuilder({ editingId, initial, nonce: Date.now() });
    },
    [],
  );

  const editStructureObject = useCallback(
    (obj: StudioObject) => {
      const config = normalizeStructure(obj.properties.structure);
      openCustomization(config ? cloneStructure(config) : null, obj.id);
      setSelectedIds([obj.id]);
    },
    [openCustomization],
  );

  /**
   * 💥 Explode a structure into native editable objects (one undo step).
   * External connections/triggers retarget to the representative
   * (title/center) object; story steps expand to the whole group.
   */
  const explodeStructureObject = useCallback(
    (obj: StudioObject) => {
      if (isLocked(obj)) {
        setSearchNote('🔒 Unlock the structure before exploding it.');
        return;
      }
      const result = explodeStructure(obj);
      if (!result) {
        setSearchNote('That structure config is invalid — double-click to rebuild it first.');
        return;
      }
      const idx = page.objects.findIndex((o) => o.id === obj.id);
      const objects = page.objects
        .filter((o) => o.id !== obj.id)
        .map((o) =>
          o.properties.triggers
            ? {
                ...o,
                properties: {
                  ...o.properties,
                  triggers: o.properties.triggers.map((tr) =>
                    tr.action.targetId === obj.id
                      ? { ...tr, action: { ...tr.action, targetId: result.representativeId } }
                      : tr,
                  ),
                },
              }
            : o,
        );
      // Representative's inherited triggers may target the old structure id.
      for (const o of result.objects) {
        if (o.properties.triggers) {
          o.properties = {
            ...o.properties,
            triggers: o.properties.triggers.map((tr) =>
              tr.action.targetId === obj.id
                ? { ...tr, action: { ...tr.action, targetId: undefined } }
                : tr,
            ),
          };
        }
      }
      objects.splice(Math.max(0, idx), 0, ...result.objects);
      const seenConn = new Set<string>();
      const connections = [
        ...page.connections
          .filter((c) => c.fromId !== obj.id && c.toId !== obj.id)
          .map((c) => c),
        ...page.connections
          .filter((c) => c.fromId === obj.id || c.toId === obj.id)
          .map((c) => ({
            ...c,
            fromId: c.fromId === obj.id ? result.representativeId : c.fromId,
            toId: c.toId === obj.id ? result.representativeId : c.toId,
          })),
        ...result.connections,
      ].filter((c) => {
        if (c.fromId === c.toId) return false;
        const key = `${c.fromId}->${c.toId}:${c.label ?? ''}`;
        if (seenConn.has(key)) return false;
        seenConn.add(key);
        return true;
      });
      updatePage({
        ...page,
        objects,
        groups: [...page.groups, result.group],
        connections,
        steps: (page.steps ?? []).map((step) => ({
          ...step,
          objectIds: step.objectIds.flatMap((id) =>
            id === obj.id ? result.objects.map((o) => o.id) : [id],
          ),
        })),
      });
      setSelectedIds(result.objects.map((o) => o.id));
      setEnteredGroupId(null);
      setSearchNote(
        `💥 Exploded “${result.config.title}” into ${result.objects.length} editable objects (grouped — ungroup to edit freely, or convert back to restore it exactly).`,
      );
    },
    [page, isLocked, updatePage],
  );

  /**
   * 🎨 Implode: replace `ids` with one structure object (one undo step).
   * External connections/triggers retarget to the new structure; internal
   * connections drop; steps collapse to the structure id.
   */
  const implodeToStructure = useCallback(
    (
      config: StructureConfig,
      ids: string[],
      boundsOverride?: { x: number; y: number; width: number; height: number },
    ) => {
      const removed = page.objects.filter((o) => ids.includes(o.id));
      if (removed.length === 0) return;
      if (removed.some((o) => isLocked(o))) {
        setSearchNote('🔒 Unlock the selected objects before converting them to a structure.');
        return;
      }
      const removedIds = new Set(removed.map((o) => o.id));
      const bounds = boundsOverride ?? selectionBounds(removed);
      const representative =
        removed.find((o) => o.properties.explodedFrom) ?? removed[0];
      const inheritedTriggers = removed
        .flatMap((o) => o.properties.triggers ?? [])
        .map((tr) =>
          tr.action.targetId && removedIds.has(tr.action.targetId)
            ? { ...tr, action: { ...tr.action, targetId: undefined } }
            : tr,
        )
        .slice(0, 8);
      const structureObj = createObject(
        'structure',
        { x: bounds.x, y: bounds.y },
        {
          size: {
            width: Math.max(240, bounds.width),
            height: Math.max(160, bounds.height),
          },
          properties: {
            text: config.title,
            fontSize: 16,
            color: '#f4f4f8',
            structure: config,
            ...(representative.properties.animation
              ? { animation: representative.properties.animation }
              : {}),
            ...(representative.properties.keyframes
              ? { keyframes: representative.properties.keyframes }
              : {}),
            ...(representative.properties.code
              ? {
                  code: representative.properties.code,
                  codeTrigger: representative.properties.codeTrigger,
                }
              : {}),
            ...(inheritedTriggers.length > 0 ? { triggers: inheritedTriggers } : {}),
          },
        },
      );
      const idx = Math.min(...removed.map((o) => page.objects.indexOf(o)));
      const objects = page.objects
        .filter((o) => !removedIds.has(o.id))
        .map((o) =>
          o.properties.triggers
            ? {
                ...o,
                properties: {
                  ...o.properties,
                  triggers: o.properties.triggers.map((tr) =>
                    tr.action.targetId && removedIds.has(tr.action.targetId)
                      ? { ...tr, action: { ...tr.action, targetId: structureObj.id } }
                      : tr,
                  ),
                },
              }
            : o,
        );
      objects.splice(Math.max(0, idx), 0, structureObj);
      const seenConn = new Set<string>();
      const connections = page.connections
        .map((c) => ({
          ...c,
          fromId: removedIds.has(c.fromId) ? structureObj.id : c.fromId,
          toId: removedIds.has(c.toId) ? structureObj.id : c.toId,
        }))
        .filter((c) => {
          if (c.fromId === c.toId) return false;
          const key = `${c.fromId}->${c.toId}:${c.label ?? ''}`;
          if (seenConn.has(key)) return false;
          seenConn.add(key);
          return true;
        });
      const pruned = pruneGroups(objects, page.groups);
      updatePage({
        ...page,
        objects: pruned.objects,
        groups: pruned.groups,
        connections,
        steps: (page.steps ?? []).map((step) => ({
          ...step,
          objectIds: [
            ...new Set(
              step.objectIds.map((id) => (removedIds.has(id) ? structureObj.id : id)),
            ),
          ],
        })),
      });
      setSelectedIds([structureObj.id]);
      setEnteredGroupId(null);
      setSearchNote(
        `🎨 Converted ${removed.length} object(s) into one ${STRUCTURE_META[config.kind].label} structure “${config.title}”.`,
      );
    },
    [page, isLocked, updatePage],
  );

  /** Open the builder in implode mode, prefilled by inference/snapshot. */
  const convertSelectionToStructure = useCallback(
    (ids: string[]) => {
      const objects = page.objects.filter((o) => ids.includes(o.id));
      if (objects.length === 0) return;
      if (objects.some((o) => isLocked(o))) {
        setSearchNote('🔒 Unlock the selected objects before converting them to a structure.');
        return;
      }
      const snapshot = explodedSnapshotFor(page, ids);
      const group = page.groups.find((g) =>
        objects.some((o) => o.groupId === g.id),
      );
      const initial = snapshot
        ? cloneStructure(snapshot.config)
        : inferStructureConfig(objects, suggestStructureKind(objects), group?.name);
      setBuilder({
        editingId: null,
        initial,
        nonce: Date.now(),
        implodeIds: ids,
        implodeObjects: objects,
      });
      setSearchNote(
        snapshot
          ? '🎨 This group came from an exploded structure — Done restores it exactly (or pick another kind to re-infer).'
          : '🎨 Pick a structure kind — items were inferred from the selection in reading order. Done replaces the selection.',
      );
    },
    [page, isLocked],
  );

  /** One-click exact restore for an exploded group/selection. */
  const restoreExplodedStructure = useCallback(
    (ids: string[]) => {
      const snapshot = explodedSnapshotFor(page, ids);
      if (!snapshot) {
        setSearchNote('No exploded-structure snapshot on this selection — use Convert to structure instead.');
        return;
      }
      // Restore replaces the whole exploded group when we can find it.
      const group = page.groups.find(
        (g) => g.explodedFrom && page.objects.some((o) => ids.includes(o.id) && o.groupId === g.id),
      );
      const replaceIds = group
        ? page.objects.filter((o) => o.groupId === group.id).map((o) => o.id)
        : ids;
      implodeToStructure(cloneStructure(snapshot.config), replaceIds, snapshot.bounds);
    },
    [page, implodeToStructure],
  );

  /** Builder Done: insert as ONE object, or update the edited object. */
  const handleBuilderDone = useCallback(
    (config: StructureConfig) => {
      const current = projectRef.current;
      const active =
        current.pages.find((pg) => pg.id === current.activePageId) ?? current.pages[0];
      if (isDocumentPage(active)) {
        setSearchNote('📝 Note pages hold Markdown, not objects — switch to a canvas page first.');
        return;
      }
      if (builder?.implodeIds && builder.implodeIds.length > 0) {
        const snapshot = explodedSnapshotFor(active, builder.implodeIds);
        const exact =
          snapshot && snapshot.config.kind === config.kind ? snapshot.bounds : undefined;
        implodeToStructure(config, builder.implodeIds, exact);
        setBuilder(null);
        return;
      }
      const editingId = builder?.editingId ?? null;
      const existing = editingId
        ? active.objects.find((o) => o.id === editingId)
        : undefined;
      if (existing) {
        const kindChanged =
          normalizeStructure(existing.properties.structure)?.kind !== config.kind;
        updateObject({
          ...existing,
          ...(kindChanged ? { size: { ...STRUCTURE_META[config.kind].defaultSize } } : {}),
          properties: { ...existing.properties, text: config.title, structure: config },
        });
        setSelectedIds([existing.id]);
        setSearchNote(
          `🎨 Updated ${STRUCTURE_META[config.kind].label} “${config.title}”.`,
        );
      } else {
        const size = { ...STRUCTURE_META[config.kind].defaultSize };
        const position = findSpawnPosition(
          active.objects.map((o) => ({ ...o.position, ...o.size })),
          viewportWorldRect(),
          size,
        );
        const obj = createObject('structure', position, {
          size,
          properties: {
            text: config.title,
            fontSize: 16,
            color: '#f4f4f8',
            structure: config,
          },
        });
        store.commit({
          ...current,
          pages: current.pages.map((pg) =>
            pg.id === active.id ? { ...pg, objects: [...pg.objects, obj] } : pg,
          ),
        });
        setSelectedIds([obj.id]);
        setEnteredGroupId(null);
        setDrawMode(false);
        setSearchNote(
          `🎨 Added ${STRUCTURE_META[config.kind].label} “${config.title}” as one object. Double-click to edit.`,
        );
      }
      setBuilder(null);
    },
    [builder, store, updateObject, viewportWorldRect, implodeToStructure],
  );

  /* ---------- image assets ---------- */

  /** Build an image object for an uploaded asset at a world position. */
  const imageObjectForAsset = useCallback(
    (asset: AssetMetadata, center: Vec2): StudioObject => {
      const size = fitImageSize(asset.width, asset.height);
      const alt = asset.filename.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      return createObject(
        'image',
        { x: center.x - size.width / 2, y: center.y - size.height / 2 },
        { size, properties: { src: asset.ref, text: '', alt } },
      );
    },
    [],
  );

  /**
   * Append image objects to the active page in one undo step + select.
   * Each is nudged to the nearest free-ish spot around its intended
   * center (drop point / paste center / viewport center) so repeated
   * inserts don't stack exactly; batch members avoid each other too.
   */
  const insertImageObjects = useCallback(
    (objects: StudioObject[]) => {
      if (objects.length === 0) return;
      const current = projectRef.current;
      const active =
        current.pages.find((pg) => pg.id === current.activePageId) ?? current.pages[0];
      if (isDocumentPage(active)) {
        setSearchNote('📝 Note pages hold Markdown, not images — switch to a canvas page to add images.');
        return;
      }
      const placed: SpawnRect[] = active.objects.map((o) => ({ ...o.position, ...o.size }));
      const viewport = viewportWorldRect();
      const positioned = objects.map((obj) => {
        const position = findSpawnPosition(placed, viewport, obj.size, {
          preferredCenter: {
            x: obj.position.x + obj.size.width / 2,
            y: obj.position.y + obj.size.height / 2,
          },
        });
        placed.push({ ...position, ...obj.size });
        return { ...obj, position };
      });
      store.commit({
        ...current,
        pages: current.pages.map((pg) =>
          pg.id === active.id ? { ...pg, objects: [...pg.objects, ...positioned] } : pg,
        ),
      });
      setSelectedIds(positioned.map((o) => o.id));
      setEnteredGroupId(null);
      setDrawMode(false);
    },
    [store, viewportWorldRect],
  );

  const canvasCenterWorld = useCallback((): Vec2 => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    return rect
      ? { x: (rect.width / 2 - v.x) / v.scale, y: (rect.height / 2 - v.y) / v.scale }
      : { x: 300, y: 220 };
  }, []);

  /**
   * Upload image files to the asset library and insert them at `center`
   * (cascading when several). Validation is by content on the backend;
   * problems are reported, successes still land.
   */
  const uploadAndInsertImages = useCallback(
    async (files: File[], center: Vec2) => {
      const objects: StudioObject[] = [];
      const problems: string[] = [];
      for (const [index, file] of files.entries()) {
        const problem = imageFileProblem(file);
        if (problem) {
          problems.push(problem);
          continue;
        }
        try {
          const asset = await api.uploadAsset(file, file.name);
          objects.push(
            imageObjectForAsset(asset, {
              x: center.x + index * 28,
              y: center.y + index * 28,
            }),
          );
        } catch (err) {
          problems.push(
            err instanceof ApiError && err.isOffline
              ? 'Backend offline — start it to upload images (they live in the backend library).'
              : `“${file.name}”: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      insertImageObjects(objects);
      if (problems.length > 0) {
        setSearchNote(
          `${objects.length > 0 ? `Added ${objects.length} image(s). ` : ''}${problems.join(' ')}`,
        );
      }
    },
    [imageObjectForAsset, insertImageObjects],
  );

  /** Swap an image object's source for an asset, keeping its frame width
   *  and adjusting height to the new aspect ratio. */
  const replaceImageWithAsset = useCallback(
    (objectId: string, asset: AssetMetadata) => {
      const current = projectRef.current;
      const pages = current.pages.map((pg) => ({
        ...pg,
        objects: pg.objects.map((o) => {
          if (o.id !== objectId) return o;
          const aspect =
            asset.width && asset.height ? asset.height / asset.width : null;
          const height = aspect
            ? Math.min(900, Math.max(24, Math.round(o.size.width * aspect)))
            : o.size.height;
          return {
            ...o,
            size: { width: o.size.width, height },
            properties: {
              ...o.properties,
              src: asset.ref,
              alt:
                o.properties.alt ||
                asset.filename.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim(),
            },
          };
        }),
      }));
      store.commit({ ...current, pages });
    },
    [store],
  );

  const insertImageUrl = useCallback(
    (url: string) => {
      const center = canvasCenterWorld();
      const obj = createObject(
        'image',
        { x: center.x - 150, y: center.y - 100 },
        { properties: { src: url, text: '', alt: '' } },
      );
      insertImageObjects([obj]);
    },
    [canvasCenterWorld, insertImageObjects],
  );

  const replaceImageWithUrl = useCallback(
    (objectId: string, url: string) => {
      const current = projectRef.current;
      store.commit({
        ...current,
        pages: current.pages.map((pg) => ({
          ...pg,
          objects: pg.objects.map((o) =>
            o.id === objectId
              ? { ...o, properties: { ...o.properties, src: url } }
              : o,
          ),
        })),
      });
    },
    [store],
  );

  const replaceImageByUpload = useCallback(
    async (object: StudioObject, file: File) => {
      const problem = imageFileProblem(file);
      if (problem) {
        window.alert(problem);
        return;
      }
      try {
        const asset = await api.uploadAsset(file, file.name);
        replaceImageWithAsset(object.id, asset);
      } catch (err) {
        window.alert(
          err instanceof ApiError && err.isOffline
            ? 'Backend offline — start it to upload images.'
            : err instanceof Error
              ? err.message
              : String(err),
        );
      }
    },
    [replaceImageWithAsset],
  );

  /** Remove groups left with <2 members; clear their members' groupId. */
  const pruneGroups = (objects: StudioObject[], groups: Group[]): { objects: StudioObject[]; groups: Group[] } => {
    const count = new Map<string, number>();
    for (const o of objects) if (o.groupId) count.set(o.groupId, (count.get(o.groupId) ?? 0) + 1);
    const live = groups.filter((g) => (count.get(g.id) ?? 0) >= 2);
    const liveIds = new Set(live.map((g) => g.id));
    return {
      groups: live,
      objects: objects.map((o) =>
        o.groupId && !liveIds.has(o.groupId) ? { ...o, groupId: null } : o,
      ),
    };
  };

  const deleteObjects = useCallback(
    (ids: string[]) => {
      const removable = new Set(
        page.objects.filter((o) => ids.includes(o.id) && !isLocked(o)).map((o) => o.id),
      );
      if (removable.size === 0) return;
      const remaining = pruneDanglingTriggers(
        page.objects.filter((o) => !removable.has(o.id)),
        removable,
      );
      const pruned = pruneGroups(remaining, page.groups);
      updatePage({
        ...page,
        objects: pruned.objects,
        groups: pruned.groups,
        connections: page.connections.filter((c) => !removable.has(c.fromId) && !removable.has(c.toId)),
        steps: (page.steps ?? []).map((step) => ({
          ...step,
          objectIds: step.objectIds.filter((id) => !removable.has(id)),
        })),
      });
      setSelectedIds((cur) => cur.filter((id) => !removable.has(id)));
    },
    [page, isLocked, updatePage],
  );

  const duplicateObjects = useCallback(
    (ids: string[]) => {
      const originals = page.objects.filter((o) => ids.includes(o.id));
      if (originals.length === 0) return;
      const idMap = new Map<string, string>();
      for (const o of originals) idMap.set(o.id, uid(o.type));

      // A group is copied as a new group only when all its members are duplicated.
      const groupMap = new Map<string, string>();
      const newGroups: Group[] = [];
      for (const g of page.groups) {
        const members = page.objects.filter((o) => o.groupId === g.id);
        if (members.length > 0 && members.every((m) => idMap.has(m.id))) {
          const copyId = uid('group');
          groupMap.set(g.id, copyId);
          newGroups.push({ ...g, id: copyId, name: `${g.name} copy` });
        }
      }

      const copies: StudioObject[] = originals.map((orig) =>
        remapDuplicatedTriggers(
          {
            ...(JSON.parse(JSON.stringify(orig)) as StudioObject),
            id: idMap.get(orig.id)!,
            position: { x: orig.position.x + 28, y: orig.position.y + 28 },
            groupId: orig.groupId ? (groupMap.get(orig.groupId) ?? null) : null,
            locked: false,
            connections: [],
          },
          idMap,
        ),
      );
      // Repeated duplicates of the same original would land on the exact
      // spot of the previous copy; cascade further until no copy exactly
      // overlaps an existing object.
      const exactStack = (c: StudioObject) =>
        page.objects.some(
          (o) =>
            o.position.x === c.position.x &&
            o.position.y === c.position.y &&
            o.size.width === c.size.width &&
            o.size.height === c.size.height,
        );
      for (let i = 0; i < 24 && copies.some(exactStack); i++) {
        for (const c of copies) {
          c.position = { x: c.position.x + 28, y: c.position.y + 28 };
        }
      }
      // Remap connections internal to the duplicated set.
      const newConnections = page.connections
        .filter((c) => idMap.has(c.fromId) && idMap.has(c.toId))
        .map((c) => ({ ...c, id: uid('conn'), fromId: idMap.get(c.fromId)!, toId: idMap.get(c.toId)! }));

      updatePage({
        ...page,
        objects: [...page.objects, ...copies],
        groups: [...page.groups, ...newGroups],
        connections: [...page.connections, ...newConnections],
      });
      setSelectedIds(copies.map((c) => c.id));
      setEnteredGroupId(null);
    },
    [page, updatePage],
  );

  const reorderObject = (id: string, dir: 1 | -1) => {
    const idx = page.objects.findIndex((o) => o.id === id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= page.objects.length) return;
    const objects = [...page.objects];
    [objects[idx], objects[swap]] = [objects[swap], objects[idx]];
    updatePage({ ...page, objects });
  };

  /* ---------- grouping ---------- */

  const groupSelection = useCallback(() => {
    const members = page.objects.filter((o) => selectedIds.includes(o.id));
    if (members.length < 2) return;
    const existing = new Set(members.map((o) => o.groupId).filter(Boolean));
    if (existing.size === 1 && members.every((o) => o.groupId)) return; // already one group
    const group: Group = {
      id: uid('group'),
      name: `Group ${page.groups.length + 1}`,
      visible: true,
      locked: false,
    };
    const memberIds = new Set(members.map((o) => o.id));
    // Keep members contiguous in z-order (at the topmost member's slot),
    // preserving relative order, so layers render as one block.
    const rest = page.objects.filter((o) => !memberIds.has(o.id));
    const topIdx = Math.max(...members.map((o) => page.objects.indexOf(o)));
    const insertAt = rest.filter((o) => page.objects.indexOf(o) < topIdx).length;
    const grouped = members.map((o) => ({ ...o, groupId: group.id }));
    const objects = [...rest.slice(0, insertAt), ...grouped, ...rest.slice(insertAt)];
    const pruned = pruneGroups(objects, [
      ...page.groups.filter((g) => !existing.has(g.id)),
      group,
    ]);
    updatePage({ ...page, objects: pruned.objects, groups: pruned.groups });
    setEnteredGroupId(null);
  }, [page, selectedIds, updatePage]);

  const ungroupSelection = useCallback(() => {
    const groupIds = new Set(
      page.objects
        .filter((o) => selectedIds.includes(o.id) && o.groupId)
        .map((o) => o.groupId as string),
    );
    if (groupIds.size === 0) return;
    updatePage({
      ...page,
      objects: page.objects.map((o) =>
        o.groupId && groupIds.has(o.groupId) ? { ...o, groupId: null } : o,
      ),
      groups: page.groups.filter((g) => !groupIds.has(g.id)),
    });
    setEnteredGroupId(null);
  }, [page, selectedIds, updatePage]);

  /* ---------- align / distribute ---------- */

  const alignSelection = (axis: 'left' | 'top') => {
    const movable = selectedObjects.filter((o) => !isLocked(o));
    if (movable.length < 2) return;
    const target =
      axis === 'left'
        ? Math.min(...movable.map((o) => o.position.x))
        : Math.min(...movable.map((o) => o.position.y));
    const ids = new Set(movable.map((o) => o.id));
    updatePage({
      ...page,
      objects: page.objects.map((o) =>
        ids.has(o.id)
          ? { ...o, position: { ...o.position, [axis === 'left' ? 'x' : 'y']: target } }
          : o,
      ),
    });
  };

  const distributeHorizontal = () => {
    const movable = selectedObjects
      .filter((o) => !isLocked(o))
      .sort((a, b) => a.position.x - b.position.x);
    if (movable.length < 3) return;
    const first = movable[0].position.x;
    const last = movable[movable.length - 1].position.x;
    const step = (last - first) / (movable.length - 1);
    const newX = new Map(movable.map((o, i) => [o.id, first + step * i]));
    updatePage({
      ...page,
      objects: page.objects.map((o) =>
        newX.has(o.id) ? { ...o, position: { ...o.position, x: newX.get(o.id)! } } : o,
      ),
    });
  };

  /* ---------- layers ---------- */

  const toggleObjectVisible = (id: string) =>
    updatePage({
      ...page,
      objects: page.objects.map((o) => (o.id === id ? { ...o, visible: o.visible === false } : o)),
    });
  const toggleObjectLocked = (id: string) =>
    updatePage({
      ...page,
      objects: page.objects.map((o) => (o.id === id ? { ...o, locked: o.locked !== true } : o)),
    });
  const toggleGroupVisible = (id: string) =>
    updatePage({
      ...page,
      groups: page.groups.map((g) => (g.id === id ? { ...g, visible: g.visible === false } : g)),
    });
  const toggleGroupLocked = (id: string) =>
    updatePage({
      ...page,
      groups: page.groups.map((g) => (g.id === id ? { ...g, locked: g.locked !== true } : g)),
    });
  const renameGroup = (id: string, name: string) =>
    updatePage({
      ...page,
      groups: page.groups.map((g) => (g.id === id ? { ...g, name } : g)),
    });

  /** Objects of a layer block: a group key moves all members, else one object. */
  const layerBlock = (key: string): StudioObject[] =>
    key.startsWith('group:')
      ? page.objects.filter((o) => o.groupId === key.slice('group:'.length))
      : page.objects.filter((o) => o.id === key);

  const reorderLayer = (dragKey: string, targetKey: string) => {
    const block = layerBlock(dragKey);
    const target = layerBlock(targetKey);
    if (block.length === 0 || target.length === 0) return;
    if (block.some((o) => target.some((t) => t.id === o.id))) return;
    const blockIds = new Set(block.map((o) => o.id));
    const rest = page.objects.filter((o) => !blockIds.has(o.id));
    // Landing in front of the target when dragging toward the front,
    // behind it when dragging toward the back.
    const targetFirstIdx = rest.findIndex((o) => o.id === target[0].id);
    const targetTopIdx = rest.findIndex((o) => o.id === target[target.length - 1].id);
    const blockWasBelow = page.objects.indexOf(block[0]) < page.objects.indexOf(target[0]);
    const insertAt = blockWasBelow ? targetTopIdx + 1 : targetFirstIdx;
    const objects = [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
    updatePage({ ...page, objects });
  };

  const nudgeLayer = (key: string, dir: 1 | -1) => {
    const block = layerBlock(key);
    if (block.length === 0) return;
    if (block.length === 1 && !key.startsWith('group:')) {
      reorderObject(block[0].id, dir);
      return;
    }
    const blockIds = new Set(block.map((o) => o.id));
    const rest = page.objects.filter((o) => !blockIds.has(o.id));
    const firstIdx = page.objects.indexOf(block[0]);
    const insertAt = Math.min(rest.length, Math.max(0, firstIdx + dir));
    if (insertAt === firstIdx) return;
    const objects = [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
    updatePage({ ...page, objects });
  };

  // Stable handler identities so the memoized LayersPanel doesn't
  // re-render on every pan/zoom frame (latest-closure ref pattern).
  const layersHandlersRef = useRef({
    toggleObjectVisible,
    toggleObjectLocked,
    toggleGroupVisible,
    toggleGroupLocked,
    renameGroup,
    reorderLayer,
    nudgeLayer,
    convertSelectionToStructure,
    restoreExplodedStructure,
  });
  layersHandlersRef.current = {
    toggleObjectVisible,
    toggleObjectLocked,
    toggleGroupVisible,
    toggleGroupLocked,
    renameGroup,
    reorderLayer,
    nudgeLayer,
    convertSelectionToStructure,
    restoreExplodedStructure,
  };
  const stableToggleObjectVisible = useCallback(
    (id: string) => layersHandlersRef.current.toggleObjectVisible(id),
    [],
  );
  const stableToggleObjectLocked = useCallback(
    (id: string) => layersHandlersRef.current.toggleObjectLocked(id),
    [],
  );
  const stableToggleGroupVisible = useCallback(
    (id: string) => layersHandlersRef.current.toggleGroupVisible(id),
    [],
  );
  const stableToggleGroupLocked = useCallback(
    (id: string) => layersHandlersRef.current.toggleGroupLocked(id),
    [],
  );
  const stableRenameGroup = useCallback(
    (id: string, name: string) => layersHandlersRef.current.renameGroup(id, name),
    [],
  );
  const stableReorderLayer = useCallback(
    (dragKey: string, targetKey: string) =>
      layersHandlersRef.current.reorderLayer(dragKey, targetKey),
    [],
  );
  const stableNudgeLayer = useCallback(
    (key: string, dir: 1 | -1) => layersHandlersRef.current.nudgeLayer(key, dir),
    [],
  );
  const stableConvertGroup = useCallback(
    (ids: string[]) => layersHandlersRef.current.convertSelectionToStructure(ids),
    [],
  );
  const stableRestoreGroup = useCallback(
    (ids: string[]) => layersHandlersRef.current.restoreExplodedStructure(ids),
    [],
  );

  /* ---------- story steps + animation preview ---------- */

  const revealedInPreview = useMemo(
    () => (previewStepIndex === null ? null : revealedAtStep(page, previewStepIndex)),
    [page, previewStepIndex],
  );

  const tweenView = useCallback(
    (to: Viewport) => {
      if (viewTween.current) cancelAnimationFrame(viewTween.current);
      const from = view;
      const startedAt = performance.now();
      const tick = () => {
        const t = (performance.now() - startedAt) / 650;
        if (t >= 1) {
          setView(to);
          viewTween.current = null;
          return;
        }
        setView(interpolateCamera(from, to, t));
        viewTween.current = requestAnimationFrame(tick);
      };
      viewTween.current = requestAnimationFrame(tick);
    },
    [view],
  );

  const startPlayback = useCallback((ids: string[]) => {
    const startedAt = performance.now();
    setNowMs(startedAt);
    setPlayback({ ids, startedAt });
  }, []);

  const previewAnimation = useCallback(
    (obj: StudioObject) => {
      if (hasObjectMotion(obj.properties)) startPlayback([obj.id]);
    },
    [startPlayback],
  );

  /**
   * Preview a structure's item reveal on the canvas: stagger plays
   * through; click-steps reveals one more item per press (wraps).
   */
  const previewStructureReveal = useCallback((obj: StudioObject) => {
    const config = normalizeStructure(obj.properties.structure);
    if (!config) return;
    const now = performance.now();
    setNowMs(now);
    setStructurePreview((cur) => {
      const total = revealUnitCount(config);
      const same = cur?.id === obj.id;
      return {
        id: obj.id,
        startedAt: now,
        count: same ? (cur.count >= total ? 1 : cur.count + 1) : 1,
        countAt: now,
      };
    });
  }, []);

  /* rAF clock for structure reveal preview; clears when it settles. */
  useEffect(() => {
    if (!structurePreview) return;
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      setNowMs(now);
      const obj = page.objects.find((o) => o.id === structurePreview.id);
      const config = obj ? normalizeStructure(obj.properties.structure) : undefined;
      const total = config ? staggerTotalMs(config) : 0;
      if (!config || now - structurePreview.startedAt > total + 400) {
        // Keep click-step partial state visible until selection changes;
        // stagger/all previews just end (fully shown either way).
        if (!config || revealOf(config).mode !== 'click-steps') {
          setStructurePreview(null);
        }
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [structurePreview, page.objects]);

  /** Test-fire one ⚡ trigger in the editor (presentation semantics). */
  const testTrigger = useCallback(
    (obj: StudioObject, trigger: AnimationTrigger) => {
      const resolved = resolveTriggerMotion(trigger, obj, page);
      if (!resolved) {
        window.alert(
          'This trigger cannot play yet: its target is missing, or it replays ' +
            "the target's own motion and the target has no animation/keyframes.",
        );
        return;
      }
      const startedAt = performance.now();
      setNowMs(startedAt);
      setPlayback({
        ids: [resolved.target.id],
        startedAt,
        overrides: { [resolved.target.id]: resolved.animation },
      });
    },
    [page],
  );

  /** Open the timeline drawer (mutually exclusive with the Code Studio). */
  const openTimeline = useCallback((_obj?: StudioObject) => {
    setCodeStudioOpen(false);
    setTimelineOpen(true);
  }, []);

  /* ---------- Code Studio runner + triggers ---------- */

  const showCodeToast = useCallback((text: string, level: 'log' | 'warn' | 'error') => {
    setCodeToast({ text, level });
    if (codeToastTimer.current) window.clearTimeout(codeToastTimer.current);
    codeToastTimer.current = window.setTimeout(() => setCodeToast(null), 4200);
  }, []);

  /* ---------- animation clipboard + library ---------- */

  const animLib = useAnimationLibrary(showCodeToast);

  /**
   * Paste the copied animation onto objects (default: the selection).
   * System-clipboard ves-keyframes payloads win over the internal one;
   * locked objects are skipped. One undo step for the whole paste.
   */
  const pasteAnimation = useCallback(
    async (targets?: StudioObject[], staggerStepMs = 0) => {
      const payload = await animLib.resolvePastePayload();
      if (!payload) {
        showCodeToast(
          'Nothing to paste — copy an animation first (Ctrl/Cmd+Shift+C on an animated object).',
          'warn',
        );
        return;
      }
      const pool = targets ?? page.objects.filter((o) => selectedIds.includes(o.id));
      const unlocked = pool.filter((o) => !isLocked(o));
      if (unlocked.length === 0) {
        showCodeToast(
          pool.length === 0
            ? 'Select an object to paste the animation onto.'
            : 'Selected object(s) are locked — unlock to paste.',
          'warn',
        );
        return;
      }
      updateObjectsMany(
        pasteOntoObjects(unlocked, payload, { staggerStepMs }),
        'paste-animation',
      );
      showCodeToast(
        `Pasted ${payload.track ? `${payload.track} track` : 'animation'}` +
          `${payload.sourceLabel ? ` from “${payload.sourceLabel}”` : ''} onto ` +
          `${unlocked.length} object${unlocked.length === 1 ? '' : 's'}` +
          `${staggerStepMs > 0 && unlocked.length > 1 ? `, staggered +${staggerStepMs}ms each` : ''}.`,
        'log',
      );
    },
    [animLib, page, selectedIds, isLocked, updateObjectsMany, showCodeToast],
  );

  const applyLibraryAnimation = useCallback(
    (entry: AnimationLibraryEntry, targets?: StudioObject[], staggerStepMs = 0) => {
      const pool = targets ?? page.objects.filter((o) => selectedIds.includes(o.id));
      const unlocked = pool.filter((o) => !isLocked(o));
      if (unlocked.length === 0) {
        showCodeToast(
          pool.length === 0
            ? 'Select an object to apply the animation to.'
            : 'Selected object(s) are locked — unlock to apply.',
          'warn',
        );
        return;
      }
      updateObjectsMany(applyLibraryEntry(unlocked, entry, staggerStepMs), 'apply-library-animation');
      showCodeToast(
        `Applied “${entry.name}” to ${unlocked.length} object${unlocked.length === 1 ? '' : 's'}.`,
        'log',
      );
    },
    [page, selectedIds, isLocked, updateObjectsMany, showCodeToast],
  );

  const handleScriptAnimate = useCallback(
    (id: string, _pageId: string, animation: ObjectAnimation | ObjectKeyframes) => {
      if (presentingRef.current) {
        setCodeAnimateSignal({ id, animation, nonce: Date.now() + Math.random() });
      } else {
        const startedAt = performance.now();
        setNowMs(startedAt);
        setPlayback((cur) => ({
          ids: [...new Set([...(cur?.ids ?? []), id])],
          startedAt,
          overrides: { ...(cur?.overrides ?? {}), [id]: animation },
        }));
      }
    },
    [],
  );

  const codeRunner = useCodeRunner({
    getProject: () => project,
    commit: (next) => store.commit(next),
    onAnimate: handleScriptAnimate,
    onToast: (text, level) => {
      if (presentingRef.current) showCodeToast(text, level);
    },
  });

  /* ---------- Plugins (Phase 7) ---------- */
  const plugins = usePlugins({
    getProject: () => project,
    commit: (next) => store.commit(next),
    onAnimate: handleScriptAnimate,
    onToast: (text, level) => showCodeToast(text, level),
  });
  const pluginNames = useMemo(
    () =>
      Object.fromEntries(plugins.installed.map((pl) => [pl.manifest.id, pl.manifest.name])),
    [plugins.installed],
  );

  const addPluginObject = useCallback(
    (type: PluginObjectTypeRegistration) => {
      if (isDocumentPage(page)) {
        setSearchNote('📝 Note pages hold Markdown, not objects — switch to a canvas page first.');
        return;
      }
      const position = findSpawnPosition(
        page.objects.map((o) => ({ ...o.position, ...o.size })),
        viewportWorldRect(),
        { width: type.defaults.width, height: type.defaults.height },
      );
      const obj = createObject(
        'plugin',
        position,
        {
          size: { width: type.defaults.width, height: type.defaults.height },
          properties: {
            text: type.defaults.text,
            fill: type.defaults.fill,
            color: type.defaults.color,
            fontSize: type.defaults.fontSize,
            pluginId: type.pluginId,
            pluginType: type.id,
            pluginTitle: type.title,
            pluginIcon: type.icon,
          },
        },
      );
      updatePage({ ...page, objects: [...page.objects, obj] });
      setSelectedIds([obj.id]);
      setEnteredGroupId(null);
      setDrawMode(false);
    },
    [page, updatePage, viewportWorldRect],
  );

  const runPluginTool = useCallback(
    (tool: PluginToolRegistration) => {
      void plugins.invokeTool(tool, { pageId: page.id, selectionIds: selectedIds });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plugins.invokeTool, page.id, selectedIds],
  );

  const objectLabel = (obj: StudioObject) =>
    (obj.properties.text ?? '').split('\n')[0].slice(0, 32) || obj.type;

  const findObjectAnywhere = useCallback(
    (id: string): { object: StudioObject; page: Page } | null => {
      for (const pg of project.pages) {
        const object = pg.objects.find((o) => o.id === id);
        if (object) return { object, page: pg };
      }
      return null;
    },
    [project],
  );

  const codeTargetObject =
    codeTarget.kind === 'object' ? (findObjectAnywhere(codeTarget.id)?.object ?? null) : null;

  const runObjectCode = useCallback(
    (obj: StudioObject, pageId: string) =>
      codeRunner.runCode({
        code: obj.properties.code ?? '',
        label: objectLabel(obj),
        selfId: obj.id,
        pageId,
        selectionIds: selectedIds,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [codeRunner.runCode, selectedIds],
  );

  /** Trigger runs queue sequentially so step reveals never collide. */
  const triggerQueue = useRef<Promise<unknown>>(Promise.resolve());
  const queueTriggerRun = useCallback((request: CodeRunRequest) => {
    triggerQueue.current = triggerQueue.current
      .catch(() => undefined)
      .then(() => codeRunner.runCode(request));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codeRunner.runCode]);

  const handlePresentationClickCode = useCallback(
    (obj: StudioObject, pageId: string) => {
      queueTriggerRun({
        code: obj.properties.code ?? '',
        label: objectLabel(obj),
        selfId: obj.id,
        pageId,
        selectionIds: [],
      });
    },
    [queueTriggerRun],
  );

  const handleStepRevealed = useCallback(
    (enteringIds: string[], pageId: string) => {
      const pg = project.pages.find((x) => x.id === pageId);
      if (!pg) return;
      for (const id of enteringIds) {
        const obj = pg.objects.find((o) => o.id === id);
        if (
          obj &&
          obj.properties.codeTrigger === 'present-step' &&
          typeof obj.properties.code === 'string' &&
          obj.properties.code.trim()
        ) {
          queueTriggerRun({
            code: obj.properties.code,
            label: objectLabel(obj),
            selfId: obj.id,
            pageId,
            selectionIds: [],
          });
        }
      }
    },
    [project, queueTriggerRun],
  );

  const runCodeStudioTarget = useCallback(() => {
    if (codeTarget.kind === 'project') {
      void codeRunner.runCode({
        code: project.code ?? '',
        label: 'Project script',
        selfId: null,
        pageId: page.id,
        selectionIds: selectedIds,
      });
      return;
    }
    const found = findObjectAnywhere(codeTarget.id);
    if (!found) return;
    void runObjectCode(found.object, found.page.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codeTarget, project.code, page.id, selectedIds, findObjectAnywhere, runObjectCode]);

  const editCode = useCallback((target: CodeTarget, code: string) => {
    if (target.kind === 'project') {
      store.commit({ ...project, code: code || undefined }, 'project-code');
      return;
    }
    const found = findObjectAnywhere(target.id);
    if (!found) return;
    const nextObject: StudioObject = {
      ...found.object,
      properties: { ...found.object.properties, code: code || undefined },
    };
    store.commit(
      {
        ...project,
        pages: project.pages.map((pg) =>
          pg.id === found.page.id
            ? { ...pg, objects: pg.objects.map((o) => (o.id === nextObject.id ? nextObject : o)) }
            : pg,
        ),
      },
      `object-code-${target.id}`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, store, findObjectAnywhere]);

  const setObjectCodeTrigger = useCallback(
    (objectId: string, trigger: CodeTrigger) => {
      const found = findObjectAnywhere(objectId);
      if (!found) return;
      const nextObject: StudioObject = {
        ...found.object,
        properties: { ...found.object.properties, codeTrigger: trigger },
      };
      store.commit({
        ...project,
        pages: project.pages.map((pg) =>
          pg.id === found.page.id
            ? { ...pg, objects: pg.objects.map((o) => (o.id === nextObject.id ? nextObject : o)) }
            : pg,
        ),
      });
    },
    [project, store, findObjectAnywhere],
  );

  const openCodeStudioFor = useCallback((obj: StudioObject) => {
    setCodeTarget({ kind: 'object', id: obj.id });
    setTimelineOpen(false);
    setCodeStudioOpen(true);
  }, []);

  const previewStep = useCallback(
    (stepIndex: number) => {
      const steps = page.steps ?? [];
      const step = steps[stepIndex];
      if (!step) return;
      setPreviewStepIndex(stepIndex);
      setSelectedIds(step.objectIds);
      setEnteredGroupId(null);
      startPlayback(enteringAtStep(page, stepIndex));
      const rect = canvasRef.current?.getBoundingClientRect();
      if (rect) {
        const revealed = revealedAtStep(page, stepIndex);
        const objects = page.objects.filter((o) => revealed.has(o.id) && isVisible(o));
        const cam = step.camera
          ? { x: step.camera.x, y: step.camera.y, scale: step.camera.zoom }
          : fitCamera(boundsOf(objects), { width: rect.width, height: rect.height }, 72, 1.3);
        tweenView(cam);
      }
    },
    [page, isVisible, startPlayback, tweenView],
  );

  const exitStepPreview = useCallback(() => {
    setPreviewStepIndex(null);
    setPlayback(null);
  }, []);

  /* ---------- search jump ---------- */

  const frameObjects = useCallback(
    (objects: StudioObject[]) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect || objects.length === 0) return;
      tweenView(fitCamera(boundsOf(objects), { width: rect.width, height: rect.height }, 90, 1.25));
    },
    [tweenView],
  );

  const pulseHighlight = useCallback((ids: string[]) => {
    setHighlightIds(ids);
    if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlightIds([]), 1900);
  }, []);

  /**
   * Jump to a search target inside `proj` (current or just-loaded library
   * project): switch page, select, frame with camera tween, pulse highlight.
   * Hidden objects stay hidden — selected/framed, with a note, never
   * silently unhidden.
   */
  const performSearchJump = useCallback(
    (
      proj: Project,
      target: {
        pageId: string;
        objectId?: string;
        objectIds?: string[];
        stepIndex?: number;
        kind: SearchResult['kind'];
        hidden?: boolean;
      },
    ) => {
      const targetPage = proj.pages.find((pg) => pg.id === target.pageId) ?? proj.pages[0];
      if (!targetPage) return;
      if (proj.activePageId !== targetPage.id) {
        navigateToPage(targetPage.id, { baseProject: proj });
      }
      setConnectFrom(null);
      setDrawMode(false);
      if (isDocumentPage(targetPage)) {
        // Note page: landing on it is the jump — no objects to frame.
        setPreviewStepIndex(null);
        setPlayback(null);
        setSelectedIds([]);
        setEnteredGroupId(null);
        setSearchNote(null);
        return;
      }

      if (target.kind === 'step' && target.stepIndex !== undefined) {
        const step = (targetPage.steps ?? [])[target.stepIndex];
        setPreviewStepIndex(target.stepIndex);
        setSelectedIds(step?.objectIds ?? []);
        setEnteredGroupId(null);
        startPlayback(enteringAtStep(targetPage, target.stepIndex));
        const revealed = revealedAtStep(targetPage, target.stepIndex);
        frameObjects(targetPage.objects.filter((o) => revealed.has(o.id)));
        pulseHighlight(step?.objectIds ?? []);
        setSearchNote(null);
        return;
      }
      setPreviewStepIndex(null);
      setPlayback(null);

      const ids = target.objectId ? [target.objectId] : (target.objectIds ?? []);
      const objects = targetPage.objects.filter((o) => ids.includes(o.id));
      setSelectedIds(objects.map((o) => o.id));
      const single = objects.length === 1 ? objects[0] : null;
      setEnteredGroupId(single?.groupId ?? null);
      if (objects.length > 0) frameObjects(objects);
      else if (target.kind === 'page') {
        frameObjects(targetPage.objects.filter((o) => o.visible !== false));
      }
      pulseHighlight(objects.map((o) => o.id));
      const anyHidden =
        target.hidden === true ||
        objects.some(
          (o) =>
            o.visible === false ||
            (!!o.groupId &&
              targetPage.groups.find((g) => g.id === o.groupId)?.visible === false),
        );
      setSearchNote(
        anyHidden
          ? '👁 That object is hidden — it stays hidden, but it is selected. Use the eye in Layers to show it.'
          : null,
      );
    },
    [navigateToPage, frameObjects, pulseHighlight, startPlayback],
  );

  const jumpToSearchResult = useCallback(
    (result: SearchResult) => {
      setSearchOpen(false);
      performSearchJump(project, {
        pageId: result.pageId,
        objectId: result.objectId,
        objectIds: result.objectIds,
        stepIndex: result.stepIndex,
        kind: result.kind,
        hidden: result.hidden,
      });
    },
    [performSearchJump, project],
  );

  const jumpToLibraryMatch = useCallback(
    async (projectId: string, match: LibrarySearchMatch) => {
      const target = { pageId: match.pageId, objectId: match.objectId };
      if (projectId === project.id || projectId === sync.backendId) {
        setSearchOpen(false);
        performSearchJump(project, {
          pageId: match.pageId ?? project.activePageId,
          objectId: match.objectId ?? undefined,
          kind: match.kind,
        });
        return;
      }
      if (
        sync.hasPendingChanges &&
        !window.confirm(
          'Your current project has changes not yet synced to the library. Opening another project replaces the local copy — export first if you want to keep them. Continue?',
        )
      ) {
        return;
      }
      pendingJump.current = target;
      setSearchOpen(false);
      snapshots.takeSnapshot('before-open');
      try {
        await sync.openLibraryProject(projectId);
      } catch {
        pendingJump.current = null;
        window.alert('Could not open that library project — is the backend still running?');
      }
    },
    [performSearchJump, project, sync, snapshots],
  );

  // After a library project loads, complete the pending search jump.
  useEffect(() => {
    const pending = pendingJump.current;
    if (!pending) return;
    pendingJump.current = null;
    performSearchJump(project, {
      pageId: pending.pageId ?? project.activePageId,
      objectId: pending.objectId ?? undefined,
      kind: pending.objectId ? 'object' : 'page',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const addStep = () => {
    const steps = page.steps ?? [];
    const step = {
      id: uid('step'),
      title: `Step ${steps.length + 1}`,
      objectIds: [...selectedIds],
      note: '',
    };
    updatePage({ ...page, steps: [...steps, step] });
  };
  const renameStep = (stepId: string, title: string) =>
    updatePage(
      { ...page, steps: (page.steps ?? []).map((st) => (st.id === stepId ? { ...st, title } : st)) },
      `step-title-${stepId}`,
    );
  const setStepNote = (stepId: string, note: string) =>
    updatePage(
      { ...page, steps: (page.steps ?? []).map((st) => (st.id === stepId ? { ...st, note } : st)) },
      `step-note-${stepId}`,
    );
  const deleteStep = (stepId: string) => {
    updatePage({ ...page, steps: (page.steps ?? []).filter((st) => st.id !== stepId) });
    setPreviewStepIndex(null);
  };
  const moveStep = (stepId: string, dir: 1 | -1) => {
    const steps = [...(page.steps ?? [])];
    const idx = steps.findIndex((st) => st.id === stepId);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= steps.length) return;
    [steps[idx], steps[swap]] = [steps[swap], steps[idx]];
    updatePage({ ...page, steps });
    setPreviewStepIndex(null);
  };

  /* rAF clock for editor animation playback; clears when finite anims end. */
  useEffect(() => {
    if (!playback) return;
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      setNowMs(now);
      const totals = playback.ids
        .map((id) => {
          const override = playback.overrides?.[id];
          if (override) return motionOverrideTotalMs(override);
          const obj = page.objects.find((o) => o.id === id);
          return obj ? objectMotionTotalMs(obj.properties) : null;
        })
        .filter((total): total is number => total !== null);
      const finiteEnd = totals.length > 0 && totals.every(Number.isFinite)
        ? Math.max(...totals)
        : Infinity;
      if (now - playback.startedAt > finiteEnd + 60) {
        setPlayback(null);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playback, page.objects]);

  /* ---------- connections ---------- */

  const startConnect = (id: string) => {
    setDrawMode(false);
    setConnectFrom((cur) => (cur === id ? null : id));
  };

  const completeConnect = (targetId: string) => {
    if (!connectFrom || connectFrom === targetId) {
      setConnectFrom(null);
      return;
    }
    const label = window.prompt('Connection label (optional):', '') ?? '';
    const conn = { id: uid('conn'), fromId: connectFrom, toId: targetId, label: label || undefined };
    updatePage({ ...page, connections: [...page.connections, conn] });
    setConnectFrom(null);
    setSelectedIds([targetId]);
  };

  /* ---------- pointer interaction ---------- */

  const toWorld = useCallback(
    (clientX: number, clientY: number): Vec2 => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - view.x) / view.scale,
        y: (clientY - rect.top - view.y) / view.scale,
      };
    },
    [view],
  );

  const canvasPoint = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return rect ? { x: clientX - rect.left, y: clientY - rect.top } : { x: clientX, y: clientY };
  };

  const cancelLongPress = () => {
    if (longPressRef.current) {
      window.clearTimeout(longPressRef.current.timer);
      longPressRef.current = null;
    }
  };

  /**
   * Track touch pointers; a second finger starts a pinch (zoom+pan around
   * the midpoint) and cancels whatever the first finger was doing —
   * reverting an in-progress object move/resize to its snapshot so a
   * pinch never leaves a half-dragged object. Returns true when the
   * pointerdown was consumed by pinch handling.
   */
  const trackTouchDown = (e: PointerEvent): boolean => {
    if (e.pointerType !== 'touch') return false;
    touchPointers.current.set(e.pointerId, canvasPoint(e.clientX, e.clientY));
    if (touchPointers.current.size === 2) {
      cancelLongPress();
      const d = drag.current;
      if (d && (d.kind === 'move' || d.kind === 'resize')) store.replace(d.snapshot);
      drag.current = null;
      setDraggingIds([]);
      setDraftStroke(null);
      setDraftPenWidth(null);
      setMarquee(null);
      const [a, b] = [...touchPointers.current.values()];
      pinchRef.current = {
        view: viewRef.current,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        distance: Math.hypot(b.x - a.x, b.y - a.y),
      };
      (canvasRef.current as HTMLElement)?.setPointerCapture(e.pointerId);
      return true;
    }
    return touchPointers.current.size > 2;
  };

  const startDraw = (e: PointerEvent) => {
    (canvasRef.current as HTMLElement)?.setPointerCapture(e.pointerId);
    const first = toWorld(e.clientX, e.clientY);
    const usedPen = e.pointerType === 'pen';
    drag.current = {
      kind: 'draw',
      points: [first],
      pressures: usedPen ? [e.pressure || 0.5] : [],
      usedPen,
    };
    setDraftStroke([first]);
    setDraftPenWidth(usedPen ? penWidth * (0.5 + (e.pressure || 0.5)) : null);
  };

  const toggleDrawMode = useCallback(() => {
    if (isDocumentPage(page)) {
      setSearchNote('📝 Drawing needs a canvas page — this note page holds Markdown.');
      return;
    }
    setDrawMode((cur) => {
      if (!cur) setConnectFrom(null);
      return !cur;
    });
    setDraftStroke(null);
  }, [page]);

  const onCanvasPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (trackTouchDown(e)) return;
    if (viewTween.current) cancelAnimationFrame(viewTween.current);
    if (drawMode && e.button === 0 && !e.shiftKey && !spaceDown.current) {
      startDraw(e);
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (e.shiftKey && e.button === 0 && !spaceDown.current) {
      // Shift+drag on empty canvas = marquee selection (pan stays default).
      drag.current = { kind: 'marquee', startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY };
      setMarquee({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
      setConnectFrom(null);
      return;
    }
    drag.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      view,
      startTime: performance.now(),
      altKey: e.altKey,
      closeOverlayOnTap: isNarrow && (overlayOpen.left || overlayOpen.right),
    };
    clearSelection();
    setConnectFrom(null);
  };

  const onObjectPointerDown = (e: PointerEvent, obj: StudioObject) => {
    e.stopPropagation();
    if (trackTouchDown(e)) return;
    if (spaceDown.current || e.button === 1) {
      onCanvasPointerDown(e);
      return;
    }
    if (drawMode && e.button === 0 && !e.shiftKey) {
      startDraw(e); // sketch over objects too; selection stays untouched
      return;
    }
    if (connectFrom) {
      completeConnect(obj.id);
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      selectIds([obj.id], true);
      return; // toggle only; no drag on a modifier click
    }
    if (e.button === 0) {
      const now = performance.now();
      const last = lastObjectTap.current;
      if (last && last.id === obj.id && now - last.time < 450) {
        lastObjectTap.current = null;
        cancelLongPress();
        setSelectedIds(expandToGroups([obj.id]));
        doubleClickRef.current(obj);
        return;
      }
      lastObjectTap.current = { id: obj.id, time: now };
    }
    if (enteredGroupId && obj.groupId !== enteredGroupId) setEnteredGroupId(null);
    const prevSelection = selectedIds;
    const nextSelection = selectedIds.includes(obj.id) ? selectedIds : expandToGroups([obj.id]);
    if (!selectedIds.includes(obj.id)) setSelectedIds(nextSelection);

    if (e.pointerType === 'touch' && e.button === 0) {
      // Long-press (touch): toggle this object/group in the multi-selection
      // — the touch equivalent of Shift+click. Visual feedback: highlight
      // pulse + toast (no haptics). Moving >12px or lifting cancels it, so
      // ordinary touch drags are unaffected.
      cancelLongPress();
      const pointerId = e.pointerId;
      const timer = window.setTimeout(() => {
        longPressRef.current = null;
        drag.current = null;
        setDraggingIds([]);
        const expanded = expandToGroups([obj.id]);
        const wasIn = expanded.every((id) => prevSelection.includes(id));
        setSelectedIds(
          wasIn
            ? prevSelection.filter((id) => !expanded.includes(id))
            : [...new Set([...prevSelection, ...expanded])],
        );
        setLongPressId(obj.id);
        window.setTimeout(() => setLongPressId((cur) => (cur === obj.id ? null : cur)), 950);
        showCodeToast(
          wasIn
            ? '☝ Long-press: removed from selection'
            : '☝ Long-press: added to selection (multi-select)',
          'log',
        );
      }, 550);
      longPressRef.current = { timer, pointerId, x: e.clientX, y: e.clientY };
    }

    const movable = page.objects.filter((o) => nextSelection.includes(o.id) && !isLocked(o));
    if (movable.length === 0) return; // locked selection: select only
    setDraggingIds(movable.map((o) => o.id));
    (canvasRef.current as HTMLElement)?.setPointerCapture(e.pointerId);
    drag.current = {
      kind: 'move',
      ids: movable.map((o) => o.id),
      startX: e.clientX,
      startY: e.clientY,
      orig: new Map(movable.map((o) => [o.id, o])),
      snapshot: cloneProject(project),
      moved: false,
    };
  };

  const onObjectDoubleClick = (obj: StudioObject) => {
    if (obj.type === 'container' && obj.properties.linkedPageId) {
      // Portal doorway: dive into the nested page. Reparenting pages can
      // make a once-valid link point at an ancestor; refuse rather than loop.
      const err = portalLinkError(project.pages, page.id, obj.properties.linkedPageId);
      if (err) {
        window.alert(`This portal no longer works: ${err} Unlink or re-link it in the inspector.`);
        return;
      }
      navigateToPage(obj.properties.linkedPageId);
      return;
    }
    if (obj.type === 'structure' && !isLocked(obj)) {
      editStructureObject(obj);
      return;
    }
    if (obj.groupId && obj.groupId !== enteredGroupId) {
      setEnteredGroupId(obj.groupId);
      setSelectedIds([obj.id]);
      return;
    }
    if (obj.type === 'note' && !isLocked(obj)) {
      // Edit Markdown in the inspector (rendered view stays on canvas).
      setSelectedIds([obj.id]);
      window.setTimeout(() => {
        const el = document.getElementById(`inspector-text-${obj.id}`);
        if (el instanceof HTMLTextAreaElement) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        } else {
          // CodeMirror host: focus its contenteditable surface.
          el?.querySelector<HTMLElement>('.cm-content')?.focus();
        }
      }, 0);
    }
  };

  doubleClickRef.current = onObjectDoubleClick;

  const onToggleTask = (obj: StudioObject, lineIndex: number) => {
    if (isLocked(obj)) return;
    updateObject(
      {
        ...obj,
        properties: {
          ...obj.properties,
          text: toggleMarkdownTask(obj.properties.text ?? '', lineIndex),
        },
      },
      `task-${obj.id}-${lineIndex}`,
    );
  };

  const onResizePointerDown = (e: PointerEvent, obj: StudioObject) => {
    e.stopPropagation();
    if (trackTouchDown(e)) return;
    if (isLocked(obj)) return;
    setDraggingIds([obj.id]);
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

  // Stable handler identities so memoized ObjectViews don't re-render on
  // every pan/zoom frame; the ref always points at the latest closures.
  const objectHandlersRef = useRef({ onObjectPointerDown, onResizePointerDown, onToggleTask });
  objectHandlersRef.current = { onObjectPointerDown, onResizePointerDown, onToggleTask };
  const stableObjectPointerDown = useCallback(
    (e: PointerEvent, obj: StudioObject) => objectHandlersRef.current.onObjectPointerDown(e, obj),
    [],
  );
  const stableResizePointerDown = useCallback(
    (e: PointerEvent, obj: StudioObject) => objectHandlersRef.current.onResizePointerDown(e, obj),
    [],
  );
  const stableToggleTask = useCallback(
    (obj: StudioObject, lineIndex: number) => objectHandlersRef.current.onToggleTask(obj, lineIndex),
    [],
  );

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && touchPointers.current.has(e.pointerId)) {
      touchPointers.current.set(e.pointerId, canvasPoint(e.clientX, e.clientY));
      if (pinchRef.current && touchPointers.current.size >= 2) {
        const [a, b] = [...touchPointers.current.values()];
        const next = pinchView(pinchRef.current, a, b);
        viewRef.current = next;
        setView(next);
        return;
      }
    }
    const lp = longPressRef.current;
    if (lp && lp.pointerId === e.pointerId && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 12) {
      cancelLongPress();
    }
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'draw') {
      const pt = toWorld(e.clientX, e.clientY);
      const last = d.points[d.points.length - 1];
      // Thin while capturing: skip points < ~3 screen px from the last kept.
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3 / view.scale) {
        d.points = [...d.points, pt];
        if (d.usedPen) {
          d.pressures = [...d.pressures, e.pressure || 0.5];
          setDraftPenWidth(penWidth * (0.5 + (e.pressure || 0.5)));
        }
        setDraftStroke(d.points);
      }
      return;
    }
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.kind === 'pan') {
      setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
      return;
    }
    if (d.kind === 'marquee') {
      d.curX = e.clientX;
      d.curY = e.clientY;
      setMarquee({
        x: Math.min(d.startX, e.clientX),
        y: Math.min(d.startY, e.clientY),
        w: Math.abs(dx),
        h: Math.abs(dy),
      });
      return;
    }
    if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
    const wdx = dx / view.scale;
    const wdy = dy / view.scale;
    const movedById = new Map<string, StudioObject>();
    if (d.kind === 'move') {
      for (const [id, orig] of d.orig) {
        movedById.set(id, { ...orig, position: { x: orig.position.x + wdx, y: orig.position.y + wdy } });
      }
    } else {
      const minW = d.orig.type === 'drawing' ? 12 : 36;
      const minH = d.orig.type === 'drawing' ? 12 : 30;
      movedById.set(d.id, {
        ...d.orig,
        size: {
          width: Math.max(minW, d.orig.size.width + wdx),
          height: Math.max(minH, d.orig.size.height + wdy),
        },
      });
    }
    store.replace({
      ...project,
      pages: project.pages.map((p) =>
        p.id === page.id
          ? { ...p, objects: p.objects.map((o) => movedById.get(o.id) ?? o) }
          : p,
      ),
    });
  };

  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') touchPointers.current.delete(e.pointerId);
    if (pinchRef.current) {
      if (touchPointers.current.size < 2) pinchRef.current = null;
      drag.current = null;
      setDraggingIds([]);
      cancelLongPress();
      return;
    }
    cancelLongPress();
    const d = drag.current;
    drag.current = null;
    setDraggingIds([]);
    if (!d) return;
    if (d.kind === 'draw') {
      setDraftStroke(null);
      setDraftPenWidth(null);
      const points = thinPoints(d.points, 1.5 / view.scale);
      // Ignore accidental clicks: need a real stroke, not a dot.
      if (points.length >= 2 && strokeLength(points) >= 8) {
        // Stylus pressure: the model stores one strokeWidth, so pressure
        // shapes the live draft and the finished stroke takes the mean
        // pressure-scaled width (documented limitation).
        const width =
          d.usedPen && d.pressures.length > 0
            ? Math.min(24, Math.max(1, penWidth * (0.5 + d.pressures.reduce((a, b) => a + b, 0) / d.pressures.length)))
            : penWidth;
        const obj = createDrawingObject(points, penColor, width);
        updatePage({ ...page, objects: [...page.objects, obj] });
        setSelectedIds([obj.id]);
        setEnteredGroupId(null);
      }
      return; // stay in draw mode for the next stroke; Esc/tool exits
    }
    if (d.kind === 'marquee') {
      setMarquee(null);
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const toWorld = (cx: number, cy: number) => ({
        x: (cx - rect.left - view.x) / view.scale,
        y: (cy - rect.top - view.y) / view.scale,
      });
      const a = toWorld(Math.min(d.startX, d.curX), Math.min(d.startY, d.curY));
      const b = toWorld(Math.max(d.startX, d.curX), Math.max(d.startY, d.curY));
      const hit = page.objects
        .filter(
          (o) =>
            isVisible(o) &&
            o.position.x < b.x &&
            o.position.x + o.size.width > a.x &&
            o.position.y < b.y &&
            o.position.y + o.size.height > a.y,
        )
        .map((o) => o.id);
      setSelectedIds(expandToGroups(hit));
      return;
    }
    if (d.kind === 'pan') {
      const isTap =
        e.type === 'pointerup' &&
        performance.now() - d.startTime < 450 &&
        Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 8;
      if (isTap) {
        if (d.closeOverlayOnTap) setOverlayOpen({ left: false, right: false });
        // Double-click / double-tap on background: zoom step at the point
        // (Alt+double-click zooms out). Manual detection, like objects,
        // because pointer capture suppresses native dblclick.
        const now = performance.now();
        const last = lastBgTap.current;
        if (last && now - last.time < 450 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 48) {
          lastBgTap.current = null;
          const next = zoomAtPoint(viewRef.current, canvasPoint(e.clientX, e.clientY), d.altKey ? 1 / 1.6 : 1.6);
          viewRef.current = next;
          setView(next);
        } else {
          lastBgTap.current = { time: now, x: e.clientX, y: e.clientY };
        }
      }
      return;
    }
    if (d.moved) store.commitSnapshot(d.snapshot);
  };

  /* Wheel: plain = zoom-to-cursor, Shift = horizontal pan, Ctrl/Cmd
     (trackpad pinch) = zoom. Native non-passive listener so Ctrl+wheel
     zooms the canvas instead of the whole browser page. Document pages
     have no canvas element, so wheel/pinch there scroll/zoom the
     document naturally — this handler never sees them. */
  useEffect(() => {
    if (!canvasEl) return;
    const onWheelNative = (e: globalThis.WheelEvent) => {
      e.preventDefault();
      if (viewTween.current) cancelAnimationFrame(viewTween.current);
      const rect = canvasEl.getBoundingClientRect();
      const gesture = wheelGesture(e);
      const cur = viewRef.current;
      const next =
        gesture.kind === 'pan'
          ? { ...cur, x: cur.x + gesture.dx, y: cur.y + gesture.dy }
          : zoomAtPoint(cur, { x: e.clientX - rect.left, y: e.clientY - rect.top }, gesture.factor);
      viewRef.current = next;
      setView(next);
    };
    canvasEl.addEventListener('wheel', onWheelNative, { passive: false });
    return () => canvasEl.removeEventListener('wheel', onWheelNative);
  }, [canvasEl]);

  const canvasCenterPoint = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return rect ? { x: rect.width / 2, y: rect.height / 2 } : { x: 400, y: 300 };
  };
  const zoomBy = (factor: number) => {
    const next = zoomAtPoint(viewRef.current, canvasCenterPoint(), factor);
    viewRef.current = next;
    setView(next);
  };
  const zoomTo100 = () => {
    const cur = viewRef.current;
    const next = zoomAtPoint(cur, canvasCenterPoint(), 1 / cur.scale);
    viewRef.current = next;
    setView(next);
  };
  const zoomFit = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const visible = page.objects.filter(isVisible);
    const cam = fitCamera(boundsOf(visible), { width: rect.width, height: rect.height }, 72, 3);
    setView(cam);
  };

  /* ---------- project actions ---------- */

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportJson = () => {
    setExportMenuOpen(false);
    downloadBlob(
      new Blob([serializeProject(project)], { type: 'application/json' }),
      projectExportFilename(project),
    );
  };

  /** ⌨️ Export the whole project as a Dommand command.txt (round-trips). */
  const exportDommandTxt = () => {
    setExportMenuOpen(false);
    const slug =
      project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
    downloadBlob(
      new Blob([projectToDommand(project)], { type: 'text/plain' }),
      `${slug}.dommand.txt`,
    );
    setSearchNote('⌨️ Exported command.txt — re-import it any time to rebuild this project, or send it to an AI to edit.');
  };

  /** 🤖 Download AGENTS.md: send it to any AI and it can build blind. */
  const downloadAgentsMd = () => {
    setExportMenuOpen(false);
    downloadBlob(new Blob([buildAgentsMd()], { type: 'text/markdown' }), 'AGENTS.md');
    setSearchNote('🤖 AGENTS.md downloaded — send it to any AI, describe your project, and import the .dommand.txt it replies with.');
  };

  const openDommand = (initialScript: string | null = null) => {
    setDommandInitial(initialScript);
    setDommandOpen(true);
  };

  /** Apply a Dommand build: new project / add pages / replace (snapshot). */
  const buildFromDommand = (built: Project, mode: DommandApplyMode) => {
    const validated = validateProjectDetailed(built);
    const finalProject = validated.project ?? built;
    if (mode === 'add') {
      const merged = mergeDommandProject(projectRef.current, finalProject);
      store.commit(merged);
      setSearchNote(
        `⌨️ Dommand added ${finalProject.pages.length} page(s) to “${projectRef.current.name}” — Ctrl+Z undoes it as one step.`,
      );
    } else {
      snapshots.takeSnapshot(mode === 'replace' ? 'before-dommand-replace' : 'before-dommand-new');
      store.loadProject(finalProject);
      setSearchNote(
        `⌨️ Dommand built “${finalProject.name}” — ${finalProject.pages.length} page(s). Snapshot of the previous project is in 📚 Library.`,
      );
    }
    clearSelection();
    setView({ x: 40, y: 30, scale: 1 });
    setDommandOpen(false);
  };

  /** Finish a PDF/HTML import: add pages (one undo) or open as new project. */
  const finishFileImport = (
    title: string,
    pages: Page[],
    asNewProject: boolean,
    lines: string[],
    warnings: string[],
  ) => {
    if (asNewProject) {
      snapshots.takeSnapshot('before-file-import');
      const fresh = createProject(title);
      fresh.pages = pages;
      fresh.activePageId = pages[0]?.id ?? fresh.activePageId;
      store.loadProject(fresh);
    } else {
      store.commit(appendImportedPages(projectRef.current, pages));
    }
    clearSelection();
    setView({ x: 40, y: 30, scale: 1 });
    setImportReport({
      title: `⬆ Imported “${title}”`,
      lines,
      warnings,
      errors: [],
      actions: [],
    });
  };

  const handlePdfImport = async (
    choices: PdfImportChoices,
    onProgress: (done: number, total: number) => void,
    signal: AbortSignal,
  ) => {
    const file = fileImport?.file;
    if (!file) return;
    const { importPdfFile, blobToDataUrl } = await import('./core/pdfImport');
    const result = await importPdfFile(
      file,
      { maxPages: choices.maxPages, quality: choices.quality, textOnly: choices.mode === 'text-only' },
      onProgress,
      signal,
    );
    const warnings = [...result.warnings];
    const pages: Page[] = [];
    let embeddedBytes = 0;
    let uploaded = 0;
    const srcFor = async (blob: Blob, pageNumber: number): Promise<string> => {
      try {
        const asset = await api.uploadAsset(blob, `${result.title} p${pageNumber}.jpg`);
        uploaded += 1;
        setImageEpoch((n) => n + 1);
        return `asset:${asset.id}`;
      } catch {
        embeddedBytes += blob.size;
        return blobToDataUrl(blob);
      }
    };
    if (choices.mode === 'grid') {
      const layout = layoutPdfPages(
        result.pages.map((pg) => ({ width: pg.width, height: pg.height })),
        'grid',
      );
      const canvasPage = createPage(result.title);
      for (const [i, pg] of result.pages.entries()) {
        if (!pg.blob) continue;
        const box = layout[i] ?? { x: 60 + i * 40, y: 60 + i * 40, width: 520, height: 680 };
        canvasPage.objects.push(
          createObject('image', { x: box.x, y: box.y }, {
            size: { width: box.width, height: box.height },
            properties: {
              src: await srcFor(pg.blob, pg.pageNumber),
              alt: `${result.title} — page ${pg.pageNumber}`,
              text: `Page ${pg.pageNumber}`,
            },
          }),
        );
      }
      pages.push(canvasPage);
    } else if (choices.mode === 'page-per-page') {
      for (const pg of result.pages) {
        if (!pg.blob) continue;
        const studioPage = createPage(`${result.title} · p${pg.pageNumber}`);
        const width = 760;
        const height = Math.round((width * pg.height) / Math.max(1, pg.width));
        studioPage.objects.push(
          createObject('image', { x: 60, y: 60 }, {
            size: { width, height },
            properties: {
              src: await srcFor(pg.blob, pg.pageNumber),
              alt: `${result.title} — page ${pg.pageNumber}`,
              text: `Page ${pg.pageNumber}`,
            },
          }),
        );
        pages.push(studioPage);
      }
    }
    const hasText = result.pages.some((pg) => pg.text.trim().length > 0);
    if ((choices.mode === 'text-only' || choices.includeText) && hasText) {
      pages.push(
        createPage(`${result.title} (text)`, null, {
          kind: 'document',
          markdown: pdfTextItemsToMarkdown(
            result.pages.map((pg) => ({ pageNumber: pg.pageNumber, text: pg.text })),
            { title: result.title },
          ),
        }),
      );
    } else if (choices.mode === 'text-only' && !hasText) {
      pages.push(
        createPage(`${result.title} (text)`, null, {
          kind: 'document',
          markdown: `# ${result.title}\n\n_No text layer was found in this PDF (it looks scanned). Re-import with page images to see the pages._`,
        }),
      );
    }
    if (embeddedBytes > 0) {
      warnings.push(
        `Backend unavailable, so page images embedded as data URLs (${(embeddedBytes / 1048576).toFixed(1)} MB) — the project file will be large. Start the backend and re-import to store them in the asset library.`,
      );
    }
    finishFileImport(result.title, pages, choices.asNewProject, [
      `${result.pages.length} of ${result.totalPages} PDF page(s) imported as ${pages.length} studio page(s)${uploaded ? `; ${uploaded} page image(s) in the asset library` : ''}.`,
      choices.asNewProject
        ? 'Opened as a new project (previous project snapshotted).'
        : 'Added to the current project — Ctrl+Z undoes the whole import.',
    ], warnings);
  };

  const handleHtmlImport = async (choices: HtmlImportChoices) => {
    const file = fileImport?.file;
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      throw new Error('That HTML file is over 10 MB — too large to import safely.');
    }
    const converted = htmlToMarkdown(await file.text());
    const title = converted.title || file.name.replace(/\.html?$/i, '') || 'Imported HTML';
    const pages: Page[] = [
      createPage(title, null, { kind: 'document', markdown: converted.markdown }),
    ];
    if (choices.includeImages && converted.images.length > 0) {
      const imagesPage = createPage(`${title} (images)`);
      converted.images.slice(0, 60).forEach((img, i) => {
        imagesPage.objects.push(
          createObject('image', { x: 60 + (i % 3) * 380, y: 60 + Math.floor(i / 3) * 320 }, {
            size: { width: 340, height: 260 },
            properties: { src: img.src, alt: img.alt, text: img.alt },
          }),
        );
      });
      pages.push(imagesPage);
    }
    finishFileImport(title, pages, choices.asNewProject, [
      `Converted to a Markdown note page${pages.length > 1 ? ` plus ${Math.min(60, converted.images.length)} image object(s)` : ''}. Scripts and handlers were stripped; nothing executed.`,
      choices.asNewProject
        ? 'Opened as a new project (previous project snapshotted).'
        : 'Added to the current project — Ctrl+Z undoes the whole import.',
    ], converted.warnings);
  };

  /** Page SVG with image bytes embedded (assets + fetchable URLs) so the
   *  file is self-contained; failures export as labeled placeholders. */
  const buildExportSvg = async (): Promise<string> => {
    const { overrides, failures } = await embedPageImages(page, api.baseUrl);
    if (failures.length > 0) {
      setSearchNote(
        `Export note: ${failures.length} image(s) could not be embedded (backend offline or blocked by the image host) and exported as placeholders/references.`,
      );
    }
    return pageToSvg(project, page, { imageSrcOverrides: overrides });
  };

  const exportPageSvg = async () => {
    setExportMenuOpen(false);
    downloadBlob(
      new Blob([await buildExportSvg()], { type: 'image/svg+xml' }),
      pageExportFilename(project, page.name, 'svg'),
    );
  };

  /** Note pages: the faithful export is the Markdown source itself. */
  const exportPageMarkdown = () => {
    setExportMenuOpen(false);
    downloadBlob(
      new Blob([documentPageMarkdown(page)], { type: 'text/markdown' }),
      pageExportFilename(project, page.name, 'md'),
    );
  };

  const exportPagePng = async () => {
    setExportMenuOpen(false);
    const svg = await buildExportSvg();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      try {
        const scale = 2;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas is unavailable in this browser.');
        ctx.fillStyle = '#10121d';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          if (blob) downloadBlob(blob, pageExportFilename(project, page.name, 'png'));
          else window.alert('PNG export failed — try SVG instead.');
        }, 'image/png');
      } catch {
        URL.revokeObjectURL(url);
        window.alert(
          'PNG export failed (an external image may block it) — the SVG export always works.',
        );
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      window.alert('PNG export failed — try SVG instead.');
    };
    img.src = url;
  };

  /**
   * 📜 Scrollytelling export: the whole project as one self-contained HTML
   * file — sticky stage, scroll-driven step reveal + camera framing.
   * Images embed as data URIs when fetchable; failures placeholder.
   */
  const exportScrollyHtml = async () => {
    setExportMenuOpen(false);
    const { overrides, failures } = await embedProjectImages(project, api.baseUrl);
    downloadBlob(
      new Blob([buildScrollyHtml(project, { imageSrcOverrides: overrides })], {
        type: 'text/html',
      }),
      scrollyFilename(project),
    );
    const stepCount = extractScrollySteps(project).length;
    setSearchNote(
      `📜 Exported scrollytelling HTML — ${stepCount} scroll step${stepCount === 1 ? '' : 's'}, ` +
        'one self-contained file that works offline. Open it in any browser and scroll.' +
        (failures.length > 0
          ? ` Note: ${failures.length} image(s) could not be embedded (backend offline or blocked by the image host) and exported as labeled placeholders.`
          : ''),
    );
  };

  /**
   * Download a whole-library backup bundle. When the backend is up this is
   * every stored project, with the current local version merged in if it
   * has unsynced edits (or is not in the library yet). Offline, the bundle
   * contains just the current local project, and says so.
   */
  const backupLibrary = async () => {
    setExportMenuOpen(false);
    let bundle: LibraryBackup;
    let note: string;
    try {
      bundle = await sync.backupLibrary();
      const idx = bundle.projects.findIndex((p) => p.id === project.id);
      if (idx >= 0) {
        if (JSON.stringify(bundle.projects[idx]) !== JSON.stringify(project)) {
          bundle.projects[idx] = cloneProject(project);
          note = 'Included your current project with its latest local edits.';
        } else {
          note = 'Your current project was already up to date in the library.';
        }
      } else {
        bundle.projects.unshift(cloneProject(project));
        note = 'Included your current project, which was not in the library yet.';
      }
      bundle.exportedAt = new Date().toISOString();
    } catch {
      bundle = makeLibraryBackup([project]);
      const refs = referencedAssetIds(project).length;
      note =
        'Backend offline, so this backup contains only your current local project' +
        (refs > 0
          ? ` and none of its ${refs} uploaded image asset(s) — asset: references will need the backend library (or a backup made while it is running) to resolve.`
          : '.') +
        ' Start the backend and back up again for the whole library.';
    }
    downloadBlob(
      new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
      backupFilename(),
    );
    const assetCount = bundle.assets?.length ?? 0;
    setImportReport({
      title: '⬇ Library backup downloaded',
      lines: [
        `${bundle.projects.length} project${bundle.projects.length === 1 ? '' : 's'}${assetCount ? ` and ${assetCount} image asset${assetCount === 1 ? '' : 's'} (bytes embedded)` : ''} in ${backupFilename()}.`,
        note,
        'Restore it any time with Import (or 📚 Library → Restore backup…). Restoring never overwrites: project id collisions become copies, asset collisions are remapped with references rewritten.',
      ],
      warnings: [],
      errors: [],
      actions: [],
    });
  };

  const openImportedProject = (imported: Project, asCopy: boolean) => {
    if (
      sync.hasPendingChanges &&
      !window.confirm(
        'Your current project has changes not yet synced to the library. Importing replaces the local copy — a snapshot is taken first, and Export keeps a file. Continue?',
      )
    ) {
      return;
    }
    snapshots.takeSnapshot('before-import');
    store.loadProject(prepareImportedProject(imported, asCopy));
    clearSelection();
    setView({ x: 40, y: 30, scale: 1 });
    setImportReport(null);
  };

  const restoreBundle = async (bundle: LibraryBackup, warnings: string[]) => {
    setImportBusy(true);
    try {
      const result = await sync.restoreLibrary(bundle);
      const copies = result.created.filter((c) => c.copiedFrom).length;
      const remapped = Object.keys(result.assetIdMap ?? {}).length;
      setImportReport({
        title: '⬆ Backup restored',
        lines: [
          `Created ${result.created.length} project${result.created.length === 1 ? '' : 's'} in the library${copies ? ` (${copies} as copies because their ids already existed)` : ''}.`,
          ...((result.assetsCreated ?? 0) + (result.assetsDeduped ?? 0) > 0
            ? [
                `Image assets: ${result.assetsCreated ?? 0} restored, ${result.assetsDeduped ?? 0} already present${remapped ? `, ${remapped} remapped to new ids with project references rewritten` : ''}.`,
              ]
            : []),
          result.skipped > 0
            ? `Skipped ${result.skipped} project${result.skipped === 1 ? '' : 's'} — see problems below.`
            : 'Nothing was skipped, and nothing existing was overwritten.',
          'Open 📚 Library to browse the restored projects.',
        ],
        warnings,
        errors: result.errors,
        actions: [
          {
            label: 'Open library',
            primary: true,
            onClick: () => {
              setImportReport(null);
              setLibraryOpen(true);
            },
          },
        ],
      });
    } catch (err) {
      setImportReport({
        title: '⬆ Restore needs the backend',
        lines: [
          'Restoring a whole backup writes to the library, so the backend must be running (see README). Nothing was changed.',
          bundle.projects.length > 0
            ? `You can still open the first project in the bundle (“${bundle.projects[0].name}”) locally right now.`
            : 'The bundle contains no projects.',
          err instanceof Error ? err.message : String(err),
        ],
        warnings,
        errors: [],
        actions:
          bundle.projects.length > 0
            ? [
                {
                  label: `Open “${bundle.projects[0].name}” locally`,
                  primary: true,
                  onClick: () => openImportedProject(bundle.projects[0], true),
                },
              ]
            : [],
      });
    } finally {
      setImportBusy(false);
    }
  };

  /**
   * Import a dropped/picked file: a single project (validation report +
   * copy-vs-replace choice, copy is the safe default on id collision) or a
   * library backup bundle (restore into the backend). Hard errors change
   * nothing.
   */
  const importFile = async (file: File) => {
    if (isPdfFile(file)) {
      setFileImport({ file, kind: 'pdf' });
      return;
    }
    if (isHtmlFile(file)) {
      setFileImport({ file, kind: 'html' });
      return;
    }
    if (isDommandFile(file) || /\.txt$/i.test(file.name)) {
      openDommand(await file.text());
      setSearchNote(`⌨️ Loaded “${file.name}” into Dommand — Validate, then Build.`);
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      setImportReport({
        title: '⛔ Could not import',
        lines: [`“${file.name}” is not valid JSON. Nothing was changed.`],
        warnings: [],
        errors: ['The file could not be parsed as JSON.'],
        actions: [],
      });
      return;
    }

    if (isLibraryBackup(raw)) {
      const { backup, errors, warnings } = validateLibraryBackup(raw);
      if (!backup || backup.projects.length === 0) {
        setImportReport({
          title: '⛔ Could not restore backup',
          lines: [`“${file.name}” contains no restorable projects. Nothing was changed.`],
          warnings,
          errors: errors.length > 0 ? errors : ['No valid projects in the bundle.'],
          actions: [],
        });
        return;
      }
      setImportReport({
        title: '⬆ Restore library backup?',
        lines: [
          `“${file.name}” holds ${backup.projects.length} project${backup.projects.length === 1 ? '' : 's'}${backup.assets?.length ? ` and ${backup.assets.length} embedded image asset${backup.assets.length === 1 ? '' : 's'}` : ''} (exported ${new Date(backup.exportedAt).toLocaleString()}).`,
          'Restoring creates them in the library; any whose id already exists become copies, and colliding assets are remapped with references rewritten. Nothing existing is overwritten.',
        ],
        warnings,
        errors,
        actions: [
          {
            label: `Restore ${backup.projects.length} project${backup.projects.length === 1 ? '' : 's'}`,
            primary: true,
            onClick: () => void restoreBundle(backup, warnings),
          },
        ],
      });
      return;
    }

    const { project: imported, errors, warnings } = validateProjectDetailed(raw);
    if (!imported) {
      setImportReport({
        title: '⛔ Could not import project',
        lines: [`“${file.name}” could not be imported. Nothing was changed.`],
        warnings,
        errors,
        actions: [],
      });
      return;
    }
    const objectCount = imported.pages.reduce((n, pg) => n + pg.objects.length, 0);
    let collides = imported.id === project.id || imported.id === sync.backendId;
    if (!collides && sync.online) {
      try {
        const library = await sync.listLibrary();
        collides = library.some((p) => p.id === imported.id);
      } catch {
        /* offline race: local collision check already done */
      }
    }
    setImportReport({
      title: '⬆ Import project?',
      lines: [
        `“${imported.name}” — ${imported.pages.length} page${imported.pages.length === 1 ? '' : 's'}, ${objectCount} objects.`,
        collides
          ? 'A project with this id already exists here/in the library. Importing as a copy is safest; replacing keeps the id and will overwrite that library copy on sync.'
          : 'It will replace the project currently open (a snapshot of the current state is taken first).',
      ],
      warnings,
      errors: [],
      actions: [
        {
          label: collides ? 'Import as copy (recommended)' : 'Import',
          primary: true,
          onClick: () => openImportedProject(imported, collides),
        },
        ...(collides
          ? [
              {
                label: 'Replace existing (same id)',
                danger: true,
                onClick: () => openImportedProject(imported, false),
              },
            ]
          : [
              {
                label: 'Import as copy',
                onClick: () => openImportedProject(imported, true),
              },
            ]),
      ],
    });
  };

  // Drag-and-drop anywhere on the app (not while presenting): image files
  // upload + land at the drop point; project/backup JSON imports.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e) || presenting) return;
      e.preventDefault();
      depth += 1;
      setDragOver(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragOver(false);
      if (presenting) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      const images = files.filter((f) => isImageFile(f));
      const others = files.filter((f) => !isImageFile(f));
      if (images.length > 0) {
        const rect = canvasRef.current?.getBoundingClientRect();
        const v = viewRef.current;
        const center =
          rect &&
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
            ? {
                x: (e.clientX - rect.left - v.x) / v.scale,
                y: (e.clientY - rect.top - v.y) / v.scale,
              }
            : canvasCenterWorld();
        void uploadAndInsertImages(images, center);
      }
      if (others.length > 0) void importFile(others[0]);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
    // importFile closes over current project/sync; rebind when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, sync, presenting, uploadAndInsertImages, canvasCenterWorld]);

  // Paste an image from the clipboard (Ctrl/Cmd+V when not typing).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (presenting) return;
      const el = document.activeElement;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        (el instanceof HTMLElement && el.isContentEditable)
      ) {
        return;
      }
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => isImageFile(f));
      if (files.length === 0) return;
      e.preventDefault();
      void uploadAndInsertImages(files, canvasCenterWorld());
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [presenting, uploadAndInsertImages, canvasCenterWorld]);

  const restoreSnapshot = (snapshot: ProjectSnapshot) => {
    snapshots.takeSnapshot('before-restore');
    store.loadProject(cloneProject(snapshot.project));
    clearSelection();
    setView({ x: 40, y: 30, scale: 1 });
  };

  const saveNow = () => {
    try {
      localStorage.setItem('visual-explanation-studio:project', serializeProject(project));
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1400);
    } catch {
      window.alert('Local storage is unavailable; use Export to save a file instead.');
    }
    // Explicit Save also syncs to the library (creating the entry if needed);
    // if the backend is offline this is a no-op and local save stands.
    void sync.syncNow();
  };

  const newProject = () => {
    if (
      window.confirm(
        'Start a new empty project? A snapshot of the current state is taken first (📚 Library → 🕐 Snapshots), and Export keeps a file.',
      )
    ) {
      snapshots.takeSnapshot('before-new');
      store.loadProject(createProject());
      clearSelection();
    }
  };

  /* ---------- keyboard ---------- */

  useEffect(() => {
    const isTyping = () => {
      const el = document.activeElement;
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (docsArticleId) return; // Docs overlay owns keys (Esc, /)
      if (quizOpen) return; // 🎓 Quiz overlay owns keys (Esc, Space, 1-4)
      if (e.key === '?' && !isTyping() && !e.metaKey && !e.ctrlKey && !e.altKey && !presenting && !searchOpen) {
        e.preventDefault();
        setDocsArticleId('welcome-tour');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!presenting) { if (searchOpen) setSearchOpen(false); else openSearch(''); }
        return;
      }
      if (searchOpen || presenting) return; // overlay/presentation own keys (Esc closes overlay first)
      if (!isTyping() && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === '[' || e.key === ']')) {
        e.preventDefault();
        panelActionsRef.current.togglePanelById(e.key === '[' ? 'left' : 'right');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        panelActionsRef.current.toggleBothPanels();
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft' && !isTyping()) {
        e.preventDefault();
        goBackPage();
        return;
      }
      if (e.code === 'Space' && !isTyping()) spaceDown.current = true;
      if (isTyping()) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && e.shiftKey && key === 'c') {
        // Copy animation (keyframes; presets convert) from the selection.
        e.preventDefault();
        const source = page.objects.find(
          (o) => selectedIds.includes(o.id) && (o.properties.keyframes || o.properties.animation),
        );
        if (source) void animLib.copyAnimation(source);
        else showCodeToast('Select an animated object to copy its animation.', 'warn');
      } else if (mod && e.shiftKey && key === 'v') {
        // Paste animation onto the selection (system clipboard wins).
        e.preventDefault();
        void pasteAnimation();
      } else if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        store.redo();
      } else if (mod && key === 'g') {
        e.preventDefault();
        if (e.shiftKey) ungroupSelection();
        else groupSelection();
      } else if (mod && key === 'a') {
        e.preventDefault();
        setSelectedIds(page.objects.filter(isVisible).map((o) => o.id));
      } else if (mod && key === 'd') {
        e.preventDefault();
        if (selectedIds.length > 0) duplicateObjects(selectedIds);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0) {
        e.preventDefault();
        deleteObjects(selectedIds);
      } else if (!mod && key === 'p') {
        toggleDrawMode();
      } else if (e.key === 'Escape') {
        if (previewStepIndex !== null || playback) {
          exitStepPreview();
          return;
        }
        if (drawMode) {
          setDrawMode(false);
          setDraftStroke(null);
          drag.current = null;
          return;
        }
        setConnectFrom(null);
        if (enteredGroupId) {
          // Exit the group, keeping the whole group selected.
          setSelectedIds(page.objects.filter((o) => o.groupId === enteredGroupId).map((o) => o.id));
          setEnteredGroupId(null);
        } else {
          clearSelection();
        }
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
  }, [store, selectedIds, deleteObjects, duplicateObjects, groupSelection, ungroupSelection, enteredGroupId, page, isVisible, clearSelection, drawMode, toggleDrawMode, previewStepIndex, playback, exitStepPreview, searchOpen, presenting, goBackPage, animLib, pasteAnimation, showCodeToast, docsArticleId, quizOpen]);

  /* 🎓 Quiz: due-count badge (whole-project deck vs the SRS store).
     Recomputed when the project changes and when the quiz closes
     (grading inside it writes the store, not the project). */
  const quizDueCount = useMemo(() => {
    try {
      const storeSrs = loadSrsStore() ?? {};
      const now = Date.now();
      // isDue counts new cards as due (core semantics).
      return buildQuizDeck(project, 'project').filter((card) =>
        isDue(storeSrs[srsKey(project.id, card.id)], now),
      ).length;
    } catch {
      return 0;
    }
    // quizOpen is a deliberate dependency: closing the quiz re-reads SRS.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, quizOpen]);

  const center = (o: StudioObject) => ({
    x: o.position.x + o.size.width / 2,
    y: o.position.y + o.size.height / 2,
  });

  if (presenting) {
    return (
      <Presentation
        project={project}
        initialPageId={page.id}
        onExit={() => setPresenting(false)}
        onRunClickCode={handlePresentationClickCode}
        onStepRevealed={handleStepRevealed}
        codeAnimateSignal={codeAnimateSignal}
        codeToast={codeToast}
        enabledPluginIds={plugins.enabledIds}
        imageEpoch={imageEpoch}
        logoSettings={logoSettings}
        onLogoSettingsChange={setLogoSettings}
        variables={variableScope.values}
        duplicateSliderIds={duplicateSliderIds}
        onSliderValue={handleSliderValue}
      />
    );
  }

  const addPage = (kind: PageKind) => {
    const p =
      kind === 'document'
        ? createPage(
            `Note ${project.pages.filter((pg) => pg.kind === 'document').length + 1}`,
            null,
            {
              kind: 'document',
              markdown:
                '# New note\n\nWrite **Markdown** here — headings, lists, - [ ] tasks, > quotes.\n\nThis page presents as a readable slide and exports as .md.',
            },
          )
        : createPage(`Page ${project.pages.length + 1}`);
    pageCameras.current.set(page.id, viewRef.current);
    setPageHistory((h) => [...h.slice(-49), page.id]);
    store.commit({ ...project, pages: [...project.pages, p], activePageId: p.id });
    setView({ x: 40, y: 30, scale: 1 });
    clearSelection();
    if (kind === 'document') { setDrawMode(false); setTimelineOpen(false); }
  };
  const addNestedPage = (parentPageId: string) => {
    if (pageDepth(project.pages, parentPageId) >= MAX_PAGE_DEPTH) {
      window.alert(`Pages can nest at most ${MAX_PAGE_DEPTH} levels deep.`);
      return;
    }
    const parent = project.pages.find((pg) => pg.id === parentPageId);
    const p = createPage(`Inside ${parent?.name ?? 'page'}`, parentPageId);
    pageCameras.current.set(page.id, viewRef.current);
    setPageHistory((h) => [...h.slice(-49), page.id]);
    store.commit({ ...project, pages: [...project.pages, p], activePageId: p.id });
    setView({ x: 40, y: 30, scale: 1 });
    clearSelection();
  };
  const startPresenting = () => {
    exitStepPreview();
    setPresenting(true);
  };

  const canGroup =
    selectedObjects.length >= 2 &&
    !(
      selectedObjects.every((o) => o.groupId) &&
      new Set(selectedObjects.map((o) => o.groupId)).size === 1
    );
  const canUngroup = selectedObjects.some((o) => o.groupId);
  const canvasRect = canvasRef.current?.getBoundingClientRect();

  const openQuiz = (mode: QuizModeFilter = 'all') => {
    setQuizInitialMode(mode);
    setQuizNonce((n) => n + 1);
    setQuizOpen(true);
  };
  /* Mirror load-sample exactly (snapshot first), then open the quiz. */
  const loadGermanSampleQuiz = () => {
    snapshots.takeSnapshot('before-sample');
    store.loadProject(germanSampleQuizProject());
    clearSelection();
    openQuiz('all');
  };

  /* 📖 Docs try-it actions: close docs, then perform/open the real feature.
     Insertions are normal undoable edits; nothing overwrites user content
     (load-sample snapshots first, like the More menu). */
  const insertExampleStructure = (kind: 'cycle' | 'toggles') => {
    if (onDocumentPage) {
      setSearchNote('📝 Note pages hold Markdown, not objects — switch to a canvas page to insert a structure.');
      return;
    }
    const config = defaultStructure(kind);
    const size = { ...STRUCTURE_META[kind].defaultSize };
    const position = findSpawnPosition(
      page.objects.map((o) => ({ ...o.position, ...o.size })),
      viewportWorldRect(),
      size,
    );
    const obj = createObject('structure', position, {
      size,
      properties: { text: config.title, fontSize: 16, color: '#f4f4f8', structure: config },
    });
    updatePage({ ...page, objects: [...page.objects, obj] });
    setSelectedIds([obj.id]);
    setEnteredGroupId(null);
    setSearchNote(`🎨 Inserted ${STRUCTURE_META[kind].label} example “${config.title}” — double-click to edit, Ctrl+Z to undo.`);
  };
  const insertLiveDataExample = () => {
    if (onDocumentPage) {
      setSearchNote('📝 Note pages hold Markdown, not objects — switch to a canvas page to insert live data.');
      return;
    }
    const taken = new Set(variableScope.sliders.map((r) => r.config.name));
    let name = 'users';
    let n = 2;
    while (taken.has(name)) { name = `users${n}`; n += 1; }
    const base = findSpawnPosition(
      page.objects.map((o) => ({ ...o.position, ...o.size })),
      viewportWorldRect(),
      { width: 900, height: 380 },
    );
    const slider = createObject('slider', base, {
      size: { width: 400, height: 110 },
      properties: {
        text: 'Users', fontSize: 16, color: '#f4f4f8',
        fill: 'rgba(255, 255, 255, 0.04)',
        slider: { name, label: 'Users', value: 120, min: 0, max: 500, step: 10, unit: ' users' },
      },
    });
    const text = createObject('text', { x: base.x, y: base.y + 140 }, {
      size: { width: 400, height: 90 },
      properties: {
        text: `With {{${name}}} users, about {{round(${name} * 0.4)}} are active daily.`,
        fontSize: 22, color: '#dfe3f5',
      },
    });
    const chart = createObject('chart', { x: base.x + 440, y: base.y }, {
      size: { width: 460, height: 340 },
      properties: {
        text: 'Audience by segment', fontSize: 16, color: '#f4f4f8',
        fill: 'rgba(255, 255, 255, 0.04)',
        chart: {
          kind: 'bar', title: 'Audience by segment', xLabel: 'Segment', yLabel: 'People',
          rows: [
            { label: 'Visitors', value: 120, valueExpr: name },
            { label: 'Active', value: 48, valueExpr: `round(${name} * 0.4)` },
            { label: 'Paying', value: 12, valueExpr: `round(${name} * 0.1)` },
          ],
        },
      },
    });
    updatePage({ ...page, objects: [...page.objects, slider, text, chart] });
    setSelectedIds([slider.id]);
    setEnteredGroupId(null);
    setSearchNote(`📊 Inserted live data: drag the Users slider — the text and chart follow {{${name}}}. Ctrl+Z to undo.`);
  };
  const insertEquationExample = () => {
    if (onDocumentPage) {
      setSearchNote('📝 Note pages hold Markdown, not objects — switch to a canvas page to insert an equation.');
      return;
    }
    const size = { width: 720, height: 190 };
    const position = findSpawnPosition(
      page.objects.map((o) => ({ ...o.position, ...o.size })),
      viewportWorldRect(),
      size,
    );
    const obj = createObject('equation', position, {
      size,
      properties: {
        text: 'Quadratic formula derivation',
        fontSize: 32,
        color: '#f4f4f8',
        fill: 'rgba(255, 255, 255, 0.04)',
        equation: { ...quadraticEquation(), fontSize: 32 },
      },
    });
    updatePage({ ...page, objects: [...page.objects, obj] });
    setSelectedIds([obj.id]);
    setEnteredGroupId(null);
    setSearchNote('∑ Inserted the quadratic-formula derivation (4 states) — edit states in the inspector, present and click it to transform. Ctrl+Z to undo.');
  };
  const docsTryIt = (action: TryItActionId) => {
    setDocsArticleId(null);
    switch (action) {
      case 'load-sample':
        snapshots.takeSnapshot('before-sample');
        store.loadProject(sampleProject());
        clearSelection();
        break;
      case 'present': startPresenting(); break;
      case 'add-text': addObject('text'); break;
      case 'draw': if (!drawMode) toggleDrawMode(); break;
      case 'add-note-page': addPage('document'); break;
      case 'add-canvas-page': addPage('canvas'); break;
      case 'open-customization': openCustomization(); break;
      case 'insert-cycle': insertExampleStructure('cycle'); break;
      case 'insert-toggles': insertExampleStructure('toggles'); break;
      case 'open-timeline': openTimeline(); break;
      case 'open-assets': setAssetsMode({ kind: 'insert' }); break;
      case 'search': openSearch(''); break;
      case 'commands': openSearch('>'); break;
      case 'open-code': setTimelineOpen(false); setCodeStudioOpen(true); break;
      case 'open-plugins': setPluginsInitialTab('installed'); setPluginsOpen(true); break;
      case 'open-marketplace': setPluginsInitialTab('marketplace'); setPluginsOpen(true); break;
      case 'open-library': setLibraryOpen(true); break;
      case 'export-json': exportJson(); break;
      case 'export-scrolly': void exportScrollyHtml(); break;
      case 'backup': void backupLibrary(); break;
      case 'import': fileRef.current?.click(); break;
      case 'zoom-fit': zoomFit(); break;
      case 'open-dommand': openDommand(); break;
      case 'download-agents': downloadAgentsMd(); break;
      case 'reset-layout': resetLayout(); break;
      case 'theme-leklaro': setTheme('leklaro'); break;
      case 'theme-dark': setTheme('dark'); break;
      case 'theme-light': setTheme('light'); break;
      case 'present-logo':
        setLogoSettings((cur) => ({ ...cur, visible: true }));
        startPresenting();
        break;
      case 'open-quiz': openQuiz(); break;
      case 'load-quiz-sample': loadGermanSampleQuiz(); break;
      case 'add-chart': addObject('chart'); break;
      case 'insert-live-data': insertLiveDataExample(); break;
      case 'add-equation': addObject('equation'); break;
      case 'insert-equation-example': insertEquationExample(); break;
    }
  };

  /* Command palette registry (Ctrl/Cmd+K, '>' prefix; core/commands.ts).
     Disabled commands stay visible with the reason they can't run. */
  const docReason = onDocumentPage ? 'Note pages hold Markdown, not objects' : null;
  const noSelection = selectedIds.length === 0 ? 'Select an object first' : null;
  const commands: Command[] = [
    { id: 'add-text', title: 'Add text', icon: 'T', keywords: 'insert create label heading', disabledReason: docReason, run: () => addObject('text') },
    { id: 'add-block', title: 'Add block (rectangle shape)', icon: '▭', keywords: 'insert shape rect box', disabledReason: docReason, run: () => addObject('shape', 'rect') },
    { id: 'add-circle', title: 'Add circle shape', icon: '●', keywords: 'insert shape round', disabledReason: docReason, run: () => addObject('shape', 'circle') },
    { id: 'add-note', title: 'Add markdown note object', icon: '🗒', keywords: 'insert sticky markdown', disabledReason: docReason, run: () => addObject('note') },
    { id: 'add-container', title: 'Add container', icon: '▦', keywords: 'insert group box portal frame', disabledReason: docReason, run: () => addObject('container') },
    { id: 'add-image', title: 'Add image…', icon: '🖼', keywords: 'insert picture upload asset', disabledReason: docReason, run: () => addObject('image') },
    { id: 'add-chart', title: 'Add chart (bar/line/pie, CSV data)', icon: '📊', keywords: 'insert chart graph data csv bar line pie plot statistics', disabledReason: docReason, run: () => addObject('chart') },
    { id: 'add-slider', title: 'Add slider variable', icon: '🎚️', keywords: 'insert slider variable live data binding parameter control', disabledReason: docReason, run: () => addObject('slider') },
    { id: 'insert-live-data', title: 'Insert live data example (slider + chart + bound text)', icon: '📊', keywords: 'live data slider chart binding variable example demo', disabledReason: docReason, run: insertLiveDataExample },
    { id: 'add-equation', title: 'Add equation (LaTeX math)', icon: '∑', keywords: 'insert equation math latex formula katex derivation algebra calculus', disabledReason: docReason, run: () => addObject('equation') },
    { id: 'insert-equation-example', title: 'Insert quadratic derivation example (4 states)', icon: '∑', keywords: 'equation math latex quadratic formula derivation example demo states highlight', disabledReason: docReason, run: insertEquationExample },
    { id: 'draw', title: drawMode ? 'Exit draw mode' : 'Draw (freehand sketch)', icon: '✏️', keywords: 'pen pencil stroke sketch', shortcut: 'P', disabledReason: docReason, run: toggleDrawMode },
    { id: 'new-canvas-page', title: 'New canvas page', icon: '▤', keywords: 'add page slide', run: () => addPage('canvas') },
    { id: 'new-note-page', title: 'New note page (Markdown)', icon: '📝', keywords: 'add document page notes', run: () => addPage('document') },
    { id: 'new-nested-page', title: 'New nested page inside this page', icon: '⤵', keywords: 'add child subpage dive', disabledReason: pageDepth(project.pages, page.id) >= MAX_PAGE_DEPTH ? `Max nesting depth (${MAX_PAGE_DEPTH}) reached` : null, run: () => addNestedPage(page.id) },
    { id: 'present', title: 'Present', icon: '▶', keywords: 'slideshow story play fullscreen', run: startPresenting },
    { id: 'toggle-logo3d', title: `${logoSettings.visible ? 'Hide' : 'Show'} 3D logo in presentation`, icon: '◆', keywords: 'logo 3d spin floating badge presentation brand movable drag', shortcut: 'L (presenting)', run: () => setLogoSettings((cur) => ({ ...cur, visible: !cur.visible })) },
    { id: 'present-logo3d', title: 'Present with floating 3D logo', icon: '◆', keywords: 'logo 3d spin present badge drag corner', run: () => { setLogoSettings((cur) => ({ ...cur, visible: true })); startPresenting(); } },
    { id: 'open-quiz', title: 'Open quiz mode', icon: '🎓', keywords: 'quiz flashcards study learn review srs spaced repetition german vocabulary test', run: () => openQuiz() },
    { id: 'review-due-quiz', title: `Review due quiz cards${quizDueCount > 0 ? ` (${quizDueCount} due)` : ''}`, icon: '🎓', keywords: 'quiz review due srs spaced repetition flashcards study', disabledReason: quizDueCount > 0 ? null : 'No quiz cards are due right now', run: () => openQuiz('due') },
    { id: 'load-german-quiz-sample', title: 'Load German A1 sample quiz', icon: '🇩🇪', keywords: 'german deutsch a1 sample quiz flashcards sein haben vocabulary learn', run: loadGermanSampleQuiz },
    { id: 'export-json', title: 'Export project JSON', icon: '⬇', keywords: 'download save ves file', run: exportJson },
    { id: 'export-svg', title: 'Export page as SVG', icon: '⬇', keywords: 'download vector image', run: () => void exportPageSvg() },
    { id: 'export-png', title: 'Export page as PNG', icon: '⬇', keywords: 'download raster image picture', run: () => void exportPagePng() },
    { id: 'export-md', title: 'Export note page as Markdown (.md)', icon: '📝', keywords: 'download markdown source', disabledReason: onDocumentPage ? null : 'Only note pages export as Markdown', run: exportPageMarkdown },
    { id: 'export-scrolly', title: 'Export scrollytelling HTML (scroll story)', icon: '📜', keywords: 'scrollytelling scroll story webpage html share publish article blog offline self contained', run: () => void exportScrollyHtml() },
    { id: 'backup-library', title: 'Backup library (all projects)', icon: '⬇', keywords: 'download archive restore', run: () => void backupLibrary() },
    { id: 'open-library', title: 'Open project library', icon: '📚', keywords: 'projects snapshots open', run: () => setLibraryOpen(true) },
    { id: 'open-assets', title: 'Open image assets', icon: '🖼', keywords: 'images upload library', disabledReason: docReason, run: () => setAssetsMode({ kind: 'insert' }) },
    { id: 'open-customization', title: 'Open Customization (Structure Builder)', icon: '🎨', keywords: 'structure diagram cycle flow pyramid radial nested comparison toggles timeline funnel matrix kanban venn staircase builder', disabledReason: docReason, run: () => openCustomization() },
    { id: 'insert-structure', title: 'Insert structure…', icon: '🎨', keywords: 'add diagram cycle flow pyramid toggles customization', disabledReason: docReason, run: () => openCustomization() },
    { id: 'edit-structure', title: 'Edit selected structure', icon: '🎨', keywords: 'customization builder diagram', disabledReason: docReason ?? (selectedObjects.length === 1 && selectedObjects[0].type === 'structure' ? null : 'Select one structure object first'), run: () => { const sel = selectedObjects[0]; if (sel) editStructureObject(sel); } },
    { id: 'explode-structure', title: 'Explode structure into objects', icon: '💥', keywords: 'convert ungroup editable native split customization', disabledReason: docReason ?? (selectedObjects.length === 1 && selectedObjects[0].type === 'structure' ? null : 'Select one structure object first'), run: () => { const sel = selectedObjects[0]; if (sel) explodeStructureObject(sel); } },
    { id: 'implode-structure', title: 'Convert selection to structure…', icon: '🎨', keywords: 'implode combine customization builder diagram', disabledReason: docReason ?? (selectedIds.length >= 1 ? null : 'Select objects first'), run: () => convertSelectionToStructure(selectedIds) },
    { id: 'restore-structure', title: 'Restore exploded structure (exact)', icon: '↩', keywords: 'implode round-trip original customization', disabledReason: docReason ?? (explodedSnapshotFor(page, selectedIds) ? null : 'Selection has no exploded-structure snapshot'), run: () => restoreExplodedStructure(selectedIds) },
    { id: 'open-plugins', title: 'Open plugins', icon: '🧩', keywords: 'extensions tools install', run: () => { setPluginsInitialTab('installed'); setPluginsOpen(true); } },
    { id: 'open-code', title: codeStudioOpen ? 'Close Code Studio' : 'Open Code Studio', icon: '</>', keywords: 'script javascript program api', run: () => { setTimelineOpen(false); setCodeStudioOpen((cur) => !cur); } },
    { id: 'open-timeline', title: timelineOpen ? 'Close keyframe timeline' : 'Open keyframe timeline', icon: '🎬', keywords: 'animation keyframes motion', disabledReason: docReason, run: () => { if (timelineOpen) setTimelineOpen(false); else openTimeline(); } },
    { id: 'toggle-left-panel', title: `${panelVisible('left') ? 'Hide' : 'Show'} left panel (pages & objects)`, icon: '◧', keywords: 'sidebar dock float layout', shortcut: '[', run: () => togglePanelById('left') },
    { id: 'toggle-right-panel', title: `${panelVisible('right') ? 'Hide' : 'Show'} right panel (layers & inspector)`, icon: '◨', keywords: 'inspector dock float layout', shortcut: ']', run: () => togglePanelById('right') },
    { id: 'reset-layout', title: 'Reset panel layout', icon: '▦', keywords: 'panels dock default restore', run: resetLayout },
    ...THEMES.map((t) => ({
      id: `theme-${t.id}`,
      title: `Theme: ${t.label}${theme === t.id ? ' (current)' : ''}`,
      icon: t.icon,
      keywords: `theme appearance color mode ${t.id} ${t.description}`,
      run: () => setTheme(t.id),
    })),
    { id: 'zoom-fit', title: 'Zoom to fit page', icon: '⛶', keywords: 'view frame all objects', disabledReason: docReason, run: zoomFit },
    { id: 'zoom-100', title: 'Zoom to 100%', icon: '⌖', keywords: 'view actual size reset', disabledReason: docReason, run: zoomTo100 },
    { id: 'zoom-in', title: 'Zoom in', icon: '＋', keywords: 'view magnify', disabledReason: docReason, run: () => zoomBy(1.25) },
    { id: 'zoom-out', title: 'Zoom out', icon: '−', keywords: 'view shrink', disabledReason: docReason, run: () => zoomBy(1 / 1.25) },
    { id: 'group', title: 'Group selection', icon: '⧉', keywords: 'combine bundle', shortcut: 'Ctrl+G', disabledReason: docReason ?? (!canGroup ? 'Select 2+ ungrouped objects' : null), run: groupSelection },
    { id: 'ungroup', title: 'Ungroup selection', icon: '⧉', keywords: 'split unbundle', shortcut: 'Ctrl+Shift+G', disabledReason: docReason ?? (!canUngroup ? 'Selection contains no group' : null), run: ungroupSelection },
    { id: 'align-left', title: 'Align selection left', icon: '⇤', keywords: 'arrange tidy', disabledReason: docReason ?? (selectedIds.length < 2 ? 'Select 2+ objects' : null), run: () => alignSelection('left') },
    { id: 'align-top', title: 'Align selection top', icon: '⤒', keywords: 'arrange tidy', disabledReason: docReason ?? (selectedIds.length < 2 ? 'Select 2+ objects' : null), run: () => alignSelection('top') },
    { id: 'distribute', title: 'Distribute selection horizontally', icon: '⇿', keywords: 'arrange space evenly', disabledReason: docReason ?? (selectedIds.length < 3 ? 'Select 3+ objects' : null), run: distributeHorizontal },
    { id: 'duplicate', title: 'Duplicate selection', icon: '⧉', keywords: 'copy clone', shortcut: 'Ctrl+D', disabledReason: docReason ?? noSelection, run: () => duplicateObjects(selectedIds) },
    { id: 'delete', title: 'Delete selection', icon: '🗑', keywords: 'remove erase', shortcut: 'Del', disabledReason: docReason ?? noSelection, run: () => deleteObjects(selectedIds) },
    { id: 'select-all', title: 'Select all objects', icon: '▦', keywords: 'everything', shortcut: 'Ctrl+A', disabledReason: docReason, run: () => setSelectedIds(page.objects.filter(isVisible).map((o) => o.id)) },
    { id: 'undo', title: 'Undo', icon: '↩', keywords: 'revert back', shortcut: 'Ctrl+Z', disabledReason: store.canUndo ? null : 'Nothing to undo', run: store.undo },
    { id: 'redo', title: 'Redo', icon: '↪', keywords: 'reapply forward', shortcut: 'Ctrl+Shift+Z', disabledReason: store.canRedo ? null : 'Nothing to redo', run: store.redo },
    { id: 'save', title: 'Save project', icon: '💾', keywords: 'sync library persist', run: saveNow },
    { id: 'import', title: 'Import project / PDF / HTML / Dommand / backup…', icon: '⬆', keywords: 'open load file json pdf html dommand command txt', run: () => fileRef.current?.click() },
    { id: 'open-dommand', title: 'Open Dommand (build by commands)', icon: '⌨️', keywords: 'dommand commands dsl script build text circle structure', run: () => openDommand() },
    { id: 'export-dommand', title: 'Export Dommand command.txt', icon: '⌨️', keywords: 'dommand command txt download script round trip', run: exportDommandTxt },
    { id: 'download-agents', title: 'Download AGENTS.md for AI', icon: '🤖', keywords: 'agents ai chatgpt claude dommand blind build instructions', run: downloadAgentsMd },
    { id: 'search', title: 'Search objects, pages & notes…', icon: '🔍', keywords: 'find jump goto', shortcut: 'Ctrl+K', run: () => openSearch('') },
    { id: 'open-docs', title: 'Open docs (help for every feature)', icon: '📖', keywords: 'docs help guide manual how to tutorial learn', shortcut: '?', run: () => setDocsArticleId('welcome-tour') },
    ...DOCS_ARTICLES.map((article) => ({
      id: `docs-${article.id}`,
      title: `Docs: ${article.title}`,
      icon: '📖',
      keywords: `docs help guide ${article.keywords}`,
      run: () => setDocsArticleId(article.id),
    })),
  ];


  const renderPanel = (id: PanelId) => (
    <PanelShell
      key={id}
      id={id}
      title={id === 'left' ? 'Pages & objects' : 'Layers & inspector'}
      state={panelLayout[id]}
      overlay={isNarrow}
      onChange={(next) => updatePanel(id, next)}
      onHide={() => hidePanel(id)}
    >
      {id === 'left' ? (
      <Sidebar
        project={project}
        onRenameProject={(name) => store.commit({ ...project, name }, 'project-name')}
        onSelectPage={(pageId) => navigateToPage(pageId)}
        onAddPage={addPage}
        onAddNestedPage={addNestedPage}
        onIndentPage={(pageId) => {
          const target = project.pages.find((pg) => pg.id === pageId);
          if (!target) return;
          const siblings = childPages(project.pages, target.parentPageId ?? null);
          const idx = siblings.findIndex((pg) => pg.id === pageId);
          const newParent = idx > 0 ? siblings[idx - 1] : null;
          if (!newParent) {
            window.alert('No previous sibling page to nest under — add a page above it first, or use ＋ on the page it should live inside.');
            return;
          }
          const err = movePageError(project.pages, pageId, newParent.id);
          if (err) {
            window.alert(err);
            return;
          }
          store.commit({ ...project, pages: movePage(project.pages, pageId, newParent.id) });
        }}
        onOutdentPage={(pageId) => {
          const target = project.pages.find((pg) => pg.id === pageId);
          if (!target?.parentPageId) return;
          const parent = project.pages.find((pg) => pg.id === target.parentPageId);
          const err = movePageError(project.pages, pageId, parent?.parentPageId ?? null);
          if (err) {
            window.alert(err);
            return;
          }
          store.commit({
            ...project,
            pages: movePage(project.pages, pageId, parent?.parentPageId ?? null),
          });
        }}
        onRenamePage={(pageId, name) =>
          store.commit(
            { ...project, pages: project.pages.map((p) => (p.id === pageId ? { ...p, name } : p)) },
            `page-name-${pageId}`,
          )
        }
        onDeletePage={(pageId) => {
          const target = project.pages.find((pg) => pg.id === pageId);
          if (!target || project.pages.length <= 1) return;
          const kids = childPages(project.pages, pageId);
          const portals = project.pages.reduce(
            (n, pg) =>
              n + pg.objects.filter((o) => o.properties.linkedPageId === pageId).length,
            0,
          );
          const notes = [
            kids.length > 0
              ? `Its ${kids.length} nested page(s) will move up to ${target.parentPageId ? 'the parent page' : 'the top level'} (not deleted).`
              : '',
            portals > 0 ? `${portals} portal(s) linking here will be unlinked.` : '',
          ]
            .filter(Boolean)
            .join(' ');
          if (!window.confirm(`Delete page “${target.name}” and its objects? ${notes}`)) return;
          const pages = deletePageReparenting(project.pages, pageId);
          const fallback =
            target.parentPageId && pages.some((pg) => pg.id === target.parentPageId)
              ? target.parentPageId
              : pages[0].id;
          store.commit({
            ...project,
            pages,
            activePageId: project.activePageId === pageId ? fallback : project.activePageId,
          });
          setPageHistory((h) => h.filter((id) => id !== pageId));
          pageCameras.current.delete(pageId);
          clearSelection();
        }}
        onAddPageGroup={() => {
          const palette = ['#7c5cff', '#4f6df5', '#0ea47a', '#f59e0b', '#ff6b7a', '#38bdf8'];
          const count = (project.pageGroups ?? []).length;
          const group = {
            id: uid('pagegroup'),
            name: `Folder ${count + 1}`,
            color: palette[count % palette.length],
          };
          store.commit(addPageGroup(project, group));
          setSearchNote(
            `🗂 Folder “${group.name}” created — double-click its header to rename, use 🗂 on a page row to file pages into it.`,
          );
        }}
        onRenamePageGroup={(groupId, name) =>
          store.commit(renamePageGroup(project, groupId, name), `pagegroup-name-${groupId}`)
        }
        onDeletePageGroup={(groupId) => {
          const group = (project.pageGroups ?? []).find((g) => g.id === groupId);
          if (!group) return;
          const members = project.pages.filter((pg) => pg.groupId === groupId).length;
          if (
            !window.confirm(
              `Delete folder “${group.name}”? Its ${members} page(s) become ungrouped — no pages are deleted.`,
            )
          ) {
            return;
          }
          store.commit(deletePageGroup(project, groupId));
        }}
        onTogglePageGroupCollapsed={(groupId, collapsed) =>
          store.commit(setPageGroupCollapsed(project, groupId, collapsed))
        }
        onSetPageGroupColor={(groupId, color) =>
          store.commit(setPageGroupColor(project, groupId, color), `pagegroup-color-${groupId}`)
        }
        onMovePageToGroup={(pageId, groupId) =>
          store.commit(movePageToGroup(project, pageId, groupId))
        }
        onAddObject={addObject}
        pluginTools={plugins.tools}
        pluginObjectTypes={plugins.objectTypes}
        pluginNames={pluginNames}
        onPluginTool={runPluginTool}
        onAddPluginObject={addPluginObject}
        onOpenPlugins={() => { setPluginsInitialTab('installed'); setPluginsOpen(true); }}
        onOpenCustomization={() => openCustomization()}
      />
      ) : (
      <div className="right-panel">
        {!onDocumentPage && (
        <>
        <CollapsibleSection
          id="right.layers"
          title="Layers"
          badge={`${page.objects.length} · top = front`}
          className="panel-section"
          keepMounted
        >
        <LayersPanel
          page={page}
          selectedIds={selectedIds}
          onSelect={selectIds}
          onToggleObjectVisible={stableToggleObjectVisible}
          onToggleObjectLocked={stableToggleObjectLocked}
          onToggleGroupVisible={stableToggleGroupVisible}
          onToggleGroupLocked={stableToggleGroupLocked}
          onRenameGroup={stableRenameGroup}
          onReorderLayer={stableReorderLayer}
          onNudgeLayer={stableNudgeLayer}
          onConvertGroupToStructure={stableConvertGroup}
          onRestoreGroupStructure={stableRestoreGroup}
        />
        </CollapsibleSection>
        <CollapsibleSection
          id="right.steps"
          title="🎬 Story steps"
          badge={(page.steps ?? []).length}
          className="panel-section"
          defaultOpen={(page.steps ?? []).length > 0}
        >
        <StepsPanel
          page={page}
          selectedCount={selectedIds.length}
          previewStepIndex={previewStepIndex}
          onAddStep={addStep}
          onRenameStep={renameStep}
          onStepNote={setStepNote}
          onDeleteStep={deleteStep}
          onMoveStep={moveStep}
          onPreviewStep={previewStep}
        />
        </CollapsibleSection>
        </>
        )}
        <CollapsibleSection
          id="right.inspector"
          title="Inspector"
          badge={selectedIds.length > 0 ? `${selectedIds.length} selected` : undefined}
          className="panel-section"
          openSignal={selectedIds.join(',')}
        >
        <Inspector
          objects={selectedObjects}
          page={page}
          project={project}
          onLinkPortal={(obj, targetPageId) => {
            if (targetPageId) {
              const err = portalLinkError(project.pages, page.id, targetPageId);
              if (err) {
                window.alert(err);
                return;
              }
            }
            updateObject({
              ...obj,
              properties: { ...obj.properties, linkedPageId: targetPageId ?? undefined },
            });
          }}
          onCreateNestedPortal={(obj) => {
            if (pageDepth(project.pages, page.id) >= MAX_PAGE_DEPTH) {
              window.alert(`Pages can nest at most ${MAX_PAGE_DEPTH} levels deep.`);
              return;
            }
            const nested = createPage(`Inside ${page.name}`, page.id);
            const linkedObj: StudioObject = {
              ...obj,
              properties: { ...obj.properties, linkedPageId: nested.id },
            };
            store.commit({
              ...project,
              pages: [
                ...project.pages.map((pg) =>
                  pg.id === page.id
                    ? { ...pg, objects: pg.objects.map((o) => (o.id === obj.id ? linkedObj : o)) }
                    : pg,
                ),
                nested,
              ],
            });
            setSearchNote(
              `⤵ Created nested page “${nested.name}” and linked this container to it. Double-click the container to dive in.`,
            );
          }}
          onOpenPage={(pageId) => navigateToPage(pageId)}
          connecting={connectFrom !== null}
          onChange={updateObject}
          onDelete={deleteObjects}
          onDuplicate={duplicateObjects}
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
          onGroup={groupSelection}
          onUngroup={ungroupSelection}
          onAlign={alignSelection}
          onDistributeHorizontal={distributeHorizontal}
          onToggleVisible={toggleObjectVisible}
          onToggleLocked={toggleObjectLocked}
          onPreviewAnimation={previewAnimation}
          onTestTrigger={testTrigger}
          onOpenTimeline={openTimeline}
          animLib={animLib}
          onPasteAnimation={(targets, staggerStepMs) => void pasteAnimation(targets, staggerStepMs)}
          onApplyLibraryAnimation={applyLibraryAnimation}
          onChangeMany={updateObjectsMany}
          onEditCode={openCodeStudioFor}
          onEditStructure={editStructureObject}
          onPreviewStructureReveal={previewStructureReveal}
          onExplodeStructure={explodeStructureObject}
          onConvertToStructure={convertSelectionToStructure}
          onRestoreStructure={restoreExplodedStructure}
          hasExplodedSnapshot={explodedSnapshotFor(page, selectedIds) !== null}
          onRunCode={(obj) => void runObjectCode(obj, page.id)}
          codeRunning={codeRunner.running}
          onRenamePage={(pageId, name) =>
            store.commit(
              {
                ...project,
                pages: project.pages.map((pg) => (pg.id === pageId ? { ...pg, name } : pg)),
              },
              `page-name-${pageId}`,
            )
          }
          onBackgroundChange={(background: PageBackground | undefined, coalesceKey) =>
            updatePage({ ...page, background }, coalesceKey)
          }
          onMovePageToGroup={(pageId, groupId) =>
            store.commit(movePageToGroup(project, pageId, groupId))
          }
          onReplaceImageUpload={(obj, file) => void replaceImageByUpload(obj, file)}
          onPickAssetForImage={(obj) => setAssetsMode({ kind: 'replace', objectId: obj.id })}
        />
        </CollapsibleSection>
      </div>
      )}
    </PanelShell>
  );

  return (
    <div className="app">
      <main className="workspace-wrap">
        <header className="toolbar">
          <div className="toolbar-group">
            <button className="btn" disabled={!store.canUndo} onClick={store.undo} title="Undo (Ctrl+Z)">↩ Undo</button>
            <button className="btn" disabled={!store.canRedo} onClick={store.redo} title="Redo (Ctrl+Shift+Z)">↪ Redo</button>
            <button className="btn" disabled={!canGroup || onDocumentPage} onClick={groupSelection} title={onDocumentPage ? 'Note pages hold Markdown, not objects' : 'Group selection (Ctrl+G)'}>⧉ Group</button>
            <button className="btn" disabled={!canUngroup || onDocumentPage} onClick={ungroupSelection} title={onDocumentPage ? 'Note pages hold Markdown, not objects' : 'Ungroup (Ctrl+Shift+G)'}>Ungroup</button>
            <button
              className={`btn ${drawMode ? 'is-active' : ''}`}
              disabled={onDocumentPage}
              onClick={toggleDrawMode}
              title={onDocumentPage ? 'Drawing needs a canvas page — this note page holds Markdown' : 'Freehand draw (P) — drag on canvas to sketch, Esc to exit'}
            >
              ✏️ Draw
            </button>
            {drawMode && (
              <>
                <span className="pen-swatches" role="group" aria-label="Pen color">
                  {PEN_COLORS.map((c) => (
                    <button
                      key={c}
                      className={`pen-swatch ${penColor === c ? 'is-active' : ''}`}
                      style={{ background: c }}
                      title={`Pen ${c}`}
                      onClick={() => setPenColor(c)}
                    />
                  ))}
                  <input
                    type="color"
                    className="pen-color-input"
                    value={penColor}
                    title="Custom pen color"
                    onChange={(e) => setPenColor(e.target.value)}
                  />
                </span>
                <label className="pen-width" title="Pen width">
                  <input
                    type="range"
                    min={1}
                    max={16}
                    step={0.5}
                    value={penWidth}
                    onChange={(e) => setPenWidth(Number(e.target.value))}
                  />
                  <span>{penWidth}</span>
                </label>
              </>
            )}
          </div>
          <div className="toolbar-group">
            <button
              className={`btn ${panelVisible('left') ? 'is-active' : ''}`}
              onClick={() => togglePanelById('left')}
              title="Toggle left panel — pages & objects ([)"
              aria-pressed={panelVisible('left')}
            >
              ◧
            </button>
            <button
              className={`btn ${panelVisible('right') ? 'is-active' : ''}`}
              onClick={() => togglePanelById('right')}
              title="Toggle right panel — layers & inspector (])"
              aria-pressed={panelVisible('right')}
            >
              ◨
            </button>
            <button
              className="btn"
              onClick={() => openSearch('')}
              title="Search this project and the library (Ctrl+K)"
            >
              🔍 Search
            </button>
            <button
              className="btn"
              onClick={() => openSearch('>')}
              title="Command palette — every action, searchable (Ctrl+K then >)"
            >
              ⌘ Commands
            </button>
            <button
              className={`btn ${docsArticleId ? 'is-active' : ''}`}
              onClick={() => setDocsArticleId('welcome-tour')}
              title="Docs — every feature explained with examples and try-it buttons (?)"
            >
              📖 Docs
            </button>
            <button
              className={`btn ${dommandOpen ? 'is-active' : ''}`}
              onClick={() => openDommand()}
              title="⌨️ Dommand — build a project by writing commands, export command.txt, download AGENTS.md for any AI"
            >
              ⌨️ Dommand
            </button>
            <button
              className={`btn ${codeStudioOpen ? 'is-active' : ''}`}
              onClick={() => { setTimelineOpen(false); setCodeStudioOpen((cur) => !cur); }}
              title="Code Studio — write sandboxed JavaScript that builds and animates this explanation"
            >
              {'</>'} Code
            </button>
            <button
              className={`btn ${timelineOpen ? 'is-active' : ''}`}
              disabled={onDocumentPage}
              onClick={() => {
                if (timelineOpen) setTimelineOpen(false);
                else openTimeline();
              }}
              title={onDocumentPage ? 'Note pages have no objects to animate' : 'Keyframe timeline — author per-object keyframed animation (opacity, position, scale, rotation)'}
            >
              🎬 Timeline
            </button>
            <button
              className={`btn ${builder ? 'is-active' : ''}`}
              disabled={onDocumentPage}
              onClick={() => (builder ? setBuilder(null) : openCustomization())}
              title={onDocumentPage ? 'Note pages hold Markdown, not objects' : '🎨 Customization — build cycle/flow/pyramid/radial/nested/comparison/toggles structures as one object'}
            >
              🎨 Customization
            </button>
            <button
              className={`btn ${pluginsOpen ? 'is-active' : ''}`}
              onClick={() => { setPluginsInitialTab('installed'); setPluginsOpen(true); }}
              title="Plugins — sandboxed extensions with permission-gated access"
            >
              🧩 Plugins{plugins.tools.length > 0 ? ` (${plugins.tools.length})` : ''}
            </button>
            <button
              className={`btn ${assetsMode ? 'is-active' : ''}`}
              disabled={onDocumentPage}
              onClick={() => setAssetsMode({ kind: 'insert' })}
              title={onDocumentPage ? 'Note pages hold Markdown, not images' : 'Image assets — upload, insert, and manage library images (or drop/paste onto the canvas)'}
            >
              🖼 Assets
            </button>
            <button
              className={`btn quiz-toolbar-btn ${quizOpen ? 'is-active' : ''}`}
              onClick={() => openQuiz()}
              title={quizDueCount > 0 ? `🎓 Quiz Mode — ${quizDueCount} card${quizDueCount === 1 ? '' : 's'} due for review` : '🎓 Quiz Mode — flashcards, choice & fill-blank with spaced repetition'}
            >
              🎓 Quiz
              {quizDueCount > 0 && (
                <span className="quiz-due-badge" aria-label={`${quizDueCount} due`}>
                  {quizDueCount}
                </span>
              )}
            </button>
            <button
              className="btn present-btn"
              onClick={() => {
                exitStepPreview();
                setPresenting(true);
              }}
              title="Present this explanation step by step (Esc exits)"
            >
              ▶ Present
            </button>
            <button className="btn" disabled={onDocumentPage} onClick={() => zoomBy(1 / 1.2)} title={onDocumentPage ? 'Note pages do not zoom' : undefined}>−</button>
            <span className="zoom-label">{onDocumentPage ? '📝' : `${Math.round(view.scale * 100)}%`}</span>
            <button className="btn" disabled={onDocumentPage} onClick={() => zoomBy(1.2)} title={onDocumentPage ? 'Note pages do not zoom' : undefined}>＋</button>
            <button className="btn" disabled={onDocumentPage} onClick={zoomFit} title={onDocumentPage ? 'Note pages do not zoom' : 'Zoom to fit all objects'}>Fit</button>
            <button className="btn" disabled={onDocumentPage} onClick={zoomTo100} title={onDocumentPage ? 'Note pages do not zoom' : 'Zoom to 100%'}>100%</button>
          </div>
          <div className="toolbar-group">
            <button className="btn" onClick={() => setLibraryOpen(true)} title="Open the project library (backend)">
              📚 Library
            </button>
            <button className="btn" onClick={saveNow}>{savedFlash ? '✓ Saved' : 'Save'}</button>
            <span className="export-menu-wrap" ref={exportMenuRef}>
              <button
                className={`btn ${exportMenuOpen ? 'is-active' : ''}`}
                data-dismiss-toggle
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
                onClick={() => { setMoreMenuOpen(false); setExportMenuOpen((open) => !open); }}
                title="Export project JSON, scrollytelling HTML, Dommand command.txt, AGENTS.md, page SVG/PNG, or a library backup"
              >
                ⬇ Export
              </button>
              {exportMenuOpen && (
                <span className="export-menu" role="menu">
                  <button className="export-menu-item" onClick={exportJson}>
                    Project JSON (.ves.json)
                  </button>
                  {onDocumentPage && (
                    <button className="export-menu-item" onClick={exportPageMarkdown}>
                      📝 Download note as Markdown (.md)
                    </button>
                  )}
                  <button className="export-menu-item" onClick={() => void exportPageSvg()}>
                    {onDocumentPage ? 'Note page as SVG (text picture)' : 'Current page as SVG'}
                  </button>
                  <button className="export-menu-item" onClick={() => void exportPagePng()}>
                    {onDocumentPage ? 'Note page as PNG (text picture)' : 'Current page as PNG'}
                  </button>
                  <button className="export-menu-item" onClick={() => void exportScrollyHtml()}>
                    📜 Scrollytelling HTML (scroll story)
                  </button>
                  <button className="export-menu-item" onClick={exportDommandTxt}>
                    ⌨️ Dommand command.txt (.dommand.txt)
                  </button>
                  <button className="export-menu-item" onClick={downloadAgentsMd}>
                    🤖 Download AGENTS.md for AI
                  </button>
                  <button className="export-menu-item" onClick={() => void backupLibrary()}>
                    ⬇ Backup library (all projects)
                  </button>
                </span>
              )}
            </span>
            <button
              className="btn"
              onClick={() => fileRef.current?.click()}
              title="Import a project JSON, PDF, HTML, Dommand command.txt, or library backup (or drop the file anywhere)"
            >
              Import
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json,.pdf,.html,.htm,.txt,.dommand"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importFile(f);
                e.target.value = '';
              }}
            />
            <span className="export-menu-wrap" ref={moreMenuRef}>
              <button
                className={`btn ${moreMenuOpen ? 'is-active' : ''}`}
                data-dismiss-toggle
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                onClick={() => { setExportMenuOpen(false); setMoreMenuOpen((open) => !open); }}
                title="More project actions"
              >
                ⋯ More
              </button>
              {moreMenuOpen && (
                <span className="export-menu" role="menu">
                  <button
                    className="export-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      snapshots.takeSnapshot('before-sample');
                      store.loadProject(sampleProject());
                      clearSelection();
                    }}
                  >
                    Load sample project
                  </button>
                  <button
                    className="export-menu-item"
                    onClick={() => { setMoreMenuOpen(false); resetLayout(); }}
                  >
                    Reset panel layout
                  </button>
                  <button
                    className="export-menu-item"
                    role="menuitemcheckbox"
                    aria-checked={logoSettings.visible}
                    title="Floating spinning Leklaro badge over slides — drag it anywhere while presenting, double-click snaps to a corner, L toggles"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setLogoSettings((cur) => ({ ...cur, visible: !cur.visible }));
                    }}
                  >
                    ◆ 3D logo in presentation
                    {logoSettings.visible && <span className="theme-check">✓</span>}
                  </button>
                  <div className="theme-menu-head" role="presentation">Theme</div>
                  {THEMES.map((t) => (
                    <button
                      key={t.id}
                      className="export-menu-item"
                      role="menuitemradio"
                      aria-checked={theme === t.id}
                      title={t.description}
                      onClick={() => { setMoreMenuOpen(false); setTheme(t.id); }}
                    >
                      {t.icon} {t.label}
                      {theme === t.id && <span className="theme-check">✓</span>}
                    </button>
                  ))}
                  <button
                    className="export-menu-item is-danger"
                    onClick={() => { setMoreMenuOpen(false); newProject(); }}
                  >
                    New project…
                  </button>
                </span>
              )}
            </span>
          </div>
        </header>

        {sync.conflict && (
          <div className="connect-banner is-conflict-banner" role="alert">
            {sync.conflict.kind === 'pull-available'
              ? '📚 The library version of this project changed since your last sync. Your local copy is untouched — which version do you want?'
              : '⚠ This project changed both here and in the library since your last sync. Nothing has been overwritten — which version do you want to keep?'}
            <button
              className="banner-btn"
              onClick={() => {
                snapshots.takeSnapshot('before-conflict-resolution');
                void sync.resolveConflict('library');
              }}
            >
              Load library version
            </button>
            <button className="banner-btn" onClick={() => void sync.resolveConflict('mine')}>
              Keep mine (overwrite library)
            </button>
          </div>
        )}
        {searchNote && (
          <div className="connect-banner is-search-banner" role="status">
            {searchNote}{' '}
            <button className="banner-btn" onClick={() => setSearchNote(null)}>
              Dismiss
            </button>
          </div>
        )}
        {connectFrom && (
          <div className="connect-banner">
            Connecting… click the target object (Esc to cancel)
          </div>
        )}
        {drawMode && !connectFrom && (
          <div className="connect-banner is-draw-banner">
            ✏️ Draw mode — drag to sketch (Shift+drag still marquees, Space+drag pans, Esc to exit)
          </div>
        )}
        {previewStepIndex !== null && (page.steps ?? [])[previewStepIndex] && (
          <div className="connect-banner is-step-banner">
            Step {previewStepIndex + 1}: {(page.steps ?? [])[previewStepIndex].title} — later
            objects are dimmed.{' '}
            <button className="banner-btn" onClick={exitStepPreview}>
              Exit preview (Esc)
            </button>
          </div>
        )}
        {enteredGroupId && (
          <div className="connect-banner is-group-banner">
            Inside group “{groupById.get(enteredGroupId)?.name ?? ''}” — click a member to select it alone, Esc to exit
          </div>
        )}

        <nav className="breadcrumbs" aria-label="Page path">
          <button
            className="btn breadcrumb-back"
            disabled={pageHistory.length === 0}
            onClick={goBackPage}
            title="Back to the previous page (Alt+←)"
          >
            ← Back
          </button>
          <span className="breadcrumb-crumb is-project">{project.name}</span>
          {pagePath(project.pages, page.id).map((crumb, i, arr) => (
            <span key={crumb.id} className="breadcrumb-item">
              <span className="breadcrumb-sep">/</span>
              {i === arr.length - 1 ? (
                <span className="breadcrumb-crumb is-current" aria-current="page">
                  {crumb.name}
                </span>
              ) : (
                <button
                  className="breadcrumb-crumb is-link"
                  onClick={() => navigateToPage(crumb.id)}
                  title={`Go to “${crumb.name}”`}
                >
                  {crumb.name}
                </button>
              )}
            </span>
          ))}
          {page.parentPageId && (
            <span className="muted small">nested level {pageDepth(project.pages, page.id)}</span>
          )}
        </nav>

        {onDocumentPage ? (
          <DocumentPage
            page={page}
            onRenamePage={(pageId, name) =>
              store.commit(
                {
                  ...project,
                  pages: project.pages.map((pg) =>
                    pg.id === pageId ? { ...pg, name } : pg,
                  ),
                },
                `page-name-${pageId}`,
              )
            }
            onMarkdownChange={(pageId, markdown) =>
              store.commit(
                {
                  ...project,
                  pages: project.pages.map((pg) =>
                    pg.id === pageId ? { ...pg, markdown } : pg,
                  ),
                },
                `page-markdown-${pageId}`,
              )
            }
          />
        ) : (
        <div
          ref={(el) => {
            canvasRef.current = el;
            setCanvasEl(el);
          }}
          className={`canvas ${drawMode ? 'is-drawing' : ''}`}
          onPointerDown={onCanvasPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onContextMenu={(e) => e.preventDefault()}
          style={pageBackgroundCss(page.background, {
            variant: 'editor',
            scale: view.scale,
            offsetX: view.x,
            offsetY: view.y,
          })}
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
                const from = objectsById.get(c.fromId);
                const to = objectsById.get(c.toId);
                if (!from || !to || !isVisible(from) || !isVisible(to)) return null;
                if (!connectionMounted(c, from, to, mountedIds, view, canvasSize)) return null;
                const a = center(from);
                const b = center(to);
                const mx = (a.x + b.x) / 2;
                const my = (a.y + b.y) / 2 - 40;
                return (
                  <g
                    key={c.id}
                    className="connection"
                    opacity={
                      revealedInPreview &&
                      (!revealedInPreview.has(c.fromId) || !revealedInPreview.has(c.toId))
                        ? 0.14
                        : 1
                    }
                  >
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
            {page.objects
              .filter((obj) => isVisible(obj) && (mountedIds === null || mountedIds.has(obj.id)))
              .map((obj) => {
              const override = playback?.overrides?.[obj.id];
              const scrubbing =
                timelineScrub !== null &&
                timelineScrub.ids.includes(obj.id) &&
                obj.properties.keyframes;
              const structureReveal =
                structurePreview?.id === obj.id && obj.type === 'structure'
                  ? (() => {
                      const config = normalizeStructure(obj.properties.structure);
                      if (!config) return undefined;
                      return revealOf(config).mode === 'click-steps'
                        ? sampleClickReveal(
                            config,
                            structurePreview.count,
                            nowMs - structurePreview.countAt,
                          )
                        : sampleStaggerReveal(config, nowMs - structurePreview.startedAt);
                    })()
                  : undefined;
              const sample = scrubbing
                ? sampleKeyframes(obj.properties.keyframes!, timelineScrub.elapsedMs)
                : playback && playback.ids.includes(obj.id)
                  ? override
                    ? sampleMotionOverride(override, nowMs - playback.startedAt, obj.type)
                    : sampleObjectMotion(obj.properties, nowMs - playback.startedAt, obj.type)
                  : undefined;
              return (
                <ObjectView
                  key={obj.id}
                  object={obj}
                  selected={selectedSet.has(obj.id)}
                  showResize={selectedIds.length === 1 && selectedIds[0] === obj.id && !isLocked(obj)}
                  locked={isLocked(obj)}
                  connectSource={obj.id === connectFrom}
                  onPointerDown={stableObjectPointerDown}
                  onResizePointerDown={stableResizePointerDown}
                  onToggleTask={stableToggleTask}
                  animationStyle={sample ? sampleToStyle(sample, obj.properties.rotation ?? 0) : undefined}
                  drawProgress={sample?.drawProgress}
                  dimmed={revealedInPreview !== null && !revealedInPreview.has(obj.id)}
                  highlighted={highlightSet.has(obj.id) || longPressId === obj.id}
                  portalLabel={
                    obj.type === 'container' && obj.properties.linkedPageId
                      ? project.pages.find((pg) => pg.id === obj.properties.linkedPageId)?.name
                      : undefined
                  }
                  pluginActive={
                    obj.type !== 'plugin' ||
                    plugins.enabledIds.has(obj.properties.pluginId ?? '')
                  }
                  imageEpoch={imageEpoch}
                  pageNameById={pageNameById}
                  onOpenPage={navigateToPage}
                  structureReveal={structureReveal}
                  variables={variableScope.values}
                  onSliderValue={stableSliderValue}
                  duplicateSlider={duplicateSliderIds.has(obj.id)}
                />
              );
            })}
            {draftStroke && draftStroke.length > 0 && (
              <svg className="connections draft-stroke" width="1" height="1">
                <path
                  d={strokePath(draftStroke)}
                  fill="none"
                  stroke={penColor}
                  strokeWidth={draftPenWidth ?? penWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </div>
          {marquee && canvasRect && (
            <div
              className="marquee"
              style={{
                left: marquee.x - canvasRect.left,
                top: marquee.y - canvasRect.top,
                width: marquee.w,
                height: marquee.h,
              }}
            />
          )}
        </div>
        )}

        <footer className="statusbar">
          <span>{pagePathLabel(project.pages, page.id)}</span>
          {onDocumentPage ? (
            <span>📝 note page · {markdownStats(page.markdown ?? '').words} words</span>
          ) : (
            <span>{page.objects.length} objects</span>
          )}
          {mountedIds !== null && (
            <span className="muted" title="Viewport culling: only objects near the screen are mounted on large pages">
              {mountedIds.size} mounted
            </span>
          )}
          <span>{page.connections.length} connections</span>
          <span>{selectedIds.length} selected</span>
          <span className="muted">
            Ctrl+K search/&gt;commands · [ ] panels · wheel zoom · Shift+wheel pan · pinch zoom · double-click bg zoom · long-press multi-select · P draw · Ctrl+G group · Alt+← back · {'</>'} Code scripts it · 🎨 Customization builds structures · 🧩 Plugins extend it · ▶ Present tells the story
          </span>
          <span className="muted">{sync.statusLabel} · format v{project.version}</span>
        </footer>

        {codeToast && (
          <div className={`plugin-toast is-${codeToast.level}`} role="status">
            {codeToast.text}
          </div>
        )}

        {timelineOpen && (
          <Timeline
            pageId={page.id}
            objects={page.objects}
            selectedIds={selectedIds}
            isLocked={isLocked}
            onSelect={selectIds}
            onChange={updateObject}
            onChangeMany={updateObjectsMany}
            animLib={animLib}
            onPasteAnimation={(targets, staggerStepMs) => void pasteAnimation(targets, staggerStepMs)}
            onApplyLibraryAnimation={applyLibraryAnimation}
            onScrub={handleTimelineScrub}
            onClose={() => setTimelineOpen(false)}
          />
        )}

        {codeStudioOpen && (
          <CodeStudio
            project={project}
            target={codeTarget}
            targetObject={codeTargetObject}
            selectedObject={selectedObjects.length === 1 ? selectedObjects[0] : null}
            onTargetChange={setCodeTarget}
            onCodeChange={editCode}
            onTriggerChange={setObjectCodeTrigger}
            onRun={runCodeStudioTarget}
            onStop={codeRunner.stop}
            running={codeRunner.running}
            runningLabel={codeRunner.runningLabel}
            consoleEntries={codeRunner.consoleEntries}
            onClearConsole={codeRunner.clearConsole}
            onClose={() => setCodeStudioOpen(false)}
          />
        )}
      </main>
      {/* Panels render at one stable tree position; CSS flex order puts
          docked panels left/right of the workspace, floating/overlay are
          fixed. Stable mounting keeps pointer capture + panel-internal
          state alive across dock<->float drags. */}
      {(['left', 'right'] as PanelId[]).filter((id) => panelVisible(id)).map(renderPanel)}
      {(['left', 'right'] as PanelId[])
        .filter((id) => !panelVisible(id))
        .map((id) => (
          <button
            key={id}
            className={`panel-edge-tab is-${panelLayout[id].dock}`}
            style={{ top: id === 'left' ? '38%' : '58%' }}
            data-edge-tab={id}
            title={`Show ${id === 'left' ? 'pages & objects' : 'layers & inspector'} panel (${id === 'left' ? '[' : ']'})`}
            aria-label={`Show ${id} panel`}
            onClick={() => showPanel(id)}
          >
            {panelLayout[id].dock === 'left' ? '▸' : '◂'} {id === 'left' ? 'Pages' : 'Inspector'}
          </button>
        ))}

      {searchOpen && (
        <SearchOverlay
          key={searchNonce}
          project={project}
          backendOnline={sync.online}
          onClose={() => setSearchOpen(false)}
          onJump={jumpToSearchResult}
          searchLibrary={sync.searchLibrary}
          onLibraryJump={(projectId, match) => void jumpToLibraryMatch(projectId, match)}
          commands={commands}
          initialQuery={searchInitialQuery}
        />
      )}

      {libraryOpen && (
        <LibraryModal
          currentProjectId={project.id}
          backendId={sync.backendId}
          hasPendingChanges={sync.hasPendingChanges}
          onClose={() => setLibraryOpen(false)}
          listLibrary={sync.listLibrary}
          onOpen={async (id) => {
            snapshots.takeSnapshot('before-open');
            await sync.openLibraryProject(id);
            clearSelection();
            setView({ x: 40, y: 30, scale: 1 });
          }}
          onDelete={sync.deleteLibraryProject}
          onSaveCopyAsNew={async () => {
            snapshots.takeSnapshot('before-save-copy');
            await sync.saveCopyAsNew();
            clearSelection();
          }}
          onNewProject={newProject}
          onBackupLibrary={backupLibrary}
          onRestoreBackup={() => fileRef.current?.click()}
          snapshots={snapshots.snapshots}
          onRestoreSnapshot={restoreSnapshot}
          onDeleteSnapshot={snapshots.deleteSnapshot}
        />
      )}

      {assetsMode && (
        <AssetsModal
          mode={assetsMode.kind}
          onAssetsChanged={() => setImageEpoch((n) => n + 1)}
          currentProjectRefs={projectAssetReferenceCounts(project)}
          onClose={() => setAssetsMode(null)}
          onPick={(asset) => {
            if (assetsMode.kind === 'replace') {
              replaceImageWithAsset(assetsMode.objectId, asset);
            } else {
              insertImageObjects([imageObjectForAsset(asset, canvasCenterWorld())]);
            }
            setAssetsMode(null);
          }}
          onPickUrl={(url) => {
            if (assetsMode.kind === 'replace') {
              replaceImageWithUrl(assetsMode.objectId, url);
            } else {
              insertImageUrl(url);
            }
            setAssetsMode(null);
          }}
        />
      )}

      {builder && (
        <StructureBuilder
          key={builder.nonce}
          initial={builder.initial}
          editing={builder.editingId !== null || (builder.implodeIds?.length ?? 0) > 0}
          implodeObjects={builder.implodeObjects ?? null}
          pages={project.pages}
          onDone={handleBuilderDone}
          onClose={() => setBuilder(null)}
          notify={(message) => showCodeToast(message, 'log')}
        />
      )}

      {docsArticleId && (
        <DocsView
          key={docsArticleId}
          initialArticleId={docsArticleId}
          onClose={() => setDocsArticleId(null)}
          onTryIt={docsTryIt}
        />
      )}

      {quizOpen && (
        <QuizMode
          key={`${project.id}-${quizNonce}`}
          project={project}
          pageId={page.id}
          initialMode={quizInitialMode}
          onClose={() => setQuizOpen(false)}
          onLoadSample={loadGermanSampleQuiz}
        />
      )}

      {pluginsOpen && (
        <PluginsModal
          initialTab={pluginsInitialTab}
          installed={plugins.installed}
          runtime={plugins.runtime}
          logs={plugins.logs}
          runningLabel={plugins.runningLabel}
          syncStatus={plugins.syncStatus}
          syncNote={plugins.syncNote}
          onClose={() => setPluginsOpen(false)}
          onInstall={plugins.installPlugin}
          onSetEnabled={plugins.setPluginEnabled}
          onUninstall={plugins.uninstallPlugin}
          onClearLogs={plugins.clearLogs}
          onRetrySync={plugins.syncWithBackend}
        />
      )}

      {dommandOpen && (
        <DommandPanel
          initialScript={dommandInitial}
          onClose={() => setDommandOpen(false)}
          onBuild={buildFromDommand}
          onExportScript={() => projectToDommand(project)}
          onDownloadAgents={downloadAgentsMd}
          notify={(message) => setSearchNote(message)}
        />
      )}

      {fileImport && (
        <FileImportModal
          file={fileImport.file}
          kind={fileImport.kind}
          onClose={() => setFileImport(null)}
          onImportPdf={handlePdfImport}
          onImportHtml={handleHtmlImport}
        />
      )}

      {importReport && (
        <ImportModal
          report={importReport}
          busy={importBusy}
          onClose={() => setImportReport(null)}
        />
      )}

      {dragOver && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-card">
            ⬆ Drop images to add them here, or a project (.ves.json), PDF, HTML,
            Dommand command.txt, or library backup to import it
          </div>
        </div>
      )}
    </div>
  );
}
