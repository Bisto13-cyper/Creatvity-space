import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PERMISSION_DESCRIPTIONS,
  cleanPluginIcon,
  parsePluginJson,
  type InstalledPlugin,
  type PluginManifest,
  type PluginPermission,
  type PluginSource,
} from '../core/plugins';
import {
  bundledCatalog,
  compareSemver,
  fetchPluginPackage,
  fetchRegistry,
  filterRegistryEntries,
  isSafeRegistryUrl,
  parseRegistryJson,
  parseSavedRegistries,
  permissionDiff,
  registryEntryForManifest,
  validateRegistry,
  type PluginRegistry,
  type RegistryEntry,
  type SavedRegistry,
} from '../core/marketplace';
import { api } from '../core/api';
import type {
  InstallPluginMeta,
  PluginLogEntry,
  PluginRuntimeState,
  PluginSyncStatus,
} from '../core/usePlugins';
import { CodeEditor } from './CodeEditor';

interface Props {
  installed: InstalledPlugin[];
  runtime: Record<string, PluginRuntimeState>;
  logs: PluginLogEntry[];
  runningLabel: string | null;
  syncStatus: PluginSyncStatus;
  syncNote: string | null;
  onClose: () => void;
  onInstall: (manifest: PluginManifest, meta?: InstallPluginMeta) => Promise<boolean>;
  onSetEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
  onUninstall: (pluginId: string) => void;
  onClearLogs: () => void;
  onRetrySync: () => Promise<boolean>;
  /** Deep link (Docs try-it): open straight on this tab. */
  initialTab?: 'installed' | 'marketplace';
}

interface Candidate {
  manifest?: PluginManifest;
  errors: string[];
  sourceLabel: string;
  pluginSource?: PluginSource | null;
  sha256?: string;
  checksumVerified?: boolean;
}

const SAVED_REGISTRIES_KEY = 'ves.pluginRegistries.v1';
const REGISTRY_CACHE_KEY = 'ves.pluginRegistryCache.v1';

