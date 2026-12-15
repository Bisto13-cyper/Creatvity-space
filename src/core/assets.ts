import type { Page, Project } from './types';

/**
 * Image assets: uploaded images stored by the backend and referenced from
 * project JSON as `asset:<id>` (see backend/app/assets.py).
 *
 * The reference is portable within the library and inside backup bundles
 * (which embed the bytes); rendering resolves it to the backend URL, and
 * export embeds the bytes as a data URI. Everything here is pure logic so
 * it can be unit-tested without a DOM or a server.
 */

export interface AssetMetadata {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
  createdAt: string;
  /** Ready-to-use image src: "asset:<id>". */
  ref: string;
  /** Objects in stored library projects referencing this asset. */
  referenceCount?: number;
  projectReferenceCount?: number;
  /** Present on upload responses: identical bytes already existed. */
  deduped?: boolean;
}

/** One asset inside a library backup bundle (bytes base64-embedded). */
export interface BackupAsset {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
  dataBase64: string;
}

export const ASSET_ID_RE = /^asset-[0-9a-f]{16}$/;
export const ASSET_REF_RE = /^asset:(asset-[0-9a-f]{16})$/;

export const MAX_ASSET_BYTES = 10 * 1024 * 1024;
export const MAX_BUNDLE_ASSETS = 200;

/** Image types the backend accepts (SVG deliberately excluded). */
export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const ACCEPTED_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
export const IMAGE_FILE_ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,image/png,image/jpeg,image/gif,image/webp';

export function isAssetId(value: unknown): value is string {
  return typeof value === 'string' && ASSET_ID_RE.test(value);
}

/** Asset id from an `asset:<id>` src, else null. */
export function parseAssetRef(src: unknown): string | null {
  if (typeof src !== 'string') return null;
  const match = ASSET_REF_RE.exec(src.trim());
  return match ? match[1] : null;
}

export function isAssetRef(src: unknown): boolean {
  return parseAssetRef(src) !== null;
}

export function assetRef(assetId: string): string {
  return `asset:${assetId}`;
}

/** Backend URL serving an asset's bytes. */
export function assetUrl(assetId: string, apiBaseUrl: string): string {
  return `${apiBaseUrl.replace(/\/$/, '')}/assets/${encodeURIComponent(assetId)}`;
}

/**
 * Resolve an image src for rendering: asset references become backend
 * URLs; URLs, relative paths, and data URIs pass through unchanged.
 */
export function resolveImageSrc(src: string, apiBaseUrl: string): string {
  const assetId = parseAssetRef(src);
  return assetId ? assetUrl(assetId, apiBaseUrl) : src;
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Why a file cannot be uploaded, or null when it looks acceptable.
 *  The backend re-validates by content; this is fast UX feedback. */
export function imageFileProblem(file: { name: string; type: string; size: number }): string | null {
  const ext = fileExtension(file.name);
  if (file.type === 'image/svg+xml' || ext === 'svg') {
    return `“${file.name}” is an SVG. SVG uploads are not accepted (scriptable XML) — convert it to PNG or WebP first.`;
  }
  const typeOk = file.type === '' || ACCEPTED_IMAGE_TYPES.includes(file.type);
  const extOk = ACCEPTED_IMAGE_EXTENSIONS.includes(ext);
  if (!typeOk && !extOk) {
    return `“${file.name}” is not a PNG, JPEG, GIF, or WebP image.`;
  }
  if (file.size === 0) return `“${file.name}” is empty.`;
  if (file.size > MAX_ASSET_BYTES) {
    return `“${file.name}” is ${formatBytes(file.size)} — the limit is ${formatBytes(MAX_ASSET_BYTES)}.`;
  }
  return null;
}

export function isImageFile(file: { name: string; type: string }): boolean {
  if (file.type.startsWith('image/')) return true;
  const ext = fileExtension(file.name);
  return [...ACCEPTED_IMAGE_EXTENSIONS, 'svg'].includes(ext);
}

/** Display size for a newly inserted image: natural aspect, capped. */
export function fitImageSize(
  naturalWidth: number | null | undefined,
  naturalHeight: number | null | undefined,
  maxWidth = 480,
  maxHeight = 360,
): { width: number; height: number } {
  const w = naturalWidth && naturalWidth > 0 ? naturalWidth : 300;
  const h = naturalHeight && naturalHeight > 0 ? naturalHeight : 200;
  const scale = Math.min(1, maxWidth / w, maxHeight / h);
  return {
    width: Math.max(24, Math.round(w * scale)),
    height: Math.max(24, Math.round(h * scale)),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/** Asset ids referenced by image objects in a project (unique). */
export function referencedAssetIds(project: Project): string[] {
  const ids = new Set<string>();
  for (const page of project.pages) {
    for (const obj of page.objects) {
      const id = parseAssetRef(obj.properties.src);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

/** Per-asset object reference counts within one project. */
export function projectAssetReferenceCounts(project: Project): Map<string, number> {
  const counts = new Map<string, number>();
  for (const page of project.pages) {
    for (const obj of page.objects) {
      const id = parseAssetRef(obj.properties.src);
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** Image srcs used on a page (unique, non-empty). */
export function pageImageSrcs(page: Page): string[] {
  const srcs = new Set<string>();
  for (const obj of page.objects) {
    if (obj.type !== 'image') continue;
    const src = typeof obj.properties.src === 'string' ? obj.properties.src.trim() : '';
    if (src) srcs.add(src);
  }
  return [...srcs];
}

/** Base64-encode bytes in chunks (String.fromCharCode arg limits). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export interface EmbeddedImages {
  /** src -> data URI for images that could be embedded. */
  overrides: Map<string, string>;
  /** srcs that could not be fetched/embedded (export keeps a placeholder
   *  for asset refs, the reference itself for external URLs). */
  failures: string[];
}

type FetchFn = typeof fetch;

/**
 * Fetch page images and turn them into data URIs for SVG/PNG export, so
 * the exported file is self-contained. Asset references are fetched from
 * the backend; external http(s) images are attempted too (CORS may block
 * them — those land in `failures`). Data URIs need no work.
 */
export async function embedPageImages(
  page: Page,
  apiBaseUrl: string,
  fetchFn: FetchFn = fetch,
): Promise<EmbeddedImages> {
  const overrides = new Map<string, string>();
  const failures: string[] = [];
  await Promise.all(
    pageImageSrcs(page).map(async (src) => {
      if (src.startsWith('data:')) return;
      const url = resolveImageSrc(src, apiBaseUrl);
      try {
        const res = await fetchFn(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const mime = blob.type || 'application/octet-stream';
        overrides.set(src, `data:${mime};base64,${bytesToBase64(bytes)}`);
      } catch {
        failures.push(src);
      }
    }),
  );
  return { overrides, failures };
}
