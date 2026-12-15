import { MAX_BUNDLE_ASSETS, isAssetId, type BackupAsset } from './assets';
import { cloneProject, uid, validateProjectDetailed } from './project';
import type { Project } from './types';

/**
 * Backup bundles + local snapshots (Phase 9).
 *
 * A library backup is a single JSON file:
 *   { kind: 'ves-library-backup', version: 1, exportedAt, projects: [...],
 *     assets: [...] }
 * No zip: projects are JSON already, and uploaded images travel as
 * base64-embedded asset entries so `asset:<id>` references resolve after a
 * restore anywhere. The assets array is optional — older v1 bundles
 * without it still restore. The backend speaks the same format
 * (GET /backup, POST /restore).
 */

export const BACKUP_KIND = 'ves-library-backup';
export const BACKUP_VERSION = 1;

export interface LibraryBackup {
  kind: typeof BACKUP_KIND;
  version: number;
  exportedAt: string;
  projects: Project[];
  assets?: BackupAsset[];
}

export interface BackupValidation {
  backup?: LibraryBackup;
  errors: string[];
  warnings: string[];
}

/** True when parsed JSON looks like a library backup bundle, not a project. */
export function isLibraryBackup(raw: unknown): boolean {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    !Array.isArray(raw) &&
    (raw as { kind?: unknown }).kind === BACKUP_KIND
  );
}

export function makeLibraryBackup(
  projects: Project[],
  exportedAt = new Date().toISOString(),
  assets?: BackupAsset[],
): LibraryBackup {
  return {
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt,
    projects: projects.map(cloneProject),
    ...(assets && assets.length > 0 ? { assets: assets.map((a) => ({ ...a })) } : {}),
  };
}

/** Validate bundle asset entries; invalid ones are skipped + reported.
 *  Byte-level validation (magic bytes, hash) happens server-side on
 *  restore — here we check shape and caps so the report is honest. */
function validateBackupAssets(
  raw: unknown,
  warnings: string[],
): BackupAsset[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    warnings.push('Bundle "assets" was not an array; asset entries were ignored.');
    return undefined;
  }
  if (raw.length > MAX_BUNDLE_ASSETS) {
    warnings.push(
      `Bundle holds ${raw.length} assets; only the first ${MAX_BUNDLE_ASSETS} will be restored.`,
    );
  }
  const assets: BackupAsset[] = [];
  raw.slice(0, MAX_BUNDLE_ASSETS).forEach((entry, i) => {
    const e = entry as Partial<BackupAsset> | null;
    const label =
      e && typeof e.filename === 'string' ? e.filename : `asset ${i + 1}`;
    if (
      !e ||
      typeof e !== 'object' ||
      !isAssetId(e.id) ||
      typeof e.dataBase64 !== 'string' ||
      e.dataBase64.length === 0
    ) {
      warnings.push(`Skipped asset “${label}”: missing id or dataBase64.`);
      return;
    }
    assets.push({
      id: e.id,
      filename: typeof e.filename === 'string' ? e.filename : 'image',
      mime: typeof e.mime === 'string' ? e.mime : 'application/octet-stream',
      size: typeof e.size === 'number' ? e.size : 0,
      width: typeof e.width === 'number' ? e.width : null,
      height: typeof e.height === 'number' ? e.height : null,
      sha256: typeof e.sha256 === 'string' ? e.sha256 : '',
      dataBase64: e.dataBase64,
    });
  });
  return assets.length > 0 ? assets : undefined;
}

/**
 * Validate a bundle, running every project through detailed validation.
 * Projects with hard errors are skipped and reported; warnings are prefixed
 * with the project name. A bundle from a newer backup version is rejected.
 */
