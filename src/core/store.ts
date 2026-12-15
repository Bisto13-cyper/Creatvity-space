import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from './types';
import { cloneProject, parseProjectJson, sampleProject, serializeProject, touch } from './project';

const STORAGE_KEY = 'visual-explanation-studio:project';
const HISTORY_LIMIT = 100;

function loadInitial(): Project {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return parseProjectJson(saved);
  } catch {
    /* corrupted autosave -> fall through to the sample */
  }
  return sampleProject();
}

/**
 * Project state with undo/redo history and localStorage autosave (local-first).
 *
 * - `commit(next, coalesceKey?)` records a history step. Rapid edits with the
 *   same coalesceKey (typing, color picking) collapse into one step.
 * - `replace(next)` updates without history (live drag/resize frames).
 * - `commitSnapshot(snapshot)` pushes a pre-drag snapshot as one undo step.
 */
export function useProjectStore() {
  const [project, setProject] = useState<Project>(loadInitial);
  const past = useRef<Project[]>([]);
  const future = useRef<Project[]>([]);
  const [, force] = useState(0);
  const lastCoalesce = useRef<{ key: string; at: number }>({ key: '', at: 0 });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, serializeProject(project));
    } catch {
      /* storage full/unavailable: export still works */
    }
  }, [project]);

  const commit = useCallback(
    (next: Project, coalesceKey?: string) => {
      const nowMs = Date.now();
      const coalesce =
        coalesceKey !== undefined &&
        lastCoalesce.current.key === coalesceKey &&
        nowMs - lastCoalesce.current.at < 900;
      if (!coalesce) {
        past.current = [...past.current.slice(-HISTORY_LIMIT), cloneProject(project)];
      }
      lastCoalesce.current = { key: coalesceKey ?? '', at: nowMs };
      future.current = [];
      setProject(touch(next));
      force((n) => n + 1);
    },
    [project],
  );

  const replace = useCallback((next: Project) => setProject(next), []);

  const commitSnapshot = useCallback(
    (snapshot: Project) => {
      past.current = [...past.current.slice(-HISTORY_LIMIT), cloneProject(snapshot)];
      future.current = [];
      setProject((p) => touch(p));
      force((n) => n + 1);
    },
    [],
  );

  const undo = useCallback(() => {
    const prev = past.current[past.current.length - 1];
    if (!prev) return;
    past.current = past.current.slice(0, -1);
    future.current = [...future.current, cloneProject(project)];
    setProject(prev);
    force((n) => n + 1);
  }, [project]);

  const redo = useCallback(() => {
    const next = future.current[future.current.length - 1];
    if (!next) return;
    future.current = future.current.slice(0, -1);
    past.current = [...past.current, cloneProject(project)];
    setProject(next);
    force((n) => n + 1);
  }, [project]);

  /** Switch to a different project (library open / conflict resolution):
   *  replaces content and resets undo history so histories never mix. */
  const loadProject = useCallback((next: Project) => {
    past.current = [];
    future.current = [];
    lastCoalesce.current = { key: '', at: 0 };
    setProject(next);
    force((n) => n + 1);
  }, []);

  return {
    project,
    commit,
    loadProject,
    replace,
    commitSnapshot,
    undo,
    redo,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  };
}
