import { assetUrl, type AssetMetadata } from './assets';
import type { LibraryBackup } from './backup';
import type { PluginRegistry } from './marketplace';
import {
  parseInstalledPlugins,
  type InstalledPlugin,
  type PluginManifest,
  type PluginSource,
} from './plugins';
import type { Project } from './types';

/**
 * Typed client for the local FastAPI backend.
 *
 * The app is local-first: every function here may fail because the backend
 * simply is not running, and callers must treat that as "offline", not as
 * data loss. ApiError distinguishes that case (`kind: 'offline'`) from a
 * reachable backend returning an HTTP error (`kind: 'http'`).
 */

export const API_BASE_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ??
  'http://localhost:8000';

export type ApiErrorKind = 'offline' | 'http' | 'timeout';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;

  constructor(kind: ApiErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
  }

  /** True when the backend is unreachable (not running / timed out). */
  get isOffline(): boolean {
    return this.kind === 'offline' || this.kind === 'timeout';
  }
}

export interface ProjectSummary {
  id: string;
  name: string;
  format_version?: number;
  created_at?: string;
  updated_at: string;
  pageCount: number;
  objectCount: number;
}

type FetchFn = typeof fetch;

export interface ApiClientOptions {
  baseUrl?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
}

export interface LibrarySearchMatch {
  pageId: string | null;
  pageName: string | null;
  /** Breadcrumb path for nested pages, when the backend provides it. */
  pagePath?: string | null;
  objectId: string | null;
  kind: 'object' | 'page' | 'step' | 'connection' | 'group';
  snippet: string;
}

export interface LibrarySearchResult {
  projectId: string;
  projectName: string;
  updatedAt: string;
  matches: LibrarySearchMatch[];
}

export interface RestoreResult {
  created: Array<{ id: string; name: string; copiedFrom?: string }>;
  skipped: number;
  errors: string[];
  assetsCreated?: number;
  assetsDeduped?: number;
  assetsSkipped?: number;
  assetIdMap?: Record<string, string>;
}

/** POST /plugins body (marketplace contract). */
export interface PluginInstallPayload {
  manifest: PluginManifest;
  enabled: boolean;
  source: PluginSource | null;
  sha256?: string;
}

/** PUT /plugins/{id} body — every field optional, at least one expected. */
export interface PluginPatchPayload {
  enabled?: boolean;
  manifest?: PluginManifest;
  source?: PluginSource | null;
}

/**
 * POST /plugins/catalog/import result: the backend validates the registry
 * document and returns entry summaries — it installs/imports nothing.
 */
export interface CatalogImportSummary {
  name?: string;
  description?: string;
  homepage?: string;
  count?: number;
  plugins?: unknown[];
  [key: string]: unknown;
}

export interface ApiClient {
  baseUrl: string;
  health(): Promise<boolean>;
  listProjects(): Promise<ProjectSummary[]>;
  createProject(project: Project): Promise<Project>;
  getProject(id: string): Promise<Project>;
  updateProject(id: string, project: Project): Promise<Project>;
  deleteProject(id: string): Promise<void>;
  /** Search stored projects by name/content. Empty query rejects (400). */
  searchLibrary(query: string): Promise<LibrarySearchResult[]>;
  /** Whole-library backup bundle (GET /backup). */
  backupLibrary(): Promise<LibraryBackup>;
  /** Restore a backup bundle; id collisions become copies (POST /restore). */
  restoreLibrary(bundle: LibraryBackup): Promise<RestoreResult>;
  /** Uploaded image assets with reference counts (GET /assets). */
  listAssets(): Promise<AssetMetadata[]>;
  /** Upload one image file; dedupes by content (POST /assets). */
  uploadAsset(file: Blob, filename: string): Promise<AssetMetadata>;
  /** Delete an asset file + metadata (DELETE /assets/{id}). */
  deleteAsset(id: string): Promise<void>;
  /** URL serving an asset's bytes (for <img> / fetch). */
  assetUrl(id: string): string;
  /** Installed plugin records (GET /plugins → {plugins:[record]}). */
  listPlugins(): Promise<InstalledPlugin[]>;
  /** Install/upsert one plugin record (POST /plugins). */
  createPlugin(payload: PluginInstallPayload): Promise<InstalledPlugin | null>;
  /** Patch one plugin record (PUT /plugins/{id}). */
  updatePlugin(id: string, patch: PluginPatchPayload): Promise<InstalledPlugin | null>;
  /** Remove one plugin record (DELETE /plugins/{id}). */
  deletePlugin(id: string): Promise<void>;
  /** Bundled marketplace catalog registry (GET /plugins/catalog, unvalidated). */
  getPluginCatalog(): Promise<unknown>;
  /** Validate a registry with the backend (POST /plugins/catalog/import). */
  importPluginCatalog(registry: PluginRegistry): Promise<CatalogImportSummary>;
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const baseUrl = (options.baseUrl ?? API_BASE_URL).replace(/\/$/, '');
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 4000;

