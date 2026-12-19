import { useState } from 'react';
import { CollapsibleSection } from './CollapsibleSection';
import { Logo3D } from './Logo3D';
import { useDismiss } from './useDismiss';
import type { ObjectType, PageGroup, PageKind, Project } from '../core/types';
import { MAX_PAGE_DEPTH, type PageNode } from '../core/pages';
import {
  buildSidebarSections,
  isDocumentPage,
  markdownStats,
  type SidebarSection,
} from '../core/pageFeatures';
import type { PluginObjectTypeRegistration, PluginToolRegistration } from '../core/plugins';

interface Props {
  project: Project;
  onRenameProject: (name: string) => void;
  onSelectPage: (pageId: string) => void;
  /** Add a top-level page of the given kind (canvas or note/document). */
  onAddPage: (kind: PageKind) => void;
  /** Create a page nested inside the given parent page (always canvas). */
  onAddNestedPage: (parentPageId: string) => void;
  /** Move a page one level out (to its grandparent / top level). */
  onOutdentPage: (pageId: string) => void;
  /** Nest a page under its previous sibling. */
  onIndentPage: (pageId: string) => void;
  onRenamePage: (pageId: string, name: string) => void;
  onDeletePage: (pageId: string) => void;
  /** Page groups (sidebar folders) — organizational, orthogonal to nesting. */
  onAddPageGroup: () => void;
  onRenamePageGroup: (groupId: string, name: string) => void;
  onDeletePageGroup: (groupId: string) => void;
  onTogglePageGroupCollapsed: (groupId: string, collapsed: boolean) => void;
  onSetPageGroupColor: (groupId: string, color: string) => void;
  onMovePageToGroup: (pageId: string, groupId: string | null) => void;
  onAddObject: (type: ObjectType, shape?: 'rect' | 'circle') => void;
  /** Enabled plugins' tools + custom object types (Phase 7). */
  pluginTools: PluginToolRegistration[];
  pluginObjectTypes: PluginObjectTypeRegistration[];
  pluginNames: Record<string, string>;
  onPluginTool: (tool: PluginToolRegistration) => void;
  onAddPluginObject: (type: PluginObjectTypeRegistration) => void;
  onOpenPlugins: () => void;
  /** Open 🎨 Customization (Structure Builder). */
  onOpenCustomization: () => void;
}

const PALETTE: Array<{ label: string; icon: string; type: ObjectType; shape?: 'rect' | 'circle' }> = [
  { label: 'Text', icon: 'T', type: 'text' },
  { label: 'Block', icon: '▭', type: 'shape', shape: 'rect' },
  { label: 'Circle', icon: '●', type: 'shape', shape: 'circle' },
  { label: 'Note', icon: '🗒', type: 'note' },
  { label: 'Image', icon: '🖼', type: 'image' },
  { label: 'Container', icon: '▦', type: 'container' },
  { label: 'Chart', icon: '📊', type: 'chart' },
  { label: 'Slider', icon: '🎚️', type: 'slider' },
  { label: 'Equation', icon: '∑', type: 'equation' },
];

