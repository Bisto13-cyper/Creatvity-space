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
  type PluginStorageData,
  type PluginToolRegistration,
} from './plugins';

const REGISTRY_KEY = 'ves.plugins.v1';
const STORAGE_KEY = 'ves.pluginStorage.v1';
const LOG_LIMIT = 200;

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
 * degrade to readable labeled cards without their plugin).
 */
export function usePlugins(options: Options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [installed, setInstalled] = useState<InstalledPlugin[]>(loadRegistry);
  const [runtime, setRuntime] = useState<Record<string, PluginRuntimeState>>({});
  const [logs, setLogs] = useState<PluginLogEntry[]>([]);
  const [runningLabel, setRunningLabel] = useState<string | null>(null);
  const storageRef = useRef<Record<string, PluginStorageData>>(loadStorage());
  const busyRef = useRef(false);
  const registeredOnce = useRef(new Set<string>());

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
    setInstalled(next);
    try {
      window.localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
    } catch {
      /* quota: registry stays in memory for the session */
    }
  }, []);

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

  // Register enabled plugins once on load (sequentially, fresh sandbox each).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const plugin of installed) {
        if (cancelled) return;
        if (!plugin.enabled || registeredOnce.current.has(plugin.manifest.id)) continue;
        registeredOnce.current.add(plugin.manifest.id);
        await registerPlugin(plugin.manifest);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Only the initial registry matters here; later enables register directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const installPlugin = useCallback(
    async (manifest: PluginManifest): Promise<boolean> => {
      const existing = installed.find((p) => p.manifest.id === manifest.id);
      const next = [
        ...installed.filter((p) => p.manifest.id !== manifest.id),
        {
          manifest,
          enabled: true,
          installedAt: existing?.installedAt ?? new Date().toISOString(),
        },
      ];
      persistRegistry(next);
      registeredOnce.current.add(manifest.id);
      const ok = await registerPlugin(manifest);
      if (ok) {
        optionsRef.current.onToast?.(`🧩 ${manifest.name} installed and enabled.`, 'log');
      }
      return ok;
    },
    [installed, persistRegistry, registerPlugin],
  );

  const setPluginEnabled = useCallback(
    async (pluginId: string, enabled: boolean) => {
      const plugin = installed.find((p) => p.manifest.id === pluginId);
      if (!plugin) return;
      persistRegistry(
        installed.map((p) => (p.manifest.id === pluginId ? { ...p, enabled } : p)),
      );
      if (enabled) {
        registeredOnce.current.add(pluginId);
        await registerPlugin(plugin.manifest);
      } else {
        // Tools/types disappear immediately; objects stay as labeled cards.
        setRuntime((cur) => {
          const next = { ...cur };
          delete next[pluginId];
          return next;
        });
        log(plugin.manifest, 'system', `⏸ ${plugin.manifest.name} disabled.`);
      }
    },
    [installed, persistRegistry, registerPlugin, log],
  );

  const uninstallPlugin = useCallback(
    (pluginId: string) => {
      const plugin = installed.find((p) => p.manifest.id === pluginId);
      persistRegistry(installed.filter((p) => p.manifest.id !== pluginId));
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
    [installed, persistRegistry, persistStorage, log],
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
    installPlugin,
    setPluginEnabled,
    uninstallPlugin,
    invokeTool,
  };
}