  async function request<T>(
    path: string,
    init: RequestInit = {},
    timeoutOverrideMs?: number,
  ): Promise<T> {
    const limit = timeoutOverrideMs ?? timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    let res: Response;
    try {
      const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
      res = await fetchFn(`${baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        // FormData sets its own multipart Content-Type (with boundary).
        headers: isFormData
          ? { ...(init.headers ?? {}) }
          : { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ApiError('timeout', `Backend at ${baseUrl} did not respond in ${limit}ms`);
      }
      throw new ApiError('offline', `Backend at ${baseUrl} is unreachable`);
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let detail = '';
      try {
        const body = (await res.json()) as { detail?: unknown };
        if (typeof body.detail === 'string') detail = `: ${body.detail}`;
      } catch {
        /* non-JSON error body */
      }
      throw new ApiError('http', `Backend returned ${res.status}${detail}`, res.status);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  return {
    baseUrl,
    async health() {
      try {
        const body = await request<{ status?: string }>('/health');
        return body.status === 'ok';
      } catch {
        return false;
      }
    },
    listProjects: () => request<ProjectSummary[]>('/projects'),
    createProject: (project) =>
      request<Project>('/projects', { method: 'POST', body: JSON.stringify(project) }),
    getProject: (id) => request<Project>(`/projects/${encodeURIComponent(id)}`),
    updateProject: (id, project) =>
      request<Project>(`/projects/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(project),
      }),
    deleteProject: (id) =>
      request<void>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    searchLibrary: (query) =>
      request<LibrarySearchResult[]>(`/search?q=${encodeURIComponent(query)}`),
    backupLibrary: () => request<LibraryBackup>('/backup'),
    restoreLibrary: (bundle) =>
      request<RestoreResult>('/restore', { method: 'POST', body: JSON.stringify(bundle) }),
    listAssets: () => request<AssetMetadata[]>('/assets'),
    uploadAsset: (file, filename) => {
      const form = new FormData();
      form.append('file', file, filename);
      // Uploads can be 10 MiB: give them longer than the default timeout.
      return request<AssetMetadata>('/assets', { method: 'POST', body: form }, 60_000);
    },
    deleteAsset: (id) =>
      request<void>(`/assets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    assetUrl: (id) => assetUrl(id, baseUrl),
    async listPlugins() {
      const body = await request<{ plugins?: unknown } | unknown[]>('/plugins');
      const records = Array.isArray(body) ? body : body.plugins;
      // Backend records are untrusted input too: same parser as localStorage.
      return parseInstalledPlugins(records);
    },
    async createPlugin(payload) {
      const body = await request<unknown>('/plugins', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return parseInstalledPlugins([body])[0] ?? null;
    },
    async updatePlugin(id, patch) {
      const body = await request<unknown>(`/plugins/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      return parseInstalledPlugins([body])[0] ?? null;
    },
    deletePlugin: (id) =>
      request<void>(`/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    getPluginCatalog: () => request<unknown>('/plugins/catalog'),
    importPluginCatalog: (registry) =>
      request<CatalogImportSummary>('/plugins/catalog/import', {
        method: 'POST',
        body: JSON.stringify(registry),
      }),
  };
}

/** Shared client for the app (base URL from VITE_API_URL). */
export const api = createApiClient();
