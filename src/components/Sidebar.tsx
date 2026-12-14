import type { ObjectType, Project } from '../core/types';

interface Props {
  project: Project;
  onRenameProject: (name: string) => void;
  onSelectPage: (pageId: string) => void;
  onAddPage: () => void;
  onRenamePage: (pageId: string, name: string) => void;
  onDeletePage: (pageId: string) => void;
  onAddObject: (type: ObjectType, shape?: 'rect' | 'circle') => void;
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
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">◆</div>
        <div>
          <div className="brand-name">Visual Explanation</div>
          <div className="brand-sub">Studio · Phase 2 workspace</div>
        </div>
      </div>

      <label className="field-label" htmlFor="project-name">Project</label>
      <input
        id="project-name"
        className="text-input"
        value={p.project.name}
        onChange={(e) => p.onRenameProject(e.target.value)}
      />

      <div className="section-head">
        <span>Pages</span>
        <button className="icon-btn" title="Add page" onClick={p.onAddPage}>＋</button>
      </div>
      <div className="page-list">
        {p.project.pages.map((page) => (
          <div
            key={page.id}
            className={`page-row ${page.id === p.project.activePageId ? 'is-active' : ''}`}
            onClick={() => p.onSelectPage(page.id)}
          >
            <span className="page-icon">▤</span>
            <input
              className="page-name"
              value={page.name}
              aria-label="Page name"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => p.onRenamePage(page.id, e.target.value)}
            />
            <span className="page-count">{page.objects.length}</span>
            {p.project.pages.length > 1 && (
              <button
                className="icon-btn danger"
                title="Delete page"
                onClick={(e) => {
                  e.stopPropagation();
                  p.onDeletePage(page.id);
                }}
              >
                ×
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="section-head"><span>Add object</span></div>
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

      <div className="sidebar-foot">
        Everything is an object.
        <br />
        Drag background to pan · scroll to zoom.
        <br />
        Shift+click multi-select · Shift+drag marquee.
        <br />
        Ctrl+G group · double-click a group to enter it.
        <br />
        P or ✏️ Draw to sketch · notes speak Markdown.
      </div>
    </aside>
  );
}
