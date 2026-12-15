import { useCallback, useEffect, useRef, useState } from 'react';
import {
  makeSnapshot,
  rotateSnapshots,
  shouldAutoSnapshot,
  type ProjectSnapshot,
} from './backup';
import { validateProjectDetailed } from './project';
import { projectSignature } from './sync';
import type { Project } from './types';

const SNAPSHOTS_KEY = 'visual-explanation-studio:snapshots';
const AUTO_CHECK_MS = 30_000;

function loadSnapshots(): ProjectSnapshot[] {
  try {
    const raw = localStorage.getItem(SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const snapshots: ProjectSnapshot[] = [];
    for (const entry of parsed) {
      const s = entry as Partial<ProjectSnapshot> | null;
      if (!s || typeof s !== 'object') continue;
      const { project } = validateProjectDetailed(s.project);
      if (!project) continue;
      snapshots.push({
        id: typeof s.id === 'string' ? s.id : `snapshot-${snapshots.length}`,
        takenAt: typeof s.takenAt === 'string' ? s.takenAt : new Date().toISOString(),
        reason: typeof s.reason === 'string' ? s.reason : 'auto',
        project,
      });
    }
    return snapshots;
  } catch {
    return [];
  }
}

function persist(snapshots: ProjectSnapshot[]): ProjectSnapshot[] {
  // localStorage quota: shed oldest snapshots until it fits, never throw.
  let attempt = snapshots;
  while (attempt.length > 0) {
    try {
      localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(attempt));
      return attempt;
    } catch {
      attempt = attempt.slice(0, -1);
    }
  }
  try {
    localStorage.removeItem(SNAPSHOTS_KEY);
  } catch {
    /* storage unavailable */
  }
  return [];
}

/**
 * Rotating local snapshots (Phase 9 autosave safety): the last few states
 * of the open project, captured automatically every couple of minutes when
 * changed and explicitly before destructive actions. Restoring is an App
 * decision (confirm + snapshot-current-first); this hook owns storage.
 */
export function useSnapshots(project: Project) {
  const [snapshots, setSnapshots] = useState<ProjectSnapshot[]>(loadSnapshots);
  const snapshotsRef = useRef(snapshots);
  snapshotsRef.current = snapshots;
  const projectRef = useRef(project);
  projectRef.current = project;
  const lastAutoAtRef = useRef<number | null>(null);

  const takeSnapshot = useCallback((reason: string, of?: Project): boolean => {
    const target = of ?? projectRef.current;
    const next = rotateSnapshots(snapshotsRef.current, makeSnapshot(target, reason));
    if (next === snapshotsRef.current) return true; // identical to newest
    const saved = persist(next);
    snapshotsRef.current = saved;
    setSnapshots(saved);
    return saved.length > 0;
  }, []);

  const deleteSnapshot = useCallback((id: string) => {
    const next = persist(snapshotsRef.current.filter((s) => s.id !== id));
    snapshotsRef.current = next;
    setSnapshots(next);
  }, []);

  // Automatic capture: check periodically, snapshot when the project has
  // changed since the newest snapshot and the interval has elapsed.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = projectRef.current;
      const newest = snapshotsRef.current[0];
      const changed =
        !newest || projectSignature(newest.project) !== projectSignature(current);
      if (shouldAutoSnapshot(lastAutoAtRef.current, Date.now(), changed)) {
        if (takeSnapshot('auto', current)) lastAutoAtRef.current = Date.now();
      }
    }, AUTO_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [takeSnapshot]);

  return { snapshots, takeSnapshot, deleteSnapshot };
}
