import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../core/api';
import {
  IMAGE_FILE_ACCEPT,
  formatBytes,
  imageFileProblem,
  type AssetMetadata,
} from '../core/assets';

interface Props {
  onClose: () => void;
  /** Insert (or pick, in replace mode) an asset as an image object. */
  onPick: (asset: AssetMetadata) => void;
  /** Insert (or replace with) an image by URL instead of an asset. */
  onPickUrl: (url: string) => void;
  /** 'insert' adds a new image object; 'replace' swaps an existing one. */
  mode: 'insert' | 'replace';
  /** Reference counts in the currently open project (may be unsynced, so
   *  shown alongside the backend's library-wide counts). */
  currentProjectRefs: Map<string, number>;
  /** Called after an upload/delete so canvas images refetch immediately
   *  (deleted assets become placeholders; re-uploaded ones render again). */
  onAssetsChanged?: () => void;
}

/**
 * 🖼 Assets manager: uploaded images stored by the backend and referenced
 * from projects as asset:<id>. Upload, insert into the page, copy the
 * reference for scripts/agents, or delete (with reference warnings).
 */
export function AssetsModal({ onClose, onPick, onPickUrl, mode, currentProjectRefs, onAssetsChanged }: Props) {
  const [url, setUrl] = useState('');
  const [assets, setAssets] = useState<AssetMetadata[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setAssets(await api.listAssets());
      setError(null);
    } catch (err) {
      setAssets([]);
      setError(
        err instanceof ApiError && err.isOffline
          ? 'Backend offline — uploaded assets live in the backend library, so they are unavailable right now. Start the backend (see README) and reopen 🖼 Assets. Image objects already on your pages keep their asset: references and will render again when it is back.'
          : `Could not load assets: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, []);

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

  const uploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setNotice(null);
    const problems: string[] = [];
    let uploaded = 0;
    let deduped = 0;
    for (const file of files) {
      const problem = imageFileProblem(file);
      if (problem) {
        problems.push(problem);
        continue;
      }
      try {
        const asset = await api.uploadAsset(file, file.name);
        uploaded += 1;
        if (asset.deduped) deduped += 1;
      } catch (err) {
        problems.push(
          err instanceof ApiError && err.isOffline
            ? 'Backend offline — start it to upload images.'
            : `“${file.name}”: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    setBusy(false);
    if (uploaded > 0) onAssetsChanged?.();
    await refresh();
    const parts: string[] = [];
    if (uploaded > 0) {
      parts.push(
        `Uploaded ${uploaded} image${uploaded === 1 ? '' : 's'}${deduped ? ` (${deduped} already existed — deduped)` : ''}.`,
      );
    }
    parts.push(...problems);
    setNotice(parts.join(' ') || null);
  };

  const remove = async (asset: AssetMetadata) => {
    const libraryRefs = asset.referenceCount ?? 0;
    const currentRefs = currentProjectRefs.get(asset.id) ?? 0;
    const warnings: string[] = [];
    if (libraryRefs > 0) {
      warnings.push(
        `referenced by ${libraryRefs} object(s) in ${asset.projectReferenceCount ?? 0} library project(s)`,
      );
    }
    if (currentRefs > 0) {
      warnings.push(`referenced by ${currentRefs} object(s) in the open project`);
    }
    const detail =
      warnings.length > 0
        ? ` It is ${warnings.join(' and ')} — those will show placeholders until replaced.`
        : ' Nothing references it.';
    if (!window.confirm(`Delete asset “${asset.filename}”?${detail} This cannot be undone.`)) {
      return;
    }
    setBusy(true);
    try {
      await api.deleteAsset(asset.id);
      onAssetsChanged?.();
      setNotice(`Deleted “${asset.filename}”.`);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const copyRef = async (asset: AssetMetadata) => {
    try {
      await navigator.clipboard.writeText(asset.ref);
      setNotice(`Copied ${asset.ref} — use it as an image src in scripts or via MCP.`);
    } catch {
      window.prompt('Copy this asset reference:', asset.ref);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal assets-modal"
        role="dialog"
        aria-label="Image assets"
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void uploadFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <div className="modal-header">
          <h2>🖼 Image Assets</h2>
          <button className="btn" onClick={onClose} aria-label="Close assets">
            ✕
          </button>
        </div>
        <p className="muted">
          Uploaded images live in the backend library and are referenced as{' '}
          <code>asset:&lt;id&gt;</code>, so projects stay small and backups carry the
          bytes. PNG, JPEG, GIF, or WebP up to 10 MiB (SVG is rejected — convert to
          PNG/WebP). You can also drop or paste images straight onto the canvas.
        </p>
        <div className="btn-row">
          <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
            ⬆ Upload images…
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={IMAGE_FILE_ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              void uploadFiles(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
          {busy && <span className="muted">Working…</span>}
        </div>
        <div className="assets-url-row">
          <input
            className="text-input"
            placeholder="…or use an image URL (https://…)"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && url.trim()) onPickUrl(url.trim());
            }}
            aria-label="Image URL"
          />
          <button
            className="btn"
            disabled={!url.trim()}
            onClick={() => onPickUrl(url.trim())}
          >
            {mode === 'replace' ? 'Use URL' : 'Insert URL'}
          </button>
        </div>
        {notice && <p className="assets-notice" role="status">{notice}</p>}
        {error && <p className="library-error">{error}</p>}
        {assets === null && !error && <p className="muted">Loading assets…</p>}
        {assets !== null && assets.length === 0 && !error && (
          <p className="muted">
            No assets yet. Upload an image above, or drop/paste one onto the canvas.
          </p>
        )}
        <div className="assets-grid">
          {(assets ?? []).map((asset) => {
            const currentRefs = currentProjectRefs.get(asset.id) ?? 0;
            return (
              <div key={asset.id} className="asset-card">
                <div className="asset-thumb">
                  {brokenThumbs.has(asset.id) ? (
                    <span className="asset-thumb-broken">🖼️ unavailable</span>
                  ) : (
                    <img
                      src={api.assetUrl(asset.id)}
                      alt={asset.filename}
                      loading="lazy"
                      draggable={false}
                      onError={() =>
                        setBrokenThumbs((cur) => new Set(cur).add(asset.id))
                      }
                    />
                  )}
                </div>
                <div className="asset-name" title={asset.filename}>
                  {asset.filename}
                </div>
                <div className="asset-meta">
                  {asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ''}
                  {formatBytes(asset.size)} ·{' '}
                  {new Date(asset.createdAt).toLocaleDateString([], {
                    dateStyle: 'medium',
                  })}
                </div>
                <div className="asset-meta">
                  {(asset.referenceCount ?? 0) > 0 || currentRefs > 0
                    ? `Used by ${asset.referenceCount ?? 0} library object(s)${currentRefs ? ` · ${currentRefs} here` : ''}`
                    : 'Not referenced yet'}
                </div>
                <code className="asset-ref">{asset.ref}</code>
                <div className="asset-actions">
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => onPick(asset)}
                    title={
                      mode === 'replace'
                        ? 'Replace the selected image with this asset'
                        : 'Insert this image on the current page'
                    }
                  >
                    {mode === 'replace' ? 'Use this' : 'Insert'}
                  </button>
                  <button className="btn" disabled={busy} onClick={() => void copyRef(asset)}>
                    Copy ref
                  </button>
                  <button
                    className="btn danger"
                    disabled={busy}
                    onClick={() => void remove(asset)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
