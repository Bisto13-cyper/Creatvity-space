import { useState } from 'react';
import { CollapsibleSection } from './CollapsibleSection';
import type { ObjectType, Project } from '../core/types';
import { buildPageTree, MAX_PAGE_DEPTH, type PageNode } from '../core/pages';
import type { PluginObjectTypeRegistration, PluginToolRegistration } from '../core/plugins';

interface Props {
  project: Project;
  onRenameProject: (name: string) => void;
  onSelectPage: (pageId: string) => void;
  onAddPage: () => void;
  /** Create a page nested inside the given parent page. */
  onAddNestedPage: (parentPageId: string) => void;
  /** Move a page one level out (to its grandparent / top level). */
  onOutdentPage: (pageId: string) => void;
  /** Nest a page under its previous sibling. */
  onIndentPage: (pageId: string) => void;
  onRenamePage: (pageId: string, name: string) => void;
  onDeletePage: (pageId: string) => void;
  onAddObject: (type: ObjectType, shape?: 'rect' | 'circle') => void;
  /** Enabled plugins' tools + custom object types (Phase 7). */
  pluginTools: PluginToolRegistration[];
  pluginObjectTypes: PluginObjectTypeRegistration[];
  pluginNames: Record<string, string>;
  onPluginTool: (tool: PluginToolRegistration) => void;
  onAddPluginObject: (type: PluginObjectTypeRegistration) => void;
  onOpenPlugins: () => void;
}

const PALETTE: Array<{ label: string; icon: string; type: ObjectType; shape?: 'rect' | 'circle' }> = [
  { label: 'Text', icon: 'T', type: 'text' },
  { label: 'Block', icon: '▭', type: 'shape', shape: 'rect' },
  { label: 'Circle', icon: '●', type: 'shape', shape: 'circle' },
  { label: 'Note', icon: '🗒', type: 'note' },
  { label: 'Image', icon: '🖼', type: 'image' },
  { label: 'Container', icon: '▦', type: 'container' },
];

export function Sidebar(p: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggleCollapsed = (id: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderNode = (node: PageNode): React.ReactNode => {
    const { page, depth, children } = node;
    const isCollapsed = collapsed.has(page.id);
    return (
      <div key={page.id}>
        <div
          className={`page-row ${page.id === p.project.activePageId ? 'is-active' : ''}`}
          style={{ paddingLeft: 6 + (depth - 1) * 16 }}
          onClick={() => p.onSelectPage(page.id)}
          title={depth > 1 ? `Nested page (level ${depth})` : undefined}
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
          <span className="page-icon">{depth > 1 ? '⤵' : '▤'}</span>
          <input
            className="page-name"
            value={page.name}
            aria-label="Page name"
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => p.onRenamePage(page.id, e.target.value)}
          />
          <span className="page-count">{page.objects.length}</span>
          <span className="page-actions">
            <button
              className="icon-btn"
              title={
                depth >= MAX_PAGE_DEPTH
                  ? `Max nesting depth (${MAX_PAGE_DEPTH}) reached`
                  : 'Add nested page inside this page'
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

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">◆</div>
        <div>
          <div className="brand-name">Visual Explanation</div>
          <div className="brand-sub">Studio · nested workspaces</div>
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
          <button className="icon-btn" title="Add top-level page" onClick={p.onAddPage}>＋</button>
        }
      >
        <div className="page-list">{buildPageTree(p.project.pages).map(renderNode)}</div>
        <p className="muted small page-tree-hint">
          ＋ on a page adds a page nested inside it. Link a container to a nested
          page in the inspector to make a ⤵ portal; double-click it to dive in.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="sidebar.palette" title="Add object">
      <div className="palette">
        {PALETTE.map((item) => (
          <button
            key={item.label}
            className="palette-btn"
            onClick={() => p.onAddObject(item.type, item.shape)}
          >
            <span className="palette-icon">{item.icon}</span>
            {item.label}
          </button>
        ))}
      </div>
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
                title={`${tool.title} — from ${p.pluginNames[tool.pluginId] ?? tool.pluginId}`}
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
                title={`Add ${type.title} — from ${p.pluginNames[type.pluginId] ?? type.pluginId}`}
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
        Drag background to pan · scroll to zoom.
        <br />
        Shift+click multi-select · Shift+drag marquee.
        <br />
        Ctrl+G group · double-click group/note/portal.
        <br />
        Alt+← back · breadcrumbs climb out of nested pages.
      </div>
    </aside>
  );
}
