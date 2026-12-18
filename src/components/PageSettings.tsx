import type { Page, PageBackground, PageBackgroundPattern, Project } from '../core/types';
import { DEFAULT_EDITOR_BG, isDocumentPage } from '../core/pageFeatures';

/**
 * Page settings, shown in the inspector when nothing is selected (click
 * empty canvas to get back here): page name, sidebar folder, and the
 * designed background (color swatches + custom color, pattern, pattern
 * color, optional gradient). Every change commits through App's store, so
 * background edits are undoable and coalesce while picking colors.
 */

interface Props {
  page: Page;
  project: Project;
  onRenamePage: (pageId: string, name: string) => void;
  onBackgroundChange: (background: PageBackground | undefined, coalesceKey?: string) => void;
  onMoveToGroup: (pageId: string, groupId: string | null) => void;
}

const SWATCHES: Array<{ label: string; color: string }> = [
  { label: 'Studio dark', color: '#10121d' },
  { label: 'Indigo night', color: '#171d38' },
  { label: 'Deep teal', color: '#0b2422' },
  { label: 'Plum', color: '#241430' },
  { label: 'Charcoal', color: '#1a1a1e' },
  { label: 'Warm paper', color: '#f5efe2' },
  { label: 'Soft sky', color: '#dbeafe' },
  { label: 'Mint', color: '#dcf2e4' },
];

const hexOr = (color: string | undefined, fallback: string) =>
  color && /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;

export function PageSettings(p: Props) {
  const { page } = p;
  // Controls edit the effective background; the first change materializes
  // it (starting from the classic look, so nothing jumps).
  const bg: PageBackground = page.background ?? {
    color: DEFAULT_EDITOR_BG.color,
    pattern: 'dots',
    patternColor: DEFAULT_EDITOR_BG.patternColor,
  };
  const set = (patch: Partial<PageBackground>, key?: string) =>
    p.onBackgroundChange({ ...bg, ...patch }, key ?? `page-bg-${page.id}`);
  const groups = p.project.pageGroups ?? [];

  return (
    <div className="page-settings">
      <p className="muted small">
        📄 Page settings — shown when nothing is selected. Click empty canvas
        to return here; select an object to edit it instead.
      </p>

      <label className="field-label" htmlFor="page-settings-name">
        {isDocumentPage(page) ? '📝 Note page name' : 'Page name'}
      </label>
      <input
        id="page-settings-name"
        className="text-input"
        value={page.name}
        onChange={(e) => p.onRenamePage(page.id, e.target.value)}
      />
      <p className="muted small">
        {isDocumentPage(page)
          ? 'Markdown note page — edit it in the main pane.'
          : `${page.objects.length} objects · ${page.connections.length} connections`}
      </p>

      <label className="field-label" htmlFor="page-settings-group">Sidebar folder</label>
      <select
        id="page-settings-group"
        className="text-input"
        value={page.groupId ?? ''}
        onChange={(e) => p.onMoveToGroup(page.id, e.target.value || null)}
      >
        <option value="">Ungrouped</option>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      {groups.length === 0 && (
        <p className="muted small">No folders yet — create one with 🗂 in the Pages list.</p>
      )}

      <label className="field-label">Background color</label>
      <div className="bg-swatches" role="group" aria-label="Background color swatches">
        {SWATCHES.map((s) => (
          <button
            key={s.color}
            className={`bg-swatch ${bg.color === s.color && !bg.gradient ? 'is-active' : ''}`}
            style={{ background: s.color }}
            title={s.label}
            aria-label={`Background ${s.label}`}
            onClick={() => set({ color: s.color, gradient: undefined })}
          />
        ))}
        <input
          type="color"
          className="pen-color-input"
          value={hexOr(bg.color, DEFAULT_EDITOR_BG.color)}
          title="Custom background color"
          aria-label="Custom background color"
          onChange={(e) => set({ color: e.target.value })}
        />
      </div>

      <label className="field-label" htmlFor="page-bg-pattern">Pattern</label>
      <div className="bg-row">
        <select
          id="page-bg-pattern"
          className="text-input"
          value={bg.pattern}
          onChange={(e) => set({ pattern: e.target.value as PageBackgroundPattern })}
        >
          <option value="dots">Dots</option>
          <option value="grid">Grid</option>
          <option value="lines">Lines (horizontal)</option>
          <option value="vertical-lines">Vertical lines</option>
          <option value="none">None</option>
        </select>
        <input
          type="color"
          className="pen-color-input"
          value={hexOr(bg.patternColor, '#2c3050')}
          title="Pattern color"
          aria-label="Pattern color"
          disabled={bg.pattern === 'none'}
          onChange={(e) => set({ patternColor: e.target.value })}
        />
      </div>

      <label className="bg-check">
        <input
          type="checkbox"
          checked={!!bg.gradient}
          onChange={(e) =>
            set({
              gradient: e.target.checked
                ? { from: '#171d38', to: bg.color, angle: 135 }
                : undefined,
            })
          }
        />
        Gradient background
      </label>
      {bg.gradient && (
        <>
          <div className="bg-row">
            <label className="muted small">
              From{' '}
              <input
                type="color"
                className="pen-color-input"
                value={hexOr(bg.gradient.from, '#171d38')}
                aria-label="Gradient from color"
                onChange={(e) =>
                  set({ gradient: { ...bg.gradient!, from: e.target.value } })
                }
              />
            </label>
            <label className="muted small">
              To{' '}
              <input
                type="color"
                className="pen-color-input"
                value={hexOr(bg.gradient.to, bg.color)}
                aria-label="Gradient to color"
                onChange={(e) =>
                  set({ gradient: { ...bg.gradient!, to: e.target.value } })
                }
              />
            </label>
          </div>
          <label className="field-label" htmlFor="page-bg-angle">
            Gradient angle · {Math.round(bg.gradient.angle)}°
          </label>
          <input
            id="page-bg-angle"
            type="range"
            className="anim-range"
            min={0}
            max={360}
            step={5}
            value={bg.gradient.angle}
            onChange={(e) =>
              set({ gradient: { ...bg.gradient!, angle: Number(e.target.value) } })
            }
          />
        </>
      )}

      {page.background && (
        <button
          className="btn wide"
          onClick={() => p.onBackgroundChange(undefined)}
          title="Remove the designed background and return to the classic studio look"
        >
          Reset to classic background
        </button>
      )}
      <p className="muted small">
        Backgrounds show on the canvas, in presentation, and in SVG/PNG export.
        Light backgrounds pair best with dark text objects.
      </p>
    </div>
  );
}
