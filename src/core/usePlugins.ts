import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ObjectAnimation, ObjectKeyframes, Project } from './types';
import { cloneProject, uid } from './project';
import {
  MAX_API_CALLS_PER_RUN,
  MAX_LOG_ENTRIES_PER_RUN,
  MAX_MUTATIONS_PER_RUN,
  applyCodeMutation,
  applyCodeMutationOp,
  findObject,
  snapshotObject,
  snapshotPage,
  validateAnimateRequest,
  type CodeMutationOp,
} from './code';
import {
  PLUGIN_INVOKE_TIMEOUT_MS,
  PLUGIN_REGISTER_TIMEOUT_MS,
  applyStorageRemove,
  applyStorageSet,
  buildPluginSandboxSrcdoc,
  isMethodAllowed,
  makePluginInvokeMessage,
  makePluginRegisterMessage,
  makePluginResponseMessage,
  parseInstalledPlugins,
  parsePluginStorage,
  permissionDeniedMessage,
  validatePluginMessage,
  validateRegistrations,
  type InstalledPlugin,
  type PluginManifest,
  type PluginObjectTypeRegistration,
  type PluginRegistrations,
  type PluginSource,
  type PluginStorageData,
  type PluginToolRegistration,
} from './plugins';
import { ApiError, api } from './api';
import {
  manifestSha256,
  mergeInstalledPlugins,
  parsePluginTombstones,
  type PluginTombstone,
} from './marketplace';

const REGISTRY_KEY = 'ves.plugins.v1';
const STORAGE_KEY = 'ves.pluginStorage.v1';
const TOMBSTONE_KEY = 'ves.pluginTombstones.v1';
const LOG_LIMIT = 200;

/** Backend sync health: local-only so far, synced, or backend unreachable. */
export type PluginSyncStatus = 'local' | 'synced' | 'offline';

export interface InstallPluginMeta {
  source?: PluginSource | null;
  /** Verified checksum from the registry entry, when installed via one. */
  sha256?: string;
}

export interface PluginLogEntry {
  id: string;
  at: number;
  pluginId: string;
  pluginName: string;
  level: 'log' | 'warn' | 'error' | 'system';
  text: string;
}

export interface PluginRuntimeState {
  registrations: PluginRegistrations;
  /** Registration error, when the plugin failed to load. */
  error?: string;
  loading: boolean;
}

interface Options {
  getProject: () => Project;
  commit: (next: Project) => void;
  onAnimate: (id: string, pageId: string, animation: ObjectAnimation | ObjectKeyframes) => void;
  onToast?: (text: string, level: 'log' | 'warn' | 'error') => void;
}

