import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type ProjectSummary } from './api';
import { cloneProject, parseProject, uid } from './project';
import {
  decideSync,
  projectSignature,
  syncStatusLabel,
  type SyncMeta,
  type SyncStatus,
} from './sync';
import type { Project } from './types';

const META_KEY = 'visual-explanation-studio:sync-meta';
const DEBOUNCE_MS = 1500;
const HEALTH_POLL_MS = 15_000;

type MetaMap = Record<string, SyncMeta>;

function readMetaMap(): MetaMap {
  try {
    const raw = localStorage.getItem(META_KEY);
    return raw ? (JSON.parse(raw) as MetaMap) : {};
  } catch {
    return {};
  }
}

function writeMeta(projectId: string, meta: SyncMeta | null) {
  try {
    const map = readMetaMap();
    if (meta) map[projectId] = meta;
    else delete map[projectId];
    localStorage.setItem(META_KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable: sync still works for this session */
  }
}

export interface SyncConflict {
  /** Parsed library version waiting for the user's choice. */
  backendProject: Project;
  backendUpdatedAt: string;
  kind: 'pull-available' | 'conflict';
}

/**
 * Local-first backend sync.
 *
 * - The app always works from localStorage; the backend is a library it
 *   syncs to when reachable. Backend down = "offline", never data loss.
 * - First sync auto-creates the project in the library, but only after the
 *   user actually edits (or presses Save) — merely opening the app does
 *   not create library entries.
 * - Divergence (both sides changed since last sync, or differing content
 *   with no sync base) pauses autosync and surfaces a conflict for the
 *   user to resolve. Neither side is ever silently overwritten.
 */
export function useBackendSync(project: Project, loadProject: (p: Project) => void) {
  const [online, setOnline] = useState<boolean | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [conflict, setConflict] = useState<SyncConflict | null>(null);
  const [meta, setMeta] = useState<SyncMeta | null>(() => readMetaMap()[project.id] ?? null);

  const projectRef = useRef(project);
  projectRef.current = project;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;
  const syncingRef = useRef(false);
  /** Signature at load / library-open: changes from it count as edits. */
  const baselineRef = useRef(projectSignature(project));
  const editedRef = useRef(false);
  /** Project id whose next appearance is a library load, not an edit. */
  const suppressEditForRef = useRef<string | null>(null);
  const debounceRef = useRef<number | null>(null);

  const signature = useMemo(() => projectSignature(project), [project]);
  const signatureRef = useRef(signature);
  signatureRef.current = signature;

  const applyMeta = useCallback((projectId: string, next: SyncMeta | null) => {
    writeMeta(projectId, next);
    if (projectRef.current.id === projectId) setMeta(next);
  }, []);

  const recordSynced = useCallback(
    (sent: Project, backendUpdatedAt: string) => {
      applyMeta(sent.id, {
        backendId: sent.id,
        signature: projectSignature(sent),
        backendUpdatedAt,
        syncedAt: new Date().toISOString(),
      });
    },
    [applyMeta],
  );

  /** Push current project to the library. Returns true on success. */
  const pushNow = useCallback(
    async (force = false): Promise<boolean> => {
      if (syncingRef.current || (conflictRef.current && !force)) return false;
      const current = projectRef.current;
      const currentMeta = metaRef.current;
      if (!force && !currentMeta && !editedRef.current) return false; // no auto-create before first edit
      syncingRef.current = true;
      setSyncing(true);
      try {
        if (!currentMeta && !force) {
          // First sync for this id: if the library already holds a
          // different project under this id, that is a conflict, not an
          // overwrite (e.g. importing an older export of a synced project).
          try {
            const existing = await api.getProject(current.id);
            const backend = parseProject(existing);
            if (projectSignature(backend) !== projectSignature(current)) {
              setConflict({
                backendProject: backend,
                backendUpdatedAt: backend.updatedAt,
                kind: 'conflict',
              });
              return false;
            }
            recordSynced(current, backend.updatedAt);
            setOnline(true);
            return true;
          } catch (err) {
            if (!(err instanceof ApiError && err.status === 404)) throw err;
            // 404: no library copy yet -> create below.
          }
        }
        let saved: Project;
        try {
          saved = currentMeta
            ? await api.updateProject(currentMeta.backendId, current)
            : await api.createProject(current);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404 && currentMeta) {
            saved = await api.createProject(current); // library copy was deleted
          } else {
            throw err;
          }
        }
        recordSynced(current, saved.updatedAt);
        setOnline(true);
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.isOffline) setOnline(false);
        return false;
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [recordSynced],
  );

  const scheduleSync = useCallback(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void pushNow();
    }, DEBOUNCE_MS);
  }, [pushNow]);

  /** Health + divergence check for the current project. */
  const checkBackend = useCallback(async () => {
    const up = await api.health();
    setOnline(up);
    if (!up) return;
    const current = projectRef.current;
    const currentMeta = readMetaMap()[current.id] ?? null;
    let backend: Project | null = null;
    try {
      backend = parseProject(await api.getProject(currentMeta?.backendId ?? current.id));
    } catch (err) {
      if (err instanceof ApiError && err.isOffline) {
        setOnline(false);
        return;
      }
      if (!(err instanceof ApiError && err.status === 404)) return;
    }
    const decision = decideSync({
      localSignature: projectSignature(current),
      backendSignature: backend ? projectSignature(backend) : null,
      backendUpdatedAt: backend?.updatedAt ?? null,
      meta: currentMeta,
    });
    if (decision === 'in-sync' && backend) {
      if (!currentMeta) recordSynced(current, backend.updatedAt);
    } else if ((decision === 'conflict' || decision === 'pull-available') && backend) {
      setConflict({ backendProject: backend, backendUpdatedAt: backend.updatedAt, kind: decision });
    } else if (decision === 'push' && (currentMeta || editedRef.current)) {
      scheduleSync();
    }
  }, [recordSynced, scheduleSync]);

  // Initial check + re-check when switching projects.
  const projectId = project.id;
  const firstIdRef = useRef(projectId);
  useEffect(() => {
    const stored = readMetaMap()[projectId] ?? null;
    setMeta(stored);
    setConflict(null);
    if (projectId === firstIdRef.current) {
      // initial mount: baseline is the loaded project, not yet edited
    } else if (suppressEditForRef.current === projectId) {
      baselineRef.current = signatureRef.current;
      editedRef.current = false;
      suppressEditForRef.current = null;
    } else {
      // New / imported / sample project: a user action, counts as edited.
      editedRef.current = true;
    }
    void checkBackend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // Autosync on edits (debounced).
  useEffect(() => {
    if (signature !== baselineRef.current) editedRef.current = true;
    if (conflict) return;
    if (meta && signature === meta.signature) return;
    if (!meta && !editedRef.current) return;
    if (onlineRef.current) scheduleSync();
  }, [signature, meta, conflict, scheduleSync]);

  // While offline, poll health; on reconnect, re-check and flush pending.
  useEffect(() => {
    if (online !== false) return;
    const timer = window.setInterval(async () => {
      if (await api.health()) {
        setOnline(true);
        await checkBackend();
        if (!conflictRef.current) void pushNow();
      }
    }, HEALTH_POLL_MS);
    return () => window.clearInterval(timer);
  }, [online, checkBackend, pushNow]);

  const resolveConflict = useCallback(
    async (choice: 'library' | 'mine') => {
      const current = conflictRef.current;
      if (!current) return;
      if (choice === 'library') {
        const backend = current.backendProject;
        suppressEditForRef.current = backend.id;
        baselineRef.current = projectSignature(backend);
        editedRef.current = false;
        applyMeta(backend.id, {
          backendId: backend.id,
          signature: projectSignature(backend),
          backendUpdatedAt: current.backendUpdatedAt,
          syncedAt: new Date().toISOString(),
        });
        setConflict(null);
        loadProject(backend);
      } else {
        setConflict(null);
        conflictRef.current = null;
        await pushNow(true);
      }
    },
    [applyMeta, loadProject, pushNow],
  );

  /* ---------- library operations ---------- */

  const listLibrary = useCallback((): Promise<ProjectSummary[]> => api.listProjects(), []);
  const backupLibrary = useCallback(() => api.backupLibrary(), []);
  const restoreLibrary = useCallback(
    (bundle: Parameters<typeof api.restoreLibrary>[0]) => api.restoreLibrary(bundle),
    [],
  );
  const searchLibrary = useCallback((query: string) => api.searchLibrary(query), []);

  const openLibraryProject = useCallback(
    async (id: string) => {
      const backend = parseProject(await api.getProject(id));
      suppressEditForRef.current = backend.id;
      baselineRef.current = projectSignature(backend);
      editedRef.current = false;
      applyMeta(backend.id, {
        backendId: backend.id,
        signature: projectSignature(backend),
        backendUpdatedAt: backend.updatedAt,
        syncedAt: new Date().toISOString(),
      });
      setConflict(null);
      setOnline(true);
      loadProject(backend);
    },
    [applyMeta, loadProject],
  );

  const deleteLibraryProject = useCallback(
    async (id: string) => {
      await api.deleteProject(id);
      // Deleting the open project keeps the local copy; it just becomes
      // local-only again (next edit re-creates it in the library).
      writeMeta(id, null);
      if (metaRef.current?.backendId === id) setMeta(null);
    },
    [],
  );

  const saveCopyAsNew = useCallback(async () => {
    const copy = cloneProject(projectRef.current);
    copy.id = uid('project');
    copy.name = `${copy.name} copy`;
    const saved = await api.createProject(copy);
    const parsed = parseProject(saved);
    suppressEditForRef.current = parsed.id;
    baselineRef.current = projectSignature(parsed);
    editedRef.current = false;
    applyMeta(parsed.id, {
      backendId: parsed.id,
      signature: projectSignature(parsed),
      backendUpdatedAt: saved.updatedAt,
      syncedAt: new Date().toISOString(),
    });
    setConflict(null);
    setOnline(true);
    loadProject(parsed);
  }, [applyMeta, loadProject]);

  const pending = signature !== meta?.signature && (!!meta || editedRef.current);
  const status: SyncStatus = conflict
    ? 'conflict'
    : syncing
      ? 'syncing'
      : online === false
        ? 'offline'
        : pending
          ? 'pending'
          : meta
            ? 'saved'
            : 'local-only';

  return {
    online,
    status,
    statusLabel: syncStatusLabel(status, meta?.syncedAt),
    conflict,
    resolveConflict,
    /** Explicit save: local autosave already happened; also sync now,
     *  creating the library entry even before any edit. */
    syncNow: () => pushNow(true),
    listLibrary,
    backupLibrary,
    restoreLibrary,
    searchLibrary,
    openLibraryProject,
    deleteLibraryProject,
    saveCopyAsNew,
    backendId: meta?.backendId ?? null,
    hasPendingChanges: pending,
  };
}
