import { useEffect, useRef, useState } from 'react';
import {
  EXAMPLE_PLUGINS,
  PERMISSION_DESCRIPTIONS,
  parsePluginJson,
  type InstalledPlugin,
  type PluginManifest,
} from '../core/plugins';
import type { PluginLogEntry, PluginRuntimeState } from '../core/usePlugins';
import { CodeEditor } from './CodeEditor';

interface Props {
  installed: InstalledPlugin[];
  runtime: Record<string, PluginRuntimeState>;
  logs: PluginLogEntry[];
  runningLabel: string | null;
  onClose: () => void;
  onInstall: (manifest: PluginManifest) => Promise<boolean>;
  onSetEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
  onUninstall: (pluginId: string) => void;
  onClearLogs: () => void;
}

interface Candidate {
  manifest?: PluginManifest;
  errors: string[];
  source: string;
}

/**
 * Plugin manager (Phase 7). Installing is a two-step approval: first the
 * manifest is validated and shown with its requested permissions, then the
 * user explicitly clicks "Install & enable". Nothing runs before that.
 */
export function PluginsModal(p: Props) {
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [showSourceId, setShowSourceId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') p.onClose();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [p]);

  const stage = (text: string, source: string) => {
    const { manifest, errors } = parsePluginJson(text);
    setCandidate({ manifest, errors, source });
  };

  const installCandidate = async () => {
    if (!candidate?.manifest) return;
    setBusy(candidate.manifest.id);
    try {
      const ok = await p.onInstall(candidate.manifest);
      if (ok) {
        setCandidate(null);
        setPasteText('');
      }
    } finally {
      setBusy(null);
    }
  };

  const installExample = async (manifest: PluginManifest) => {
    setBusy(manifest.id);
    try {
      await p.onInstall(manifest);
    } finally {
      setBusy(null);
    }
  };

  const permissionBadges = (manifest: PluginManifest) => (
    <span className="plugin-perms">
      {manifest.permissions.length === 0 && (
        <span className="plugin-perm is-none" title="No data access; can only register object types and log">
          no data access
        </span>
      )}
      {manifest.permissions.map((perm) => (
        <span key={perm} className="plugin-perm" title={PERMISSION_DESCRIPTIONS[perm]}>
          {perm}
        </span>
      ))}
    </span>
  );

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
          permission-gated API below. Installed plugins live in this browser, not in
          your project files — plugin objects stay readable without their plugin.
        </p>
        {p.runningLabel && <p className="muted small">⏳ Running {p.runningLabel}…</p>}

        <div className="library-section-head">
          <h3>Installed</h3>
          <span className="muted">{p.installed.length} plugin{p.installed.length === 1 ? '' : 's'}</span>
        </div>
        {p.installed.length === 0 && (
          <p className="muted">No plugins yet. Install an example below, or bring your own .vesplugin.json.</p>
        )}
        <ul className="library-list">
          {p.installed.map((plugin) => {
            const m = plugin.manifest;
            const state = p.runtime[m.id];
            return (
              <li key={m.id} className={`library-item ${plugin.enabled ? 'is-current' : ''}`}>
                <div className="library-item-main">
                  <span className="library-item-name">
                    {m.name} <span className="muted small">v{m.version}</span>
                    {plugin.enabled && <span className="library-current-badge">enabled</span>}
                    {state?.loading && <span className="muted small"> loading…</span>}
                  </span>
                  <span className="library-item-meta">
                    {m.description}
                    {m.author ? ` · by ${m.author}` : ''} · <code>{m.id}</code>
                  </span>
                  {permissionBadges(m)}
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
                  {showSourceId === m.id && (
                    <CodeEditor className="plugin-source" language="javascript" apiMode="plugin" readOnly ariaLabel={`Source of ${m.name}`} value={m.entry} />
                  )}
                </div>
                <div className="library-item-actions">
                  <button
                    className="btn"
                    disabled={busy !== null}
                    onClick={() => setShowSourceId(showSourceId === m.id ? null : m.id)}
                  >
                    {showSourceId === m.id ? 'Hide source' : 'Source'}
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
          <h3>Examples</h3>
          <span className="muted">one-click install, source included</span>
        </div>
        <ul className="library-list">
          {EXAMPLE_PLUGINS.map((m) => {
            const already = p.installed.some((x) => x.manifest.id === m.id);
            return (
              <li key={m.id} className="library-item">
                <div className="library-item-main">
                  <span className="library-item-name">
                    {m.name} <span className="muted small">v{m.version}</span>
                  </span>
                  <span className="library-item-meta">{m.description}</span>
                  {permissionBadges(m)}
                </div>
                <div className="library-item-actions">
                  <button
                    className="btn"
                    disabled={busy !== null}
                    onClick={() => setShowSourceId(showSourceId === m.id ? null : m.id)}
                  >
                    {showSourceId === m.id ? 'Hide source' : 'Source'}
                  </button>
                  <button
                    className="btn"
                    disabled={busy !== null}
                    onClick={() => void installExample(m)}
                  >
                    {already ? 'Reinstall' : 'Install & enable'}
                  </button>
                </div>
                {showSourceId === m.id && <CodeEditor className="plugin-source" language="javascript" apiMode="plugin" readOnly ariaLabel={`Source of ${m.name}`} value={m.entry} />}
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
              if (f) void f.text().then((text) => stage(text, f.name));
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
            onClick={() => stage(pasteText, 'pasted JSON')}
          >
            Review plugin
          </button>
        </div>

        {candidate && (
          <div className="plugin-candidate" role="alert">
            {candidate.errors.length > 0 ? (
              <>
                <p className="library-error">
                  ⛔ This plugin from {candidate.source} is invalid — nothing was installed:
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
                    {candidate.manifest.author ? ` by ${candidate.manifest.author}` : ''} (
                    {candidate.source})
                  </p>
                  <p className="muted small">{candidate.manifest.description}</p>
                  <p className="muted small">
                    It requests these permissions — it cannot exceed them, and it runs
                    sandboxed with no network or app-data access:
                  </p>
                  {permissionBadges(candidate.manifest)}
                  <ul className="plugin-error-list">
                    {candidate.manifest.permissions.map((perm) => (
                      <li key={perm}>
                        <code>{perm}</code> — {PERMISSION_DESCRIPTIONS[perm]}
                      </li>
                    ))}
                  </ul>
                  {p.installed.some((x) => x.manifest.id === candidate.manifest!.id) && (
                    <p className="muted small">
                      ⚠ A plugin with id <code>{candidate.manifest.id}</code> is already
                      installed; installing replaces it.
                    </p>
                  )}
                </>
              )
            )}
            <div className="btn-row">
              {candidate.manifest && candidate.errors.length === 0 && (
                <button
                  className="btn present-btn"
                  disabled={busy !== null}
                  onClick={() => void installCandidate()}
                >
                  {busy ? 'Installing…' : 'Install & enable'}
                </button>
              )}
              <button className="btn" onClick={() => setCandidate(null)}>
                Cancel
              </button>
            </div>
          </div>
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