function loadSavedRegistries(): SavedRegistry[] {
  try {
    const raw = window.localStorage.getItem(SAVED_REGISTRIES_KEY);
    return raw ? parseSavedRegistries(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function loadRegistryCache(): Record<string, PluginRegistry> {
  try {
    const raw = window.localStorage.getItem(REGISTRY_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, PluginRegistry> = {};
    for (const [url, registry] of Object.entries(parsed)) {
      const validated = validateRegistry(registry);
      if (validated.registry && isSafeRegistryUrl(url)) out[url] = validated.registry;
    }
    return out;
  } catch {
    return {};
  }
}

function downloadJson(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Plugin manager: Installed + Marketplace tabs.
 *
 * Installing is always a two-step approval: the manifest is validated
 * (marketplace packages are also checksum-verified against the registry
 * listing) and shown with its requested permissions — including a diff
 * against the installed version, where newly requested permissions need
 * an explicit extra approval — and nothing runs until the user confirms.
 * The Marketplace tab degrades gracefully offline: the bundled catalog
 * falls back to the built-in examples generated client-side.
 */
export function PluginsModal(p: Props) {
  const [tab, setTab] = useState<'installed' | 'marketplace'>(p.initialTab ?? 'installed');
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [approveNewPerms, setApproveNewPerms] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [showSourceId, setShowSourceId] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<{ manifest: PluginManifest; tagsText: string } | null>(
    null,
  );
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const candidateRef = useRef<HTMLDivElement>(null);
  const publishingRef = useRef<HTMLDivElement>(null);
  const registryFileRef = useRef<HTMLInputElement>(null);

  /* ---------- marketplace state ---------- */
  const fallbackCatalog = useMemo(() => bundledCatalog(), []);
  const [bundled, setBundled] = useState<{ registry: PluginRegistry; note: string } | null>(null);
  const bundledFetchedRef = useRef(false);
  const [savedRegistries, setSavedRegistries] = useState<SavedRegistry[]>(loadSavedRegistries);
  const [registryCache, setRegistryCache] =
    useState<Record<string, PluginRegistry>>(loadRegistryCache);
  const [importedRegistries, setImportedRegistries] = useState<PluginRegistry[]>([]);
  const [selectedRegistry, setSelectedRegistry] = useState('bundled');
  const [registryUrlInput, setRegistryUrlInput] = useState('');
  const [marketNote, setMarketNote] = useState<string | null>(null);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  // The review/publishing panels sit at the top of a scrolling modal;
  // bring them into view when staged from far down a list.
  useEffect(() => {
    if (candidate) candidateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [candidate]);
  useEffect(() => {
    if (publishing) publishingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [publishing?.manifest.id]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') p.onClose();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [p]);

  const persistSaved = (next: SavedRegistry[]) => {
    setSavedRegistries(next);
    try {
      window.localStorage.setItem(SAVED_REGISTRIES_KEY, JSON.stringify(next));
    } catch {
      /* quota: saved registries stay in memory for the session */
    }
  };

  const persistCache = (next: Record<string, PluginRegistry>) => {
    setRegistryCache(next);
    try {
      window.localStorage.setItem(REGISTRY_CACHE_KEY, JSON.stringify(next));
    } catch {
      /* quota: cache stays in memory; the registry refetches next time */
    }
  };

  const fetchBundled = async () => {
    setBusy('bundled-catalog');
    try {
      const raw = await api.getPluginCatalog();
      const { registry, errors } = validateRegistry(raw);
      if (registry) {
        setBundled({ registry, note: 'Bundled catalog served by the backend.' });
      } else {
        setBundled({
          registry: fallbackCatalog,
          note: `Backend catalog was invalid (${errors[0] ?? 'unknown error'}) — showing the built-in examples.`,
        });
      }
    } catch {
      setBundled({
        registry: fallbackCatalog,
        note: 'Backend catalog unavailable — showing the built-in examples (offline fallback).',
      });
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (tab === 'marketplace' && !bundledFetchedRef.current) {
      bundledFetchedRef.current = true;
      void fetchBundled();
    }
    // fetchBundled is stable enough for this one-shot load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const selectedUrl = selectedRegistry.startsWith('url:')
    ? selectedRegistry.slice('url:'.length)
    : null;
  const currentRegistry: PluginRegistry | null =
    selectedRegistry === 'bundled'
      ? (bundled?.registry ?? fallbackCatalog)
      : selectedUrl
        ? (registryCache[selectedUrl] ?? null)
        : (importedRegistries.find((r) => `file:${r.name}` === selectedRegistry) ?? null);

  const refreshCustomRegistry = async (url: string) => {
    setBusy('registry');
    try {
      const registry = await fetchRegistry(url);
      persistCache({ ...registryCache, [url]: registry });
      persistSaved(
        savedRegistries.map((r) => (r.url === url ? { name: registry.name, url } : r)),
      );
      setMarketNote(`Fetched “${registry.name}” (${registry.plugins.length} plugins).`);
      setMarketError(null);
    } catch (err) {
      if (registryCache[url]) {
        setMarketNote(`Could not refresh this registry (${errorText(err)}) — showing the cached copy.`);
      } else {
        setMarketError(errorText(err));
      }
    } finally {
      setBusy(null);
    }
  };

  const selectRegistry = (value: string) => {
    setSelectedRegistry(value);
    setSelectedTag(null);
    setMarketError(null);
    setMarketNote(null);
    if (value.startsWith('url:')) void refreshCustomRegistry(value.slice('url:'.length));
    if (value === 'bundled' && !bundledFetchedRef.current) {
      bundledFetchedRef.current = true;
      void fetchBundled();
    }
  };

  const addRegistry = async () => {
    const url = registryUrlInput.trim();
    if (!isSafeRegistryUrl(url)) {
      setMarketError('Registry URL must be https (or http://localhost… for local development).');
      return;
    }
    setBusy('registry');
    setMarketError(null);
    try {
      const registry = await fetchRegistry(url);
      persistCache({ ...registryCache, [url]: registry });
      persistSaved([
        ...savedRegistries.filter((r) => r.url !== url),
        { name: registry.name, url },
      ]);
      setSelectedRegistry(`url:${url}`);
      setSelectedTag(null);
      setRegistryUrlInput('');
      setMarketNote(`Added registry “${registry.name}” (${registry.plugins.length} plugins).`);
    } catch (err) {
      setMarketError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const importRegistryFile = async (file: File) => {
    const { registry, errors } = parseRegistryJson(await file.text());
    if (!registry) {
      setMarketError(`Invalid registry file ${file.name}: ${errors.join(' ')}`);
      return;
    }
    setImportedRegistries((cur) => [...cur.filter((r) => r.name !== registry.name), registry]);
    setSelectedRegistry(`file:${registry.name}`);
    setSelectedTag(null);
    setMarketError(null);
    setMarketNote(
      `Imported registry “${registry.name}” from ${file.name} (${registry.plugins.length} plugins). It is kept for this session only.`,
    );
  };

  const importCurrentToBackend = async () => {
    if (!currentRegistry) return;
    setBusy('registry-import');
    try {
      const summary = await api.importPluginCatalog(currentRegistry);
      setMarketNote(
        `Backend validated “${summary.name ?? currentRegistry.name}” (${summary.count ?? currentRegistry.plugins.length} plugins) — validation only, nothing was installed or imported server-side.`,
      );
      setMarketError(null);
    } catch (err) {
      setMarketError(`Backend registry validation failed: ${errorText(err)}`);
    } finally {
      setBusy(null);
    }
  };

  /* ---------- install review ---------- */

  const stage = (next: Candidate) => {
    setApproveNewPerms(false);
    setCandidate(next);
  };

  const stageText = (text: string, sourceLabel: string) => {
    const { manifest, errors } = parsePluginJson(text);
    stage({ manifest, errors, sourceLabel, pluginSource: null });
  };

  const stageEntry = async (entry: RegistryEntry) => {
    if (!currentRegistry) return;
    setBusy(entry.id);
    setMarketError(null);
    try {
      // Embedded manifests were checksum-verified during registry
      // validation; downloadUrl packages are fetched + verified now.
      const manifest = entry.manifest ?? (await fetchPluginPackage(entry));
      stage({
        manifest,
        errors: [],
        sourceLabel: `the “${currentRegistry.name}” registry`,
        pluginSource: {
          registryName: currentRegistry.name,
          ...(selectedUrl ? { registryUrl: selectedUrl } : {}),
          catalogId: entry.id,
        },
        sha256: entry.sha256,
        checksumVerified: true,
      });
    } catch (err) {
      setMarketError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const installCandidate = async () => {
    if (!candidate?.manifest) return;
    setBusy(candidate.manifest.id);
    try {
      const ok = await p.onInstall(candidate.manifest, {
        source: candidate.pluginSource ?? null,
        sha256: candidate.sha256,
      });
      if (ok) {
        setCandidate(null);
        setPasteText('');
        setTab('installed');
      }
    } finally {
      setBusy(null);
    }
  };

  /* ---------- publishing helpers ---------- */

  const exportPackage = (manifest: PluginManifest) => {
    downloadJson(
      `${manifest.id}-${manifest.version}.vesplugin.json`,
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  };

  const exportEntry = async (entry: RegistryEntry) => {
    setBusy(entry.id);
    try {
      const manifest = entry.manifest ?? (await fetchPluginPackage(entry));
      exportPackage(manifest);
    } catch (err) {
      setMarketError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const startPublishing = (manifest: PluginManifest, tags: string[]) => {
    setCopyNote(null);
    setPublishing({ manifest, tagsText: tags.join(', ') });
  };

  const publishingEntryJson = publishing
    ? `${JSON.stringify(
        registryEntryForManifest(publishing.manifest, {
          tags: publishing.tagsText.split(',').map((t) => t.trim()).filter(Boolean),
        }),
        null,
        2,
      )}\n`
    : '';

  /* ---------- shared bits ---------- */

  const permissionBadges = (
    permissions: readonly PluginPermission[],
    added: readonly PluginPermission[] = [],
  ) => (
    <span className="plugin-perms">
      {permissions.length === 0 && (
        <span className="plugin-perm is-none" title="No data access; can only register object types and log">
          no data access
        </span>
      )}
      {permissions.map((perm) => (
        <span
          key={perm}
          className={`plugin-perm ${added.includes(perm) ? 'is-added' : ''}`}
          title={PERMISSION_DESCRIPTIONS[perm]}
        >
          {added.includes(perm) ? `⚠ new: ${perm}` : perm}
        </span>
      ))}
    </span>
  );

  const sourceViewer = (key: string, manifest: PluginManifest) =>
    showSourceId === key && (
      <CodeEditor
        className="plugin-source"
        language="javascript"
        apiMode="plugin"
        readOnly
        ariaLabel={`Source of ${manifest.name}`}
        value={manifest.entry}
      />
    );

  const candidateExisting = candidate?.manifest
    ? p.installed.find((x) => x.manifest.id === candidate.manifest!.id)
    : undefined;
  const candidateDiff =
    candidate?.manifest && candidateExisting
      ? permissionDiff(candidateExisting.manifest.permissions, candidate.manifest.permissions)
      : null;
  const needsPermApproval = (candidateDiff?.added.length ?? 0) > 0;

  const allTags = currentRegistry
    ? [...new Set(currentRegistry.plugins.flatMap((e) => e.tags))].sort()
    : [];
  const visibleEntries = currentRegistry
    ? filterRegistryEntries(currentRegistry.plugins, search, selectedTag)
    : [];

  return (
    <div className="modal-backdrop" onClick={p.onClose}>
      <div
        className="modal plugins-modal"
        role="dialog"
        aria-label="Plugin manager"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>🧩 Plugins</h2>
          <button className="btn" onClick={p.onClose} aria-label="Close plugins">
            ✕
          </button>
        </div>
        <p className="muted small">
          Plugins are untrusted code: they run only in a sandboxed frame (no app data,
          storage, or network access) and can touch your project solely through the
          permission-gated API below. Installed plugins live in this browser and sync to
          the backend when it is reachable — never in your project files, so plugin
          objects stay readable without their plugin.
        </p>
        <div className={`plugin-sync-banner is-${p.syncStatus}`} role="status">
          {p.syncStatus === 'synced' && <span>☁ Installed plugins are synced with the backend.</span>}
          {p.syncStatus === 'local' && <span>💾 Plugins are stored in this browser; checking the backend…</span>}
          {p.syncStatus === 'offline' && <span>⚠ {p.syncNote ?? 'Backend unreachable — plugins stay in this browser.'}</span>}
          {p.syncStatus !== 'synced' && (
            <button className="btn" onClick={() => void p.onRetrySync()}>
              Sync now
            </button>
          )}
        </div>
        {p.runningLabel && <p className="muted small">⏳ Running {p.runningLabel}…</p>}

        <div className="plugin-tabs" role="tablist" aria-label="Plugin manager sections">
          <button
            role="tab"
            aria-selected={tab === 'installed'}
            className={`plugin-tab ${tab === 'installed' ? 'is-active' : ''}`}
            onClick={() => setTab('installed')}
          >
            Installed ({p.installed.length})
          </button>
          <button
            role="tab"
            aria-selected={tab === 'marketplace'}
            className={`plugin-tab ${tab === 'marketplace' ? 'is-active' : ''}`}
            onClick={() => setTab('marketplace')}
          >
            Marketplace
          </button>
        </div>

        {candidate && (
          <div className="plugin-candidate" role="alert" ref={candidateRef}>
            {candidate.errors.length > 0 ? (
              <>
                <p className="library-error">
                  ⛔ This plugin from {candidate.sourceLabel} is invalid — nothing was installed:
                </p>
                <ul className="plugin-error-list">
                  {candidate.errors.map((err) => (
                    <li key={err}>{err}</li>
                  ))}
                </ul>
              </>
            ) : (
              candidate.manifest && (
                <>
                  <p>
                    <strong>{candidate.manifest.name}</strong> v{candidate.manifest.version}
                    {candidate.manifest.author ? ` by ${candidate.manifest.author}` : ''} (from{' '}
                    {candidate.sourceLabel})
                  </p>
                  <p className="muted small">{candidate.manifest.description}</p>
                  {candidate.checksumVerified && candidate.sha256 && (
                    <p className="muted small">
                      ✓ sha256 checksum verified against the registry listing (
                      <code>…{candidate.sha256.slice(-8)}</code>). That proves the package
                      matches the listing — it is not a signature; review the permissions.
                    </p>
                  )}
                  {candidateExisting && (
                    <p className="muted small">
                      ⚠ <code>{candidate.manifest.id}</code> v
                      {candidateExisting.manifest.version} is already installed; installing
                      replaces it with v{candidate.manifest.version}.
                    </p>
                  )}
                  <p className="muted small">
                    It requests these permissions — it cannot exceed them, and it runs
                    sandboxed with no network or app-data access:
                  </p>
                  {permissionBadges(candidate.manifest.permissions, candidateDiff?.added ?? [])}
                  <ul className="plugin-error-list">
                    {candidate.manifest.permissions.map((perm) => (
                      <li key={perm}>
                        <code>{perm}</code> — {PERMISSION_DESCRIPTIONS[perm]}
                        {candidateDiff?.added.includes(perm) && (
                          <strong className="plugin-perm-added-note"> (new in this update)</strong>
                        )}
                      </li>
                    ))}
                  </ul>
                  {candidateDiff && candidateDiff.removed.length > 0 && (
                    <p className="muted small">
                      Permissions removed by this update:{' '}
                      {candidateDiff.removed.map((perm) => (
                        <code key={perm}>{perm} </code>
                      ))}
                    </p>
                  )}
                  {needsPermApproval && (
                    <label className="plugin-approve-row">
                      <input
                        type="checkbox"
                        checked={approveNewPerms}
                        onChange={(e) => setApproveNewPerms(e.target.checked)}
                      />
                      <span>
                        This update requests <strong>new permissions</strong> (
                        {candidateDiff!.added.join(', ')}). I approve granting them.
                      </span>
                    </label>
                  )}
                </>
              )
            )}
            <div className="btn-row">
              {candidate.manifest && candidate.errors.length === 0 && (
                <button
                  className="btn present-btn"
                  disabled={busy !== null || (needsPermApproval && !approveNewPerms)}
                  onClick={() => void installCandidate()}
                >
                  {busy
                    ? 'Installing…'
                    : needsPermApproval
                      ? 'Approve new permissions & update'
                      : candidateExisting
                        ? compareSemver(candidate.manifest.version, candidateExisting.manifest.version) > 0
                          ? 'Update & enable'
                          : 'Reinstall & enable'
                        : 'Install & enable'}
                </button>
              )}
              <button className="btn" onClick={() => setCandidate(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {publishing && (
          <div className="plugin-publishing" ref={publishingRef}>
            <div className="library-section-head">
              <h3>Registry entry for {publishing.manifest.name}</h3>
              <button className="btn" onClick={() => setPublishing(null)}>
                Close
              </button>
            </div>
            <p className="muted small">
              Add this object to the <code>plugins</code> array of a{' '}
              <code>ves-plugin-registry</code> JSON document to publish it. The{' '}
              <code>sha256</code> is computed over the canonical JSON of the embedded
              manifest; installers verify it before review.
            </p>
            <label className="muted small">
              Tags (comma-separated, max 10):{' '}
              <input
                className="text-input plugin-tags-input"
                value={publishing.tagsText}
                onChange={(e) => setPublishing({ ...publishing, tagsText: e.target.value })}
                placeholder="diagrams, tool"
              />
            </label>
            <textarea
              className="text-input plugin-paste"
              rows={10}
              readOnly
              aria-label="Generated registry entry JSON"
              value={publishingEntryJson}
              onFocus={(e) => e.target.select()}
            />
            <div className="btn-row">
              <button
                className="btn"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(publishingEntryJson)
                    .then(() => setCopyNote('Copied to clipboard.'))
                    .catch(() => setCopyNote('Clipboard unavailable — select the text and copy manually.'));
                }}
              >
                Copy entry JSON
              </button>
              <button
                className="btn"
                onClick={() =>
                  downloadJson(
                    `${publishing.manifest.id}-${publishing.manifest.version}.registry-entry.json`,
                    publishingEntryJson,
                  )
                }
              >
                Download snippet
              </button>
              {copyNote && <span className="muted small">{copyNote}</span>}
            </div>
          </div>
        )}

        {tab === 'installed' && (
          <>
            <div className="library-section-head">
              <h3>Installed</h3>
              <span className="muted">{p.installed.length} plugin{p.installed.length === 1 ? '' : 's'}</span>
            </div>
            {p.installed.length === 0 && (
              <p className="muted">
                No plugins yet. Browse the Marketplace tab, or bring your own .vesplugin.json below.
              </p>
            )}
            <ul className="library-list">
              {p.installed.map((plugin) => {
                const m = plugin.manifest;
                const state = p.runtime[m.id];
                const sourceKey = `installed:${m.id}`;
                return (
                  <li key={m.id} className={`library-item ${plugin.enabled ? 'is-current' : ''}`}>
                    <div className="library-item-main">
                      <span className="library-item-name">
                        {m.name} <span className="muted small">v{m.version}</span>
                        {plugin.enabled && <span className="library-current-badge">enabled</span>}
                        {plugin.source && (
                          <span
                            className="plugin-source-badge"
                            title={plugin.sha256 ? `sha256 …${plugin.sha256.slice(-8)}` : undefined}
                          >
                            from {plugin.source.registryName ?? 'Marketplace'}
                          </span>
                        )}
                        {state?.loading && <span className="muted small"> loading…</span>}
                      </span>
                      <span className="library-item-meta">
                        {m.description}
                        {m.author ? ` · by ${m.author}` : ''} · <code>{m.id}</code>
                      </span>
                      {permissionBadges(m.permissions)}
                      {plugin.enabled && state && !state.error && (
                        <span className="library-item-meta">
                          {state.registrations.tools.length} tool(s):{' '}
                          {state.registrations.tools.map((t) => `${t.icon} ${t.title}`).join(', ') || '—'}
                          {' · '}
                          {state.registrations.objectTypes.length} object type(s):{' '}
                          {state.registrations.objectTypes.map((t) => `${t.icon} ${t.title}`).join(', ') || '—'}
                        </span>
                      )}
                      {state?.error && <span className="library-error">Failed to load: {state.error}</span>}
                      {sourceViewer(sourceKey, m)}
                    </div>
                    <div className="library-item-actions plugin-item-actions">
                      <button
                        className="btn"
                        disabled={busy !== null}
                        onClick={() => setShowSourceId(showSourceId === sourceKey ? null : sourceKey)}
                      >
                        {showSourceId === sourceKey ? 'Hide source' : 'Source'}
                      </button>
                      <button className="btn" disabled={busy !== null} onClick={() => exportPackage(m)}>
                        Export package
                      </button>
                      <button
                        className="btn"
                        disabled={busy !== null}
                        onClick={() => startPublishing(m, [])}
                      >
                        Create registry entry
                      </button>
                      <button
                        className="btn"
                        disabled={busy !== null}
                        onClick={() => void p.onSetEnabled(m.id, !plugin.enabled)}
                      >
                        {plugin.enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        className="btn danger"
                        disabled={busy !== null}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Uninstall “${m.name}”? Its tools and object types disappear, its stored data is deleted, and its objects remain as labeled cards.`,
                            )
                          ) {
                            p.onUninstall(m.id);
                          }
                        }}
                      >
                        Uninstall
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="library-section-head">
              <h3>Install from file or paste</h3>
              <span className="muted">.vesplugin.json</span>
            </div>
            <div className="btn-row">
              <button className="btn" onClick={() => fileRef.current?.click()}>
                Choose plugin file…
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json,.vesplugin.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void f.text().then((text) => stageText(text, f.name));
                  e.target.value = '';
                }}
              />
            </div>
            <textarea
              className="text-input plugin-paste"
              rows={5}
              placeholder='Paste a plugin manifest JSON here, e.g. {"kind":"ves-plugin","manifestVersion":1,"id":"my-plugin",…}'
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
            />
            <div className="btn-row">
              <button
                className="btn"
                disabled={!pasteText.trim()}
                onClick={() => stageText(pasteText, 'pasted JSON')}
              >
                Review plugin
              </button>
            </div>
          </>
        )}

        {tab === 'marketplace' && (
          <>
            <div className="library-section-head">
              <h3>Marketplace</h3>
              <span className="muted">
                {currentRegistry
                  ? `${currentRegistry.plugins.length} plugin${currentRegistry.plugins.length === 1 ? '' : 's'}`
                  : 'no registry loaded'}
              </span>
            </div>

            <div className="marketplace-controls">
              <label className="muted small">
                Registry{' '}
                <select
                  className="text-input marketplace-select"
                  value={selectedRegistry}
                  onChange={(e) => selectRegistry(e.target.value)}
                  aria-label="Plugin registry"
                >
                  <option value="bundled">Bundled catalog</option>
                  {savedRegistries.map((r) => (
                    <option key={r.url} value={`url:${r.url}`}>
                      {r.name}
                    </option>
                  ))}
                  {importedRegistries.map((r) => (
                    <option key={r.name} value={`file:${r.name}`}>
                      {r.name} (imported file)
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="btn"
                disabled={busy !== null || selectedRegistry.startsWith('file:')}
                onClick={() => {
                  if (selectedRegistry === 'bundled') void fetchBundled();
                  else if (selectedUrl) void refreshCustomRegistry(selectedUrl);
                }}
              >
                {busy === 'registry' || busy === 'bundled-catalog' ? 'Loading…' : 'Refresh'}
              </button>
              {selectedUrl && (
                <button
                  className="btn danger"
                  disabled={busy !== null}
                  onClick={() => {
                    persistSaved(savedRegistries.filter((r) => r.url !== selectedUrl));
                    setSelectedRegistry('bundled');
                  }}
                >
                  Remove registry
                </button>
              )}
              <button
                className="btn"
                disabled={busy !== null || !currentRegistry}
                onClick={() => void importCurrentToBackend()}
                title="Ask the backend to validate this registry (POST /plugins/catalog/import — installs nothing)"
              >
                Validate with backend
              </button>
            </div>

            <div className="marketplace-controls">
              <input
                className="text-input marketplace-url"
                type="url"
                placeholder="Add a registry by URL (https://…/registry.json)"
                value={registryUrlInput}
                onChange={(e) => setRegistryUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void addRegistry();
                }}
                aria-label="Registry URL"
              />
              <button className="btn" disabled={busy !== null || !registryUrlInput.trim()} onClick={() => void addRegistry()}>
                Add registry
              </button>
              <button className="btn" disabled={busy !== null} onClick={() => registryFileRef.current?.click()}>
                Import registry file…
              </button>
              <input
                ref={registryFileRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importRegistryFile(f);
                  e.target.value = '';
                }}
              />
            </div>

            {selectedRegistry === 'bundled' && bundled && (
              <p className="muted small">{bundled.note}</p>
            )}
            {marketNote && <p className="muted small">{marketNote}</p>}
            {marketError && <p className="library-error">⛔ {marketError}</p>}

            {currentRegistry && (
              <>
                <p className="muted small">
                  <strong>{currentRegistry.name}</strong>
                  {currentRegistry.description ? ` — ${currentRegistry.description}` : ''}
                  {currentRegistry.homepage && isSafeRegistryUrl(currentRegistry.homepage) && (
                    <>
                      {' · '}
                      <a href={currentRegistry.homepage} target="_blank" rel="noreferrer">
                        homepage
                      </a>
                    </>
                  )}
                  {selectedUrl ? ` · ${selectedUrl}` : ''}
                </p>
                <div className="marketplace-controls">
                  <input
                    className="text-input marketplace-search"
                    type="search"
                    placeholder="Search plugins…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label="Search marketplace plugins"
                  />
                </div>
                {allTags.length > 0 && (
                  <div className="plugin-tag-row" aria-label="Filter by tag">
                    <button
                      className={`plugin-tag-chip ${selectedTag === null ? 'is-active' : ''}`}
                      onClick={() => setSelectedTag(null)}
                    >
                      all
                    </button>
                    {allTags.map((tag) => (
                      <button
                        key={tag}
                        className={`plugin-tag-chip ${selectedTag === tag ? 'is-active' : ''}`}
                        onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                )}
                {visibleEntries.length === 0 && (
                  <p className="muted">No plugins match{search ? ` “${search}”` : ''}{selectedTag ? ` with tag “${selectedTag}”` : ''}.</p>
                )}
                <ul className="library-list">
                  {visibleEntries.map((entry) => {
                    const installed = p.installed.find((x) => x.manifest.id === entry.id);
                    const cmp = installed
                      ? compareSemver(entry.version, installed.manifest.version)
                      : null;
                    const sourceKey = `market:${entry.id}`;
                    return (
                      <li key={entry.id} className="library-item">
                        <div className="library-item-main">
                          <span className="library-item-name">
                            <span aria-hidden="true">{cleanPluginIcon(entry.icon)}</span>
                            {entry.name} <span className="muted small">v{entry.version}</span>
                            {installed && cmp !== null && cmp > 0 && (
                              <span className="plugin-update-badge">
                                update available (installed v{installed.manifest.version})
                              </span>
                            )}
                            {installed && cmp === 0 && (
                              <span className="library-current-badge">installed</span>
                            )}
                            {installed && cmp !== null && cmp < 0 && (
                              <span className="plugin-source-badge">
                                installed v{installed.manifest.version} is newer
                              </span>
                            )}
                          </span>
                          <span className="library-item-meta">
                            {entry.description}
                            {entry.author ? ` · by ${entry.author}` : ''} · <code>{entry.id}</code>
                            {' · sha256 …'}
                            {entry.sha256.slice(-8)}
                            {entry.homepage && isSafeRegistryUrl(entry.homepage) && (
                              <>
                                {' · '}
                                <a href={entry.homepage} target="_blank" rel="noreferrer">
                                  homepage
                                </a>
                              </>
                            )}
                            {!entry.manifest && entry.downloadUrl ? ' · package downloads on install' : ''}
                          </span>
                          {entry.tags.length > 0 && (
                            <span className="plugin-tag-row">
                              {entry.tags.map((tag) => (
                                <button
                                  key={tag}
                                  className={`plugin-tag-chip ${selectedTag === tag ? 'is-active' : ''}`}
                                  onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
                                >
                                  {tag}
                                </button>
                              ))}
                            </span>
                          )}
                          {permissionBadges(entry.permissions)}
                          {entry.manifest && sourceViewer(sourceKey, entry.manifest)}
                        </div>
                        <div className="library-item-actions plugin-item-actions">
                          {entry.manifest && (
                            <button
                              className="btn"
                              disabled={busy !== null}
                              onClick={() => setShowSourceId(showSourceId === sourceKey ? null : sourceKey)}
                            >
                              {showSourceId === sourceKey ? 'Hide source' : 'Source'}
                            </button>
                          )}
                          <button
                            className="btn"
                            disabled={busy !== null}
                            onClick={() => void exportEntry(entry)}
                          >
                            Export package
                          </button>
                          {entry.manifest && (
                            <button
                              className="btn"
                              disabled={busy !== null}
                              onClick={() => startPublishing(entry.manifest!, entry.tags)}
                            >
                              Create registry entry
                            </button>
                          )}
                          <button
                            className="btn present-btn"
                            disabled={busy !== null}
                            onClick={() => void stageEntry(entry)}
                          >
                            {busy === entry.id
                              ? 'Verifying…'
                              : installed
                                ? cmp !== null && cmp > 0
                                  ? 'Review update'
                                  : 'Review reinstall'
                                : 'Review & install'}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {!currentRegistry && !marketError && (
              <p className="muted">Loading registry…</p>
            )}
          </>
        )}

        <div className="library-section-head">
          <h3>Plugin console</h3>
          <button className="btn" onClick={p.onClearLogs} disabled={p.logs.length === 0}>
            Clear
          </button>
        </div>
        <div className="plugin-console" aria-live="polite">
          {p.logs.length === 0 && <p className="muted small">Plugin logs and errors will appear here.</p>}
          {p.logs.slice(-80).map((entry) => (
            <div key={entry.id} className={`plugin-log is-${entry.level}`}>
              <span className="muted small">
                {new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}{' '}
                [{entry.pluginName}]
              </span>{' '}
              {entry.text}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