function loadRegistry(): InstalledPlugin[] {
  try {
    const raw = window.localStorage.getItem(REGISTRY_KEY);
    return raw ? parseInstalledPlugins(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function loadStorage(): Record<string, PluginStorageData> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? parsePluginStorage(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

function loadTombstones(): PluginTombstone[] {
  try {
    const raw = window.localStorage.getItem(TOMBSTONE_KEY);
    return raw ? parsePluginTombstones(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

interface SandboxRunResult {
  ok: boolean;
  error?: string;
  resultText?: string;
  registrations?: PluginRegistrations;
  warnings?: string[];
}

/**
 * Host side of the plugin system.
 *
 * Stateless execution: registration and every tool invocation run the
 * plugin entry in a FRESH sandboxed iframe (sandbox="allow-scripts", no
 * allow-same-origin, CSP-locked srcdoc from core/plugins.ts) that is
 * destroyed on completion, error, or timeout. No plugin frame ever idles
 * in the background. Every message is source- and shape-checked; every
 * API request is permission-gated against the manifest and validated by
 * the same mutation pipeline as the Code Studio; mutations commit as one
 * undo step only when the invocation succeeds.
 *
 * Installed plugins + plugin.storage persist in localStorage (per browser,
 * deliberately not in the project file — plugin objects in projects
 * degrade to readable labeled cards without their plugin). When the
 * backend is reachable, installed records also sync there (marketplace
 * groundwork): localStorage stays the immediate source of truth, every
 * change writes locally first and syncs fire-and-forget, and load merges
 * local/backend last-writer-wins on updatedAt (see mergeInstalledPlugins,
 * incl. tombstones so an offline uninstall still deletes remotely later —
 * unless a newer remote change resurrects it). Backend failures never
 * block the UI; they surface as syncStatus 'offline' with a note.
 */
export function usePlugins(options: Options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [installed, setInstalled] = useState<InstalledPlugin[]>(loadRegistry);
  const [runtime, setRuntime] = useState<Record<string, PluginRuntimeState>>({});
  const [logs, setLogs] = useState<PluginLogEntry[]>([]);
  const [runningLabel, setRunningLabel] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<PluginSyncStatus>('local');
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const storageRef = useRef<Record<string, PluginStorageData>>(loadStorage());
  const busyRef = useRef(false);
  /** pluginId → manifest fingerprint already registered this session. */
  const registeredOnce = useRef(new Map<string, string>());
  const installedRef = useRef(installed);
  const tombstonesRef = useRef<PluginTombstone[]>(loadTombstones());
  const syncStartedRef = useRef(false);

  const log = useCallback(
    (plugin: PluginManifest, level: PluginLogEntry['level'], text: string) => {
      setLogs((cur) => [
        ...cur.slice(-(LOG_LIMIT - 1)),
        { id: uid('plog'), at: Date.now(), pluginId: plugin.id, pluginName: plugin.name, level, text },
      ]);
    },
    [],
  );
  const clearLogs = useCallback(() => setLogs([]), []);

  const persistRegistry = useCallback((next: InstalledPlugin[]) => {
    installedRef.current = next;
    setInstalled(next);
    try {
      window.localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
    } catch {
      /* quota: registry stays in memory for the session */
    }
  }, []);

  const persistTombstones = useCallback((next: PluginTombstone[]) => {
    tombstonesRef.current = next;
    try {
      window.localStorage.setItem(TOMBSTONE_KEY, JSON.stringify(next));
    } catch {
      /* quota: tombstones stay in memory for the session */
    }
  }, []);

  const markSynced = useCallback(() => {
    setSyncStatus('synced');
    setSyncNote(null);
  }, []);

  const markOffline = useCallback((err: unknown) => {
    setSyncStatus('offline');
    setSyncNote(
      err instanceof ApiError && err.status === 404
        ? 'Backend has no plugin endpoints yet — plugins stay in this browser.'
        : 'Backend unreachable — plugins stay in this browser and sync when it is back.',
    );
  }, []);

  /**
   * Fire-and-forget backend write for one record. `existsOnBackend` picks
   * PUT (patch) vs POST (create); a 404 on PUT falls back to POST.
   */
  const pushRecord = useCallback(
    async (record: InstalledPlugin, existsOnBackend: boolean): Promise<boolean> => {
      try {
        if (existsOnBackend) {
          try {
            await api.updatePlugin(record.manifest.id, {
              enabled: record.enabled,
              manifest: record.manifest,
              source: record.source ?? null,
            });
          } catch (err) {
            if (!(err instanceof ApiError && err.status === 404)) throw err;
            await api.createPlugin({
              manifest: record.manifest,
              enabled: record.enabled,
              source: record.source ?? null,
              sha256: record.sha256,
            });
          }
        } else {
          await api.createPlugin({
            manifest: record.manifest,
            enabled: record.enabled,
            source: record.source ?? null,
            sha256: record.sha256,
          });
        }
        markSynced();
        return true;
      } catch (err) {
        markOffline(err);
        return false;
      }
    },
    [markOffline, markSynced],
  );

  /** Fire-and-forget backend delete; clears the tombstone once it lands. */
  const deleteRemote = useCallback(
    async (pluginId: string): Promise<boolean> => {
      try {
        await api.deletePlugin(pluginId);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) {
          markOffline(err);
          return false;
        }
        // Already gone on the backend — that is the goal state.
      }
      persistTombstones(tombstonesRef.current.filter((t) => t.id !== pluginId));
      markSynced();
      return true;
    },
    [markOffline, markSynced, persistTombstones],
  );

  const persistStorage = useCallback(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(storageRef.current));
    } catch {
      /* quota: storage stays in memory; caps keep this small */
    }
  }, []);

  /**
   * One sandbox run. `mode: 'register'` collects declarations (studio
   * data calls are refused — registration is declaration-only);
   * `mode: 'invoke'` runs one tool handler with full gated API access.
   */
  const runSandbox = useCallback(
    (
      manifest: PluginManifest,
      mode: 'register' | 'invoke',
      invoke?: { toolId: string; pageId: string; selectionIds: string[] },
    ): Promise<SandboxRunResult> => {
      const timeoutMs =
        mode === 'register' ? PLUGIN_REGISTER_TIMEOUT_MS : PLUGIN_INVOKE_TIMEOUT_MS;
      const baseProject = cloneProject(optionsRef.current.getProject());
      let working = cloneProject(baseProject);
      const ops: CodeMutationOp[] = [];
      let apiCalls = 0;
      let logCount = 0;
      let logCapped = false;
      const objectTypes =
        mode === 'invoke'
          ? (runtimeRef.current[manifest.id]?.registrations.objectTypes ?? [])
          : [];

      return new Promise<SandboxRunResult>((resolve) => {
        const nonce =
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const runId = uid('prun');
        const iframe = document.createElement('iframe');
        iframe.setAttribute('sandbox', 'allow-scripts');
        iframe.setAttribute('aria-hidden', 'true');
        iframe.title = `Plugin sandbox: ${manifest.name}`;
        iframe.style.display = 'none';
        iframe.srcdoc = buildPluginSandboxSrcdoc(nonce, manifest.id);

        let settled = false;
        const finish = (result: SandboxRunResult) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          window.removeEventListener('message', onMessage);
          iframe.remove();
          resolve(result);
        };
        const timer = window.setTimeout(
          () =>
            finish({
              ok: false,
              error: `Timed out after ${timeoutMs / 1000}s (infinite loop?) — the plugin sandbox was destroyed.`,
            }),
          timeoutMs,
        );

        const respond = (requestId: string, ok: boolean, value: unknown) => {
          try {
            iframe.contentWindow?.postMessage(
              makePluginResponseMessage(nonce, runId, requestId, ok, value),
              '*',
            );
          } catch {
            /* frame already gone */
          }
        };

        const handleRequest = (method: string, args: unknown): unknown => {
          apiCalls += 1;
          if (apiCalls > MAX_API_CALLS_PER_RUN) {
            throw new Error(`Too many plugin API calls (max ${MAX_API_CALLS_PER_RUN} per run).`);
          }
          if (!isMethodAllowed(manifest.permissions, method)) {
            const message = permissionDeniedMessage(manifest.name, method);
            log(manifest, 'warn', `⛔ ${message}`);
            throw new Error(message);
          }
          if (mode === 'register') {
            throw new Error(
              'studio/plugin data APIs are not available while registering. Top-level code should only call plugin.registerTool/registerObjectType; do work inside tool handlers.',
            );
          }
          const pageId = invoke?.pageId ?? working.activePageId;
          switch (method) {
            case 'objects.list': {
              const opts = Array.isArray(args) ? args[0] : null;
              const targetPageId =
                typeof opts === 'string'
                  ? opts
                  : opts && typeof opts === 'object' && typeof (opts as { pageId?: unknown }).pageId === 'string'
                    ? (opts as { pageId: string }).pageId
                    : opts && typeof opts === 'object' && (opts as { all?: unknown }).all === true
                      ? null
                      : pageId;
              if (targetPageId === null) {
                return working.pages.flatMap((p) => p.objects.map((o) => snapshotObject(o, p.id)));
              }
              const page = working.pages.find((p) => p.id === targetPageId);
              if (!page) throw new Error(`No page with id "${targetPageId}".`);
              return page.objects.map((o) => snapshotObject(o, page.id));
            }
            case 'objects.get': {
              const id = Array.isArray(args) ? args[0] : undefined;
              if (typeof id !== 'string') throw new Error('objects.get expects an id string.');
              const found = findObject(working, id);
              return found ? snapshotObject(found.object, found.page.id) : null;
            }
            case 'objects.create':
            case 'objects.update':
            case 'objects.remove':
            case 'pages.rename': {
              if (ops.length >= MAX_MUTATIONS_PER_RUN) {
                throw new Error(
                  `Too many changes in one run (max ${MAX_MUTATIONS_PER_RUN} mutations).`,
                );
              }
              const applied = applyCodeMutation(
                working,
                { method, args } as Parameters<typeof applyCodeMutation>[1],
                {
                  currentPageId: pageId,
                  makeId: (prefix) => uid(prefix),
                  pluginId: manifest.id,
                  pluginObjectTypes: objectTypes,
                },
              );
              working = applied.project;
              ops.push(applied.op);
              return applied.result;
            }
            case 'page.current': {
              const page = working.pages.find((p) => p.id === pageId) ?? working.pages[0];
              return snapshotPage(page, working);
            }
            case 'pages.list':
              return working.pages.map((pg) => snapshotPage(pg, working));
            case 'selection':
              return [...(invoke?.selectionIds ?? [])];
            case 'animate': {
              const validated = validateAnimateRequest(working, args);
              optionsRef.current.onAnimate(validated.id, validated.pageId, validated.animation);
              return { animated: validated.id, preset: 'preset' in validated.animation ? validated.animation.preset : 'keyframes' };
            }
            case 'storage.get': {
              const key = Array.isArray(args) ? args[0] : undefined;
              if (typeof key !== 'string' || !key) throw new Error('storage.get expects a key string.');
              const value = storageRef.current[manifest.id]?.[key];
              return value === undefined ? null : JSON.parse(JSON.stringify(value)) as unknown;
            }
            case 'storage.set': {
              if (!Array.isArray(args) || args.length !== 2) {
                throw new Error('storage.set expects (key, value).');
              }
              const result = applyStorageSet(
                storageRef.current[manifest.id] ?? {},
                args[0],
                args[1],
              );
              if ('error' in result) throw new Error(result.error);
              storageRef.current = { ...storageRef.current, [manifest.id]: result.data };
              persistStorage();
              return { stored: args[0] as string };
            }
            case 'storage.remove': {
              const key = Array.isArray(args) ? args[0] : undefined;
              const result = applyStorageRemove(storageRef.current[manifest.id] ?? {}, key);
              if ('error' in result) throw new Error(result.error);
              storageRef.current = { ...storageRef.current, [manifest.id]: result.data };
              persistStorage();
              return { removed: key as string };
            }
            default:
              throw new Error(`Unknown plugin method "${method}".`);
          }
        };

        const onMessage = (event: MessageEvent) => {
          if (event.source !== iframe.contentWindow) return;
          const msg = validatePluginMessage(event.data, nonce, runId);
          if (!msg) return;
          if (msg.kind === 'ves-plugin-ready') {
            try {
              iframe.contentWindow?.postMessage(
                mode === 'register'
                  ? makePluginRegisterMessage(nonce, runId, manifest.entry)
                  : makePluginInvokeMessage(nonce, runId, manifest.entry, {
                      toolId: invoke?.toolId ?? '',
                      selection: invoke?.selectionIds ?? [],
                      pageId: invoke?.pageId ?? working.activePageId,
                    }),
                '*',
              );
            } catch {
              finish({ ok: false, error: 'Could not deliver the plugin to its sandbox.' });
            }
            return;
          }
          if (msg.kind === 'ves-plugin-log') {
            logCount += 1;
            if (logCount > MAX_LOG_ENTRIES_PER_RUN) {
              if (!logCapped) {
                logCapped = true;
                log(manifest, 'warn', `…console output capped at ${MAX_LOG_ENTRIES_PER_RUN} entries for this run.`);
              }
              return;
            }
            log(manifest, msg.level, msg.text);
            optionsRef.current.onToast?.(`${manifest.name}: ${msg.text}`, msg.level);
            return;
          }
          if (msg.kind === 'ves-plugin-request') {
            try {
              respond(msg.requestId, true, handleRequest(msg.method, msg.args));
            } catch (err) {
              respond(msg.requestId, false, err instanceof Error ? err.message : String(err));
            }
            return;
          }
          if (msg.kind === 'ves-plugin-registered') {
            const { registrations, warnings } = validateRegistrations(manifest.id, {
              tools: msg.tools,
              objectTypes: msg.objectTypes,
            });
            finish({ ok: true, registrations, warnings });
            return;
          }
          if (msg.kind === 'ves-plugin-done') {
            if (!msg.ok) {
              finish({ ok: false, error: msg.error ?? 'Plugin failed.' });
              return;
            }
            if (mode === 'register') {
              finish({ ok: false, error: 'Plugin finished without registering (internal protocol error).' });
              return;
            }
            // Transactional commit: replay ops onto the latest project as
            // one undo step; discard if the project changed under us.
            if (ops.length > 0) {
              const latest = optionsRef.current.getProject();
              if (latest.id !== baseProject.id) {
                log(manifest, 'warn', '↩ Project changed while the plugin ran; its changes were discarded.');
                finish({ ok: true, resultText: msg.resultText });
                return;
              }
              let next = latest;
              let appliedCount = 0;
              for (const op of ops) {
                const applied = applyCodeMutationOp(next, op);
                if (applied.applied) {
                  next = applied.project;
                  appliedCount += 1;
                }
              }
              if (appliedCount > 0) optionsRef.current.commit(next);
              log(
                manifest,
                'system',
                `✓ ${manifest.name} finished — ${appliedCount} change${appliedCount === 1 ? '' : 's'} (one undo step).`,
              );
            }
            finish({ ok: true, resultText: msg.resultText });
          }
        };

        window.addEventListener('message', onMessage);
        document.body.appendChild(iframe);
      });
    },
    [log, persistStorage],
  );

  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;

  /** Run registration for one plugin and store its tools/object types. */
  const registerPlugin = useCallback(
    async (manifest: PluginManifest): Promise<boolean> => {
      setRuntime((cur) => ({
        ...cur,
        [manifest.id]: {
          registrations: cur[manifest.id]?.registrations ?? { tools: [], objectTypes: [] },
          loading: true,
        },
      }));
      const result = await runSandbox(manifest, 'register');
      if (!result.ok || !result.registrations) {
        const error = result.error ?? 'Registration failed.';
        setRuntime((cur) => ({
          ...cur,
          [manifest.id]: { registrations: { tools: [], objectTypes: [] }, error, loading: false },
        }));
        log(manifest, 'error', `⛔ ${manifest.name} failed to load: ${error}`);
        return false;
      }
      for (const warning of result.warnings ?? []) log(manifest, 'warn', `⚠ ${warning}`);
      setRuntime((cur) => ({
        ...cur,
        [manifest.id]: { registrations: result.registrations!, loading: false },
      }));
      log(
        manifest,
        'system',
        `🧩 ${manifest.name} v${manifest.version} loaded — ${result.registrations.tools.length} tool(s), ${result.registrations.objectTypes.length} object type(s).`,
      );
      return true;
    },
    [runSandbox, log],
  );

  /** Register every enabled plugin whose manifest fingerprint is new. */
  const registerEnabled = useCallback(
    async (records: InstalledPlugin[], isCancelled: () => boolean = () => false) => {
      for (const plugin of records) {
        if (isCancelled()) return;
        const fingerprint = manifestSha256(plugin.manifest);
        if (!plugin.enabled) {
          if (registeredOnce.current.has(plugin.manifest.id)) {
            registeredOnce.current.delete(plugin.manifest.id);
            setRuntime((cur) => {
              const next = { ...cur };
              delete next[plugin.manifest.id];
              return next;
            });
          }
          continue;
        }
        if (registeredOnce.current.get(plugin.manifest.id) === fingerprint) continue;
        registeredOnce.current.set(plugin.manifest.id, fingerprint);
        await registerPlugin(plugin.manifest);
      }
    },
    [registerPlugin],
  );

  /**
   * One backend sync round: fetch, merge last-writer-wins, persist the
   * merge, push local winners, delete tombstoned records, register any
   * adopted enabled plugins. Never throws — failure = offline status.
   */
  const syncWithBackend = useCallback(async (): Promise<boolean> => {
    let backend: InstalledPlugin[];
    try {
      backend = await api.listPlugins();
    } catch (err) {
      markOffline(err);
      return false;
    }
    const result = mergeInstalledPlugins(
      installedRef.current,
      backend,
      tombstonesRef.current,
    );
    persistRegistry(result.merged);
    if (result.clearTombstoneIds.length > 0) {
      persistTombstones(
        tombstonesRef.current.filter((t) => !result.clearTombstoneIds.includes(t.id)),
      );
    }
    let ok = true;
    for (const id of result.deleteIds) {
      if (!(await deleteRemote(id))) ok = false;
    }
    for (const { record, existsOnBackend } of result.push) {
      if (!(await pushRecord(record, existsOnBackend))) ok = false;
    }
    if (ok) markSynced();
    await registerEnabled(result.merged);
    return ok;
  }, [deleteRemote, markOffline, markSynced, persistRegistry, persistTombstones, pushRecord, registerEnabled]);

  // Register enabled plugins on load, then merge with the backend (the
  // merge may adopt newer/extra records, which registerEnabled picks up).
  useEffect(() => {
    let cancelled = false;
    void registerEnabled(installedRef.current, () => cancelled);
    if (!syncStartedRef.current) {
      syncStartedRef.current = true;
      void syncWithBackend();
    }
    return () => {
      cancelled = true;
    };
    // Only the initial registry matters here; later enables register directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const installPlugin = useCallback(
    async (manifest: PluginManifest, meta: InstallPluginMeta = {}): Promise<boolean> => {
      const current = installedRef.current;
      const existing = current.find((p) => p.manifest.id === manifest.id);
      const now = new Date().toISOString();
      const record: InstalledPlugin = {
        manifest,
        enabled: true,
        installedAt: existing?.installedAt ?? now,
        updatedAt: now,
        source: meta.source ?? null,
        sha256: meta.sha256 ?? manifestSha256(manifest),
      };
      persistRegistry([...current.filter((p) => p.manifest.id !== manifest.id), record]);
      // A reinstall supersedes any pending deletion of the same id.
      if (tombstonesRef.current.some((t) => t.id === manifest.id)) {
        persistTombstones(tombstonesRef.current.filter((t) => t.id !== manifest.id));
      }
      void pushRecord(record, existing !== undefined);
      registeredOnce.current.set(manifest.id, manifestSha256(manifest));
      const ok = await registerPlugin(manifest);
      if (ok) {
        optionsRef.current.onToast?.(`🧩 ${manifest.name} installed and enabled.`, 'log');
      }
      return ok;
    },
    [persistRegistry, persistTombstones, pushRecord, registerPlugin],
  );

  const setPluginEnabled = useCallback(
    async (pluginId: string, enabled: boolean) => {
      const current = installedRef.current;
      const plugin = current.find((p) => p.manifest.id === pluginId);
      if (!plugin) return;
      const record: InstalledPlugin = {
        ...plugin,
        enabled,
        updatedAt: new Date().toISOString(),
      };
      persistRegistry(current.map((p) => (p.manifest.id === pluginId ? record : p)));
      void pushRecord(record, true);
      if (enabled) {
        registeredOnce.current.set(pluginId, manifestSha256(plugin.manifest));
        await registerPlugin(plugin.manifest);
      } else {
        registeredOnce.current.delete(pluginId);
        // Tools/types disappear immediately; objects stay as labeled cards.
        setRuntime((cur) => {
          const next = { ...cur };
          delete next[pluginId];
          return next;
        });
        log(plugin.manifest, 'system', `⏸ ${plugin.manifest.name} disabled.`);
      }
    },
    [persistRegistry, pushRecord, registerPlugin, log],
  );

  const uninstallPlugin = useCallback(
    (pluginId: string) => {
      const current = installedRef.current;
      const plugin = current.find((p) => p.manifest.id === pluginId);
      persistRegistry(current.filter((p) => p.manifest.id !== pluginId));
      registeredOnce.current.delete(pluginId);
      // Tombstone first, then delete remotely: if the backend is offline
      // the tombstone survives and the next sync finishes the deletion
      // (unless a newer remote record resurrects the plugin — LWW).
      persistTombstones([
        ...tombstonesRef.current.filter((t) => t.id !== pluginId),
        { id: pluginId, deletedAt: new Date().toISOString() },
      ]);
      void deleteRemote(pluginId);
      setRuntime((cur) => {
        const next = { ...cur };
        delete next[pluginId];
        return next;
      });
      const nextStorage = { ...storageRef.current };
      delete nextStorage[pluginId];
      storageRef.current = nextStorage;
      persistStorage();
      if (plugin) {
        log(
          plugin.manifest,
          'system',
          `🗑 ${plugin.manifest.name} uninstalled. Its objects remain as labeled cards.`,
        );
      }
    },
    [deleteRemote, persistRegistry, persistStorage, persistTombstones, log],
  );

  const invokeTool = useCallback(
    async (
      tool: PluginToolRegistration,
      context: { pageId: string; selectionIds: string[] },
    ): Promise<boolean> => {
      const plugin = installed.find((p) => p.manifest.id === tool.pluginId);
      if (!plugin || !plugin.enabled) return false;
      if (busyRef.current) {
        log(plugin.manifest, 'warn', '⏳ A plugin tool is already running — skipped.');
        optionsRef.current.onToast?.('A plugin tool is already running.', 'warn');
        return false;
      }
      busyRef.current = true;
      setRunningLabel(`${plugin.manifest.name}: ${tool.title}`);
      log(plugin.manifest, 'system', `▶ ${tool.icon} ${tool.title} (${plugin.manifest.name})…`);
      try {
        const result = await runSandbox(plugin.manifest, 'invoke', {
          toolId: tool.id,
          pageId: context.pageId,
          selectionIds: context.selectionIds,
        });
        if (!result.ok) {
          log(plugin.manifest, 'error', `⛔ ${tool.title}: ${result.error ?? 'failed'}`);
          optionsRef.current.onToast?.(
            `${plugin.manifest.name} error: ${result.error ?? 'failed'}`,
            'error',
          );
          return false;
        }
        if (result.resultText !== undefined) log(plugin.manifest, 'log', `↪ ${result.resultText}`);
        return true;
      } finally {
        busyRef.current = false;
        setRunningLabel(null);
      }
    },
    [installed, runSandbox, log],
  );

  const enabledIds = useMemo(
    () => new Set(installed.filter((p) => p.enabled).map((p) => p.manifest.id)),
    [installed],
  );
  const tools = useMemo<PluginToolRegistration[]>(
    () =>
      installed
        .filter((p) => p.enabled)
        .flatMap((p) => runtime[p.manifest.id]?.registrations.tools ?? []),
    [installed, runtime],
  );
  const objectTypes = useMemo<PluginObjectTypeRegistration[]>(
    () =>
      installed
        .filter((p) => p.enabled)
        .flatMap((p) => runtime[p.manifest.id]?.registrations.objectTypes ?? []),
    [installed, runtime],
  );

  return {
    installed,
    runtime,
    tools,
    objectTypes,
    enabledIds,
    logs,
    clearLogs,
    runningLabel,
    syncStatus,
    syncNote,
    syncWithBackend,
    installPlugin,
    setPluginEnabled,
    uninstallPlugin,
    invokeTool,
  };
}
