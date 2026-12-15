import type { Project } from './types';

/**
 * Pure sync-decision logic for local-first <-> backend-library sync.
 *
 * Safety rule: never silently overwrite either side. We remember, per
 * project, the content signature and backend timestamp at the last
 * successful sync (SyncMeta). Comparing "what changed since then" on each
 * side tells us whether pushing is safe, pulling is available, or a human
 * must choose.
 */

export interface SyncMeta {
  /** Backend project id this local project maps to. */
  backendId: string;
  /** Content signature at last successful sync (see projectSignature). */
  signature: string;
  /** Backend updated_at at last successful sync. */
  backendUpdatedAt: string;
  /** Wall-clock time of last successful sync (for the status label). */
  syncedAt: string;
}

export type SyncDecision =
  /** Local and backend content are identical; nothing to do. */
  | 'in-sync'
  /** Only local changed since last sync (or backend has no copy): safe to push. */
  | 'push'
  /** Only the backend changed since last sync: offer to load it. */
  | 'pull-available'
  /** Both sides changed, or no sync base and contents differ: user must choose. */
  | 'conflict';

/**
 * Content signature ignoring volatile timestamps. Key order is stable for
 * objects built by this app / parsed from JSON, which is all we compare.
 */
export function projectSignature(project: Project): string {
  const { updatedAt: _ignored, ...rest } = project;
  return JSON.stringify(rest);
}

export interface SyncInputs {
  /** Signature of the current local project. */
  localSignature: string;
  /** Signature of the backend copy, or null when the backend has none. */
  backendSignature: string | null;
  /** Backend updated_at, or null when the backend has none. */
  backendUpdatedAt: string | null;
  /** Last successful sync record, or null if never synced. */
  meta: SyncMeta | null;
}

export function decideSync({ localSignature, backendSignature, backendUpdatedAt, meta }: SyncInputs): SyncDecision {
  if (backendSignature === null) return 'push'; // no library copy yet -> create
  if (localSignature === backendSignature) return 'in-sync';
  if (!meta) return 'conflict'; // differing contents, unknown base: never guess
  const localChanged = localSignature !== meta.signature;
  const backendChanged = backendUpdatedAt !== meta.backendUpdatedAt;
  if (localChanged && backendChanged) return 'conflict';
  if (backendChanged) return 'pull-available';
  return 'push';
}

export type SyncStatus =
  | 'local-only'
  | 'syncing'
  | 'saved'
  | 'offline'
  | 'conflict'
  | 'pending';

export function syncStatusLabel(status: SyncStatus, syncedAt?: string | null): string {
  switch (status) {
    case 'syncing':
      return '⟳ Syncing…';
    case 'saved': {
      const time = syncedAt
        ? new Date(syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';
      return time ? `✓ Saved to library ${time}` : '✓ Saved to library';
    }
    case 'offline':
      return '⚠ Backend offline — saved locally';
    case 'conflict':
      return '⚠ Sync conflict — choose a version';
    case 'pending':
      return '● Unsaved changes…';
    default:
      return '● Local only';
  }
}
