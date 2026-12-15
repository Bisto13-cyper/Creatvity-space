import type { LibraryBackup } from './backup';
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
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const baseUrl = (options.baseUrl ?? API_BASE_URL).replace(/\/$/, '');
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 4000;

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchFn(`${baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ApiError('timeout', `Backend at ${baseUrl} did not respond in ${timeoutMs}ms`);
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
  };
}

/** Shared client for the app (base URL from VITE_API_URL). */
export const api = createApiClient();
