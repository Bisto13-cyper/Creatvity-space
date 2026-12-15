import { useCallback, useEffect, useState } from 'react';
import { ApiError, type ProjectSummary } from '../core/api';
import { snapshotObjectCount, type ProjectSnapshot } from '../core/backup';

interface Props {
  currentProjectId: string;
  backendId: string | null;
  hasPendingChanges: boolean;
  onClose: () => void;
  listLibrary: () => Promise<ProjectSummary[]>;
  onOpen: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSaveCopyAsNew: () => Promise<void>;
  onNewProject: () => void;
  /** Download a whole-library backup bundle (local-only fallback offline). */
  onBackupLibrary: () => Promise<void>;
  /** Open the file picker to restore a backup bundle / import a project. */
  onRestoreBackup: () => void;
  snapshots: ProjectSnapshot[];
  onRestoreSnapshot: (snapshot: ProjectSnapshot) => void;
  onDeleteSnapshot: (id: string) => void;
}

/** Project library: backend (SQLite) projects, when the backend is up. */
export function LibraryModal({
  currentProjectId,
  backendId,
  hasPendingChanges,
  onClose,
  listLibrary,
  onOpen,
  onDelete,
  onSaveCopyAsNew,
  onNewProject,
  onBackupLibrary,
  onRestoreBackup,
  snapshots,
  onRestoreSnapshot,
  onDeleteSnapshot,
}: Props) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setProjects(await listLibrary());
      setError(null);
    } catch (err) {
      setProjects([]);
      setError(
        err instanceof ApiError && err.isOffline
          ? 'Backend offline — the library is unavailable, but your current project is saved locally and Export/Import still work. Start the backend (see README) and reopen the library.'
          : `Could not load the library: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [listLibrary]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [onClose]);

  const run = async (id: string, action: () => Promise<void>, closeAfter = false) => {
    setBusyId(id);
    try {
      await action();
      if (closeAfter) onClose();
      else await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const open = (p: ProjectSummary) => {
    if (
      hasPendingChanges &&
      !window.confirm(
        'Your current project has changes not yet synced to the library. Opening another project replaces the local copy — export first if you want to keep them. Continue?',
      )
    ) {
      return;
    }
    void run(p.id, () => onOpen(p.id), true);
  };

  const remove = (p: ProjectSummary) => {
    const isCurrent = p.id === backendId || p.id === currentProjectId;
    if (
      !window.confirm(
        isCurrent
          ? `Delete “${p.name}” from the library? Your local copy stays open and untouched.`
          : `Delete “${p.name}” from the library? This cannot be undone.`,
      )
    ) {
      return;
    }
    void run(p.id, () => onDelete(p.id));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal library-modal"
        role="dialog"
        aria-label="Project library"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>📚 Project Library</h2>
          <button className="btn" onClick={onClose} aria-label="Close library">
            ✕
          </button>
        </div>

        {error && <p className="library-error">{error}</p>}
        {projects === null && !error && <p className="muted">Loading library…</p>}
        {projects !== null && projects.length === 0 && !error && (
          <p className="muted">
            No projects in the library yet. Edit your current project (or press Save) and it will
            appear here automatically.
          </p>
        )}

        <ul className="library-list">
          {(projects ?? []).map((p) => {
            const isCurrent = p.id === backendId || p.id === currentProjectId;
            return (
              <li key={p.id} className={`library-item ${isCurrent ? 'is-current' : ''}`}>
                <div className="library-item-main">
                  <span className="library-item-name">
                    {p.name}
                    {isCurrent && <span className="library-current-badge">current</span>}
                  </span>
                  <span className="library-item-meta">
                    {p.pageCount} page{p.pageCount === 1 ? '' : 's'} · {p.objectCount} object
                    {p.objectCount === 1 ? '' : 's'} · updated{' '}
                    {new Date(p.updated_at).toLocaleString([], {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
                <div className="library-item-actions">
                  <button
                    className="btn"
                    disabled={busyId !== null || isCurrent}
                    onClick={() => open(p)}
                  >
                    Open
                  </button>
                  <button
                    className="btn danger"
                    disabled={busyId !== null}
                    onClick={() => remove(p)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        <div className="library-section-head">
          <h3>🕐 Local snapshots</h3>
          <span className="muted">last {snapshots.length} saved state{snapshots.length === 1 ? '' : 's'} in this browser</span>
        </div>
        {snapshots.length === 0 && (
          <p className="muted">
            No snapshots yet. They are captured automatically every couple of minutes while you
            edit, and before imports, restores, and new projects.
          </p>
        )}
        <ul className="library-list">
          {snapshots.map((snap) => (
            <li key={snap.id} className="library-item">
              <div className="library-item-main">
                <span className="library-item-name">{snap.project.name}</span>
                <span className="library-item-meta">
                  {new Date(snap.takenAt).toLocaleString([], {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}{' '}
                  · {snap.project.pages.length} page{snap.project.pages.length === 1 ? '' : 's'} ·{' '}
                  {snapshotObjectCount(snap)} objects · {snap.reason}
                </span>
              </div>
              <div className="library-item-actions">
                <button
                  className="btn"
                  disabled={busyId !== null}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Restore the snapshot of “${snap.project.name}” from ${new Date(snap.takenAt).toLocaleString()}? Your current state is snapshotted first, so you can come back.`,
                      )
                    ) {
                      onClose();
                      onRestoreSnapshot(snap);
                    }
                  }}
                >
                  Restore
                </button>
                <button
                  className="btn danger"
                  disabled={busyId !== null}
                  onClick={() => onDeleteSnapshot(snap.id)}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="modal-footer library-backup-footer">
          <button
            className="btn"
            disabled={busyId !== null}
            onClick={() => void run('backup', onBackupLibrary)}
            title="Download every library project as one JSON backup bundle"
          >
            ⬇ Backup library
          </button>
          <button
            className="btn"
            disabled={busyId !== null}
            onClick={() => {
              onClose();
              onRestoreBackup();
            }}
            title="Restore a backup bundle file (or import a single project)"
          >
            ⬆ Restore backup…
          </button>
        </div>

        <div className="modal-footer">
          <button
            className="btn"
            disabled={busyId !== null || !!error}
            onClick={() => void run('copy', onSaveCopyAsNew, true)}
            title="Save the current project to the library as a new project and switch to it"
          >
            Save copy as new
          </button>
          <button
            className="btn"
            onClick={() => {
              onClose();
              onNewProject();
            }}
          >
            New project
          </button>
        </div>
      </div>
    </div>
  );
}