export function validateLibraryBackup(raw: unknown): BackupValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isLibraryBackup(raw)) {
    return { errors: ['Not a Visual Explanation Studio library backup bundle.'], warnings };
  }
  const b = raw as Partial<LibraryBackup>;
  if (typeof b.version === 'number' && b.version > BACKUP_VERSION) {
    return {
      errors: [
        `Backup version ${b.version} is newer than this app supports (v${BACKUP_VERSION}). Update the app to restore it.`,
      ],
      warnings,
    };
  }
  if (!Array.isArray(b.projects)) {
    return { errors: ['Backup bundle has no "projects" array.'], warnings };
  }
  const projects: Project[] = [];
  b.projects.forEach((entry, i) => {
    const result = validateProjectDetailed(entry);
    const label =
      result.project?.name ??
      (typeof (entry as { name?: unknown })?.name === 'string'
        ? ((entry as { name: string }).name as string)
        : `project ${i + 1}`);
    for (const w of result.warnings) warnings.push(`“${label}”: ${w}`);
    if (result.project) {
      projects.push(result.project);
    } else {
      for (const e of result.errors) errors.push(`Skipped “${label}”: ${e}`);
    }
  });
  const assets = validateBackupAssets(b.assets, warnings);
  return {
    backup: {
      kind: BACKUP_KIND,
      version: typeof b.version === 'number' ? b.version : BACKUP_VERSION,
      exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : new Date().toISOString(),
      projects,
      ...(assets ? { assets } : {}),
    },
    errors,
    warnings,
  };
}

/**
 * Prepare an imported project for opening: as a copy (new id, " (copy)"
 * name — the safe default when the id is taken) or as-is (replace).
 */
export function prepareImportedProject(project: Project, asCopy: boolean): Project {
  const next = cloneProject(project);
  if (asCopy) {
    next.id = uid('project');
    if (!/\(copy\)\s*$/i.test(next.name)) next.name = `${next.name} (copy)`;
  }
  return next;
}

/* ---------------- filenames ---------------- */

/** Filesystem-safe slug: lowercase, dashes, no leading/trailing dash. */
export function slugify(name: string, fallback = 'project'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || fallback;
}

function dateStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** e.g. how-the-internet-works-2026-12-15.ves.json */
export function projectExportFilename(project: Project, date = new Date()): string {
  return `${slugify(project.name)}-${dateStamp(date)}.ves.json`;
}

/** e.g. the-journey-of-a-click-2026-12-15.svg */
export function pageExportFilename(
  project: Project,
  pageName: string,
  ext: 'svg' | 'png' | 'md',
  date = new Date(),
): string {
  return `${slugify(pageName, slugify(project.name))}-${dateStamp(date)}.${ext}`;
}

/** e.g. ves-library-backup-2026-12-15.json */
export function backupFilename(date = new Date()): string {
  return `ves-library-backup-${dateStamp(date)}.json`;
}

/* ---------------- local snapshots ---------------- */

export interface ProjectSnapshot {
  /** Snapshot id (unique per capture). */
  id: string;
  /** ISO timestamp of capture. */
  takenAt: string;
  /** Why it was taken: 'auto' | 'before-import' | 'before-new' | ... */
  reason: string;
  project: Project;
}

export const SNAPSHOT_LIMIT = 5;
/** Minimum gap between automatic snapshots. */
export const SNAPSHOT_AUTO_INTERVAL_MS = 2 * 60 * 1000;

export function makeSnapshot(
  project: Project,
  reason: string,
  takenAt = new Date().toISOString(),
): ProjectSnapshot {
  return { id: uid('snapshot'), takenAt, reason, project: cloneProject(project) };
}

/**
 * Add a snapshot to the rotation: newest first, capped at `limit`.
 * A snapshot identical in content to the newest existing one (same project
 * id + updatedAt + page/object counts signature) is not duplicated — the
 * existing list is returned unchanged. Pure: callers persist the result.
 */
export function rotateSnapshots(
  existing: ProjectSnapshot[],
  next: ProjectSnapshot,
  limit = SNAPSHOT_LIMIT,
): ProjectSnapshot[] {
  const signature = (s: ProjectSnapshot) =>
    `${s.project.id}|${s.project.updatedAt}|${s.project.pages.length}|${s.project.pages.reduce(
      (n, p) => n + p.objects.length,
      0,
    )}`;
  if (existing.length > 0 && signature(existing[0]) === signature(next)) {
    return existing;
  }
  return [next, ...existing].slice(0, Math.max(1, limit));
}

/** Should an automatic snapshot be taken now? Pure decision helper. */
export function shouldAutoSnapshot(
  lastTakenAtMs: number | null,
  nowMs: number,
  changedSinceSnapshot: boolean,
  intervalMs = SNAPSHOT_AUTO_INTERVAL_MS,
): boolean {
  if (!changedSinceSnapshot) return false;
  if (lastTakenAtMs === null) return true;
  return nowMs - lastTakenAtMs >= intervalMs;
}

export function snapshotObjectCount(snapshot: ProjectSnapshot): number {
  return snapshot.project.pages.reduce((n, p) => n + p.objects.length, 0);
}