export function Sidebar(p: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useDismiss<HTMLSpanElement>(addMenuOpen, () => setAddMenuOpen(false));
  /** Page whose "move to folder" menu is open. */
  const [menuPageId, setMenuPageId] = useState<string | null>(null);
  const pageMenuRef = useDismiss<HTMLSpanElement>(menuPageId !== null, () =>
    setMenuPageId(null),
  );
  /** Group being renamed inline (double-click its header). */
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState('');

  const toggleCollapsed = (id: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const groups = p.project.pageGroups ?? [];
  const activePage = p.project.pages.find((pg) => pg.id === p.project.activePageId);
  const onDocumentPage = activePage ? isDocumentPage(activePage) : false;

  const renderNode = (node: PageNode): React.ReactNode => {
    const { page, depth, children } = node;
    const isCollapsed = collapsed.has(page.id);
    const document = isDocumentPage(page);
    return (
      <div key={page.id}>
        <div
          className={`page-row ${page.id === p.project.activePageId ? 'is-active' : ''}`}
          style={{ paddingLeft: 6 + (depth - 1) * 16 }}
          onClick={() => p.onSelectPage(page.id)}
          title={
            document
              ? `Note page (Markdown)${depth > 1 ? ` · nested level ${depth}` : ''}`
              : depth > 1
                ? `Nested page (level ${depth})`
                : undefined
          }
        >
          {children.length > 0 ? (
            <button
              className="icon-btn page-chevron"
              title={isCollapsed ? 'Expand nested pages' : 'Collapse nested pages'}
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapsed(page.id);
              }}
            >
              {isCollapsed ? '▸' : '▾'}
            </button>
          ) : (
            <span className="page-chevron-spacer" />
          )}
          <span className="page-icon">{document ? '📝' : depth > 1 ? '⤵' : '▤'}</span>
          <input
            className="page-name"
            value={page.name}
            aria-label="Page name"
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => p.onRenamePage(page.id, e.target.value)}
          />
          <span
            className="page-count"
            title={document ? 'Words' : 'Objects'}
          >
            {document ? `${markdownStats(page.markdown ?? '').words}w` : page.objects.length}
          </span>
          <span className="page-actions">
            <span
              className="page-menu-wrap"
              ref={menuPageId === page.id ? pageMenuRef : undefined}
            >
              <button
                className="icon-btn"
                data-dismiss-toggle
                aria-haspopup="menu"
                aria-expanded={menuPageId === page.id}
                title="Move to folder…"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuPageId((cur) => (cur === page.id ? null : page.id));
                }}
              >
                🗂
              </button>
              {menuPageId === page.id && (
                <span className="page-menu" role="menu" onClick={(e) => e.stopPropagation()}>
                  <span className="page-menu-head">Move to folder</span>
                  <button
                    className="export-menu-item"
                    onClick={() => {
                      p.onMovePageToGroup(page.id, null);
                      setMenuPageId(null);
                    }}
                  >
                    {!page.groupId ? '✓ ' : ''}Ungrouped
                  </button>
                  {groups.map((g) => (
                    <button
                      key={g.id}
                      className="export-menu-item"
                      onClick={() => {
                        p.onMovePageToGroup(page.id, g.id);
                        setMenuPageId(null);
                      }}
                    >
                      {page.groupId === g.id ? '✓ ' : ''}
                      <span
                        className="page-group-dot"
                        style={{ background: g.color ?? '#7c5cff' }}
                      />{' '}
                      {g.name}
                    </button>
                  ))}
                  {groups.length === 0 && (
                    <span className="page-menu-head muted">
                      No folders yet — use 🗂 above the page list.
                    </span>
                  )}
                </span>
              )}
            </span>
            <button
              className="icon-btn"
              title={
                depth >= MAX_PAGE_DEPTH
                  ? `Max nesting depth (${MAX_PAGE_DEPTH}) reached`
                  : 'Add nested canvas page inside this page'
              }
              disabled={depth >= MAX_PAGE_DEPTH}
              onClick={(e) => {
                e.stopPropagation();
                p.onAddNestedPage(page.id);
              }}
            >
              ＋
            </button>
            <button
              className="icon-btn"
              title="Nest under previous sibling page"
              onClick={(e) => {
                e.stopPropagation();
                p.onIndentPage(page.id);
              }}
            >
              ⇥
            </button>
            {page.parentPageId && (
              <button
                className="icon-btn"
                title="Move one level out"
                onClick={(e) => {
                  e.stopPropagation();
                  p.onOutdentPage(page.id);
                }}
              >
                ⇤
              </button>
            )}
            {p.project.pages.length > 1 && (
              <button
                className="icon-btn danger"
                title={
                  children.length > 0
                    ? `Delete page (its ${children.length} nested page(s) move up, not deleted)`
                    : 'Delete page'
                }
                onClick={(e) => {
                  e.stopPropagation();
                  p.onDeletePage(page.id);
                }}
              >
                ×
              </button>
            )}
          </span>
        </div>
        {!isCollapsed && children.map(renderNode)}
      </div>
    );
  };

  const commitGroupRename = (group: PageGroup) => {
    const name = groupDraft.trim();
    setEditingGroupId(null);
    if (name && name !== group.name) p.onRenamePageGroup(group.id, name);
  };

  const renderSection = (section: SidebarSection): React.ReactNode => {
    const { group, nodes, count } = section;
    if (!group) {
      // Ungrouped: header only once folders exist (classic list otherwise),
      // and hidden entirely when every page is filed.
      if (groups.length === 0) return <div key="ungrouped">{nodes.map(renderNode)}</div>;
      if (nodes.length === 0) return null;
      return (
        <div key="ungrouped" className="page-group-section">
          <div className="page-group-head is-ungrouped">
            <span className="page-chevron-spacer" />
            <span className="page-group-name">Ungrouped</span>
            <span className="page-count">{count}</span>
          </div>
          {nodes.map(renderNode)}
        </div>
      );
    }
    const isCollapsed = group.collapsed === true;
    return (
      <div key={group.id} className="page-group-section">
        <div
          className="page-group-head"
          title="Page folder — organizational only; presentation order is unchanged. Double-click to rename."
          onDoubleClick={() => {
            setEditingGroupId(group.id);
            setGroupDraft(group.name);
          }}
        >
          <button
            className="icon-btn page-chevron"
            title={isCollapsed ? 'Expand folder' : 'Collapse folder'}
            aria-expanded={!isCollapsed}
            onClick={() => p.onTogglePageGroupCollapsed(group.id, !isCollapsed)}
          >
            {isCollapsed ? '▸' : '▾'}
          </button>
          <input
            type="color"
            className="page-group-color"
            value={/^#[0-9a-f]{6}$/i.test(group.color ?? '') ? group.color : '#7c5cff'}
            title="Folder color"
            aria-label={`Color for folder ${group.name}`}
            onChange={(e) => p.onSetPageGroupColor(group.id, e.target.value)}
            onClick={(e) => e.stopPropagation()}
          />
          {editingGroupId === group.id ? (
            <input
              className="page-group-rename"
              value={groupDraft}
              autoFocus
              aria-label="Folder name"
              onChange={(e) => setGroupDraft(e.target.value)}
              onBlur={() => commitGroupRename(group)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitGroupRename(group);
                else if (e.key === 'Escape') setEditingGroupId(null);
              }}
            />
          ) : (
            <span className="page-group-name">{group.name}</span>
          )}
          <span className="page-count" title="Pages in this folder">{count}</span>
          <button
            className="icon-btn danger page-group-delete"
            title={`Delete folder “${group.name}” (its pages become ungrouped, not deleted)`}
            onClick={() => p.onDeletePageGroup(group.id)}
          >
            ×
          </button>
        </div>
        {!isCollapsed && nodes.map(renderNode)}
        {!isCollapsed && nodes.length === 0 && (
          <p className="muted small page-group-empty">
            Empty — use 🗂 on a page row to file it here.
          </p>
        )}
      </div>
    );
  };

  return (
    <aside className="sidebar">
      <div className="brand">
        <Logo3D size={40} pauseOnHover label="Leklaro logo" />
        <div>
          <div className="brand-name">Leklaro</div>
          <div className="brand-sub">Ideas, unfolded</div>
        </div>
      </div>

      <label className="field-label" htmlFor="project-name">Project</label>
      <input
        id="project-name"
        className="text-input"
        value={p.project.name}
        onChange={(e) => p.onRenameProject(e.target.value)}
      />

      <CollapsibleSection
        id="sidebar.pages"
        title="Pages"
        badge={p.project.pages.length}
        actions={
          <>
            <button
              className="icon-btn"
              title="New page folder (groups pages in this list; presentation order unchanged)"
              onClick={p.onAddPageGroup}
            >
              🗂
            </button>
            <span className="page-menu-wrap is-add-wrap" ref={addMenuRef}>
              <button
                className="icon-btn"
                data-dismiss-toggle
                aria-haspopup="menu"
                aria-expanded={addMenuOpen}
                title="Add top-level page…"
                onClick={() => setAddMenuOpen((open) => !open)}
              >
                ＋
              </button>
              {addMenuOpen && (
                <span className="page-menu is-add-menu" role="menu">
                  <button
                    className="export-menu-item"
                    onClick={() => {
                      setAddMenuOpen(false);
                      p.onAddPage('canvas');
                    }}
                  >
                    ▤ Canvas page
                  </button>
                  <button
                    className="export-menu-item"
                    onClick={() => {
                      setAddMenuOpen(false);
                      p.onAddPage('document');
                    }}
                  >
                    📝 Note page (Markdown)
                  </button>
                </span>
              )}
            </span>
          </>
        }
      >
        <div className="page-list">{buildSidebarSections(p.project).map(renderSection)}</div>
        <p className="muted small page-tree-hint">
          ＋ on a page adds a canvas page nested inside it; ＋ above adds a canvas
          or 📝 note page. 🗂 folders organize this list only — nesting (⤵) and
          presentation order are independent. Link a container to a nested page
          in the inspector to make a portal; double-click it to dive in.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="sidebar.palette" title="Add object">
      <div className="palette">
        {PALETTE.map((item) => (
          <button
            key={item.label}
            className="palette-btn"
            disabled={onDocumentPage}
            title={onDocumentPage ? 'Note pages hold Markdown, not objects — switch to a canvas page to add objects' : undefined}
            onClick={() => p.onAddObject(item.type, item.shape)}
          >
            <span className="palette-icon">{item.icon}</span>
            {item.label}
          </button>
        ))}
        <button
          className="palette-btn"
          disabled={onDocumentPage}
          title={onDocumentPage ? 'Note pages hold Markdown, not objects' : '🎨 Customization — build a cycle, flow, pyramid, toggles… as one object'}
          onClick={() => p.onOpenCustomization()}
        >
          <span className="palette-icon">🎨</span>
          Structure…
        </button>
      </div>
      {onDocumentPage && (
        <p className="muted small">
          📝 This is a note page — it holds Markdown, not objects. Switch to a
          canvas page to add objects.
        </p>
      )}
      </CollapsibleSection>

      {(p.pluginTools.length > 0 || p.pluginObjectTypes.length > 0) && (
        <CollapsibleSection
          id="sidebar.plugins"
          title="🧩 Plugin tools"
          badge={p.pluginTools.length + p.pluginObjectTypes.length}
          actions={
            <button className="icon-btn" title="Manage plugins" onClick={p.onOpenPlugins}>⚙</button>
          }
        >
          <div className="palette">
            {p.pluginTools.map((tool) => (
              <button
                key={`${tool.pluginId}:${tool.id}`}
                className="palette-btn plugin-tool-btn"
                disabled={onDocumentPage}
                title={
                  onDocumentPage
                    ? 'Note pages hold Markdown, not objects'
                    : `${tool.title} — from ${p.pluginNames[tool.pluginId] ?? tool.pluginId}`
                }
                onClick={() => p.onPluginTool(tool)}
              >
                <span className="palette-icon">{tool.icon}</span>
                {tool.title}
              </button>
            ))}
            {p.pluginObjectTypes.map((type) => (
              <button
                key={`${type.pluginId}:${type.id}`}
                className="palette-btn plugin-type-btn"
                disabled={onDocumentPage}
                title={
                  onDocumentPage
                    ? 'Note pages hold Markdown, not objects'
                    : `Add ${type.title} — from ${p.pluginNames[type.pluginId] ?? type.pluginId}`
                }
                onClick={() => p.onAddPluginObject(type)}
              >
                <span className="palette-icon">{type.icon}</span>
                {type.title}
              </button>
            ))}
          </div>
        </CollapsibleSection>
      )}

      <div className="sidebar-foot">
        Everything is an object.
        <br />
        Drag background to pan · wheel/pinch zoom · Shift+wheel pan.
        <br />
        Shift+click or long-press multi-select · Shift+drag marquee.
        <br />
        [ / ] hide panels · drag panel headers to dock/float · Ctrl+K commands.
        <br />
        Ctrl+G group · double-click group/note/portal.
        <br />
        Alt+← back · breadcrumbs climb out of nested pages.
        <br />
        Nothing selected → page background &amp; folder settings.
      </div>
    </aside>
  );
}
