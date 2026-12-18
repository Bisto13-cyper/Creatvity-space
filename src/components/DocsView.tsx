import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DOCS_ARTICLES,
  DOCS_CATEGORIES,
  docsArticleById,
  docsByCategory,
  docsNeighbors,
  searchDocs,
  type DocsArticle,
  type DocsDemoKind,
  type TryItActionId,
} from '../docs/content';
import { StructureView } from './StructureView';
import { Logo3D } from './Logo3D';
import { STRUCTURE_KINDS, STRUCTURE_META, defaultStructure } from '../core/structures';
import { sampleStaggerReveal, staggerTotalMs } from '../core/structureReveal';
import type { StructureConfig } from '../core/types';

interface Props {
  initialArticleId: string;
  onClose: () => void;
  onTryIt: (action: TryItActionId) => void;
}

/* ---------- live demos (real renderers, not pictures) ---------- */

function StructuresDemo() {
  const [kind, setKind] = useState<(typeof STRUCTURE_KINDS)[number]>('cycle');
  const config = useMemo(() => defaultStructure(kind), [kind]);
  return (
    <div className="docs-demo">
      <div className="docs-demo-tabs" role="tablist" aria-label="Structure kinds">
        {STRUCTURE_KINDS.map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={k === kind}
            className={`docs-chip ${k === kind ? 'is-active' : ''}`}
            onClick={() => setKind(k)}
          >
            {STRUCTURE_META[k].icon} {STRUCTURE_META[k].label}
          </button>
        ))}
      </div>
      <p className="docs-demo-caption">{STRUCTURE_META[kind].description}</p>
      <div className="docs-demo-stage is-structure">
        <StructureView config={config} preview interactiveToggles />
      </div>
    </div>
  );
}

function TogglesDemo() {
  const config = useMemo<StructureConfig>(() => ({
    kind: 'toggles',
    title: 'Explore — click a title',
    items: [
      { id: 'd1', label: '💡 Explanation', contentType: 'explanation', content: 'A big block of explanation lives under the title. In presentation it expands in place and never advances the story.' },
      { id: 'd2', label: '📝 Markdown', contentType: 'markdown', content: '**Bold**, lists and `code` render safely:\n\n- one\n- two\n- [ ] a task' },
      { id: 'd3', label: '➡️ Workflow', contentType: 'workflow', steps: ['Ask', 'Build', 'Present'] },
    ],
    options: { accent: '#7c5cff', showTitle: true },
  }), []);
  return (
    <div className="docs-demo">
      <div className="docs-demo-stage is-toggles">
        <StructureView config={config} preview interactiveToggles />
      </div>
      <p className="docs-demo-caption">Live demo — click the titles. A fourth content type, page link, jumps to another page.</p>
    </div>
  );
}

const PRESET_DEMO = ['fade-in', 'slide-in', 'pop', 'pulse', 'float', 'spin'] as const;

function AnimationDemo() {
  const [preset, setPreset] = useState<(typeof PRESET_DEMO)[number]>('pop');
  const [nonce, setNonce] = useState(0);
  return (
    <div className="docs-demo">
      <div className="docs-demo-tabs">
        {PRESET_DEMO.map((p) => (
          <button
            key={p}
            className={`docs-chip ${p === preset ? 'is-active' : ''}`}
            onClick={() => { setPreset(p); setNonce((n) => n + 1); }}
          >
            {p}
          </button>
        ))}
        <button className="docs-chip" onClick={() => setNonce((n) => n + 1)}>↺ Replay</button>
      </div>
      <div className="docs-demo-stage is-anim">
        <div key={nonce} className={`docs-anim-box docs-anim-${preset}`}>✨ {preset}</div>
      </div>
    </div>
  );
}

const BG_DEMO: { label: string; style: React.CSSProperties }[] = [
  { label: 'Classic dots', style: { background: '#14161f radial-gradient(circle, #2a2e45 1.2px, transparent 1.3px)', backgroundSize: '22px 22px' } },
  { label: 'Indigo gradient', style: { background: 'linear-gradient(135deg, #1b1e3a, #3b2a6b)' } },
  { label: 'Grid blueprint', style: { background: '#10203a linear-gradient(#24406b 1px, transparent 1px), #10203a linear-gradient(90deg, #24406b 1px, transparent 1px)', backgroundSize: '26px 26px' } },
  { label: 'Vertical lines', style: { background: '#07182e linear-gradient(90deg, rgba(34,211,238,.28) 1px, transparent 1px)', backgroundSize: '26px 26px' } },
  { label: 'Warm lines', style: { background: 'repeating-linear-gradient(0deg, #241a16 0 23px, #3a2a20 23px 24px)' } },
  { label: 'Plain deep', style: { background: '#0b2e2a' } },
];

function BackgroundsDemo() {
  const [i, setI] = useState(1);
  return (
    <div className="docs-demo">
      <div className="docs-demo-tabs">
        {BG_DEMO.map((b, idx) => (
          <button key={b.label} className={`docs-chip ${idx === i ? 'is-active' : ''}`} onClick={() => setI(idx)}>
            {b.label}
          </button>
        ))}
      </div>
      <div className="docs-demo-stage is-bg" style={BG_DEMO[i].style}>
        <div className="docs-bg-card">Your explanation, designed</div>
      </div>
      <p className="docs-demo-caption">Click empty canvas → Page settings to apply color, pattern, and gradient to a real page.</p>
    </div>
  );
}

function Logo3dDemo() {
  return (
    <div className="docs-demo">
      <div className="docs-demo-stage is-logo3d">
        <Logo3D size={148} label="Leklaro 3D logo" />
      </div>
      <p className="docs-demo-caption">The real CSS-3D mark — nested folded planes, glowing core, orbiting dots. In presentation it floats over the slide and drags anywhere.</p>
    </div>
  );
}

function RevealDemo() {
  const config = useMemo(() => defaultStructure('cycle'), []);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const raf = useRef<number>(0);
  const play = () => {
    cancelAnimationFrame(raf.current);
    const total = staggerTotalMs(config) + 200;
    const start = performance.now();
    const tick = (now: number) => {
      const t = now - start;
      setElapsed(Math.min(t, total));
      if (t < total) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const progress = elapsed === null ? undefined : sampleStaggerReveal(config, elapsed);
  return (
    <div className="docs-demo">
      <div className="docs-demo-tabs">
        <button className="docs-chip is-active" onClick={play}>▶ Play stagger reveal</button>
        <button className="docs-chip" onClick={() => setElapsed(null)}>Show all</button>
      </div>
      <div className="docs-demo-stage is-structure">
        <StructureView config={config} preview revealProgress={progress} />
      </div>
      <p className="docs-demo-caption">Stagger mode in presentation; click-steps mode reveals one item per Next press instead.</p>
    </div>
  );
}

function DocsDemo({ kind }: { kind: DocsDemoKind }) {
  switch (kind) {
    case 'structures': return <StructuresDemo />;
    case 'toggles': return <TogglesDemo />;
    case 'animation': return <AnimationDemo />;
    case 'backgrounds': return <BackgroundsDemo />;
    case 'reveal': return <RevealDemo />;
    case 'logo3d': return <Logo3dDemo />;
  }
}

/* ---------- article rendering ---------- */

function ArticleBody({ article, onTryIt, onOpenArticle }: {
  article: DocsArticle;
  onTryIt: (a: TryItActionId) => void;
  onOpenArticle: (id: string) => void;
}) {
  const related = (article.related ?? [])
    .map((id) => docsArticleById(id))
    .filter((x): x is DocsArticle => !!x);
  return (
    <article className="docs-article">
      <h2>{article.icon ? `${article.icon} ` : ''}{article.title}</h2>
      <p className="docs-summary">{article.summary}</p>
      {article.demo && <DocsDemo kind={article.demo} />}
      <h3>How to use it</h3>
      <ol className="docs-steps">
        {article.steps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      <h3>Example</h3>
      <p>{article.example}</p>
      {article.code && <pre className="docs-code">{article.code}</pre>}
      {article.table && (
        <table className="docs-table">
          <thead><tr>{article.table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {article.table.rows.map((row, i) => (
              <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      )}
      {article.tips && article.tips.length > 0 && (
        <>
          <h3>Tips & limits</h3>
          <ul className="docs-tips">
            {article.tips.map((t, i) => <li key={i}>{t}</li>)}
          </ul>
        </>
      )}
      {article.tryIt && (
        <button className="btn docs-tryit" onClick={() => onTryIt(article.tryIt!.action)}>
          ▶ Try it: {article.tryIt.label}
        </button>
      )}
      {related.length > 0 && (
        <div className="docs-related">
          <span>Related:</span>
          {related.map((r) => (
            <button key={r.id} className="docs-chip" onClick={() => onOpenArticle(r.id)}>
              {r.icon} {r.title}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

/* ---------- docs overlay ---------- */

export function DocsView({ initialArticleId, onClose, onTryIt }: Props) {
  const [articleId, setArticleId] = useState(initialArticleId);
  const [query, setQuery] = useState('');
  const [navOpen, setNavOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const article = docsArticleById(articleId) ?? DOCS_ARTICLES[0];
  const results = useMemo(() => searchDocs(query), [query]);
  const searching = query.trim().length > 0;
  const { prev, next } = docsNeighbors(article.id);
  const category = DOCS_CATEGORIES.find((c) => c.id === article.category);

  const openArticle = (id: string) => {
    setArticleId(id);
    setNavOpen(false);
    contentRef.current?.scrollTo({ top: 0 });
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === '/' && document.activeElement !== searchRef.current) {
        const el = document.activeElement;
        const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
          || (el instanceof HTMLElement && el.isContentEditable);
        if (!typing) {
          e.preventDefault();
          searchRef.current?.focus();
        }
      }
    };
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, [onClose]);

  return (
    <div className="docs-overlay" role="dialog" aria-modal="true" aria-label="Documentation">
      <header className="docs-header">
        <button
          className="btn docs-nav-toggle"
          aria-expanded={navOpen}
          aria-label="Toggle docs navigation"
          onClick={() => setNavOpen((v) => !v)}
        >
          ☰
        </button>
        <div className="docs-title docs-brand"><Logo3D size={30} pauseOnHover /> Leklaro 📖 Docs</div>
        <input
          ref={searchRef}
          className="docs-search"
          type="search"
          placeholder="Search docs…  ( / )  try “pinch”, “toggle”, “mcp”"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search documentation"
        />
        <span className="docs-count">{DOCS_ARTICLES.length} articles</span>
        <button className="btn" onClick={onClose} title="Close docs (Esc)">✕ Close</button>
      </header>
      <div className="docs-body">
        <nav className={`docs-nav ${navOpen ? 'is-open' : ''}`} aria-label="Documentation categories">
          {searching ? (
            <div className="docs-nav-group">
              <div className="docs-nav-cat">🔍 {results.length} result{results.length === 1 ? '' : 's'}</div>
              {results.length === 0 && <p className="docs-nav-empty">No articles match “{query}”. Try fewer words.</p>}
              {results.map((r) => (
                <button
                  key={r.id}
                  className={`docs-nav-item ${r.id === article.id ? 'is-active' : ''}`}
                  onClick={() => openArticle(r.id)}
                >
                  {r.icon} {r.title}
                </button>
              ))}
            </div>
          ) : (
            DOCS_CATEGORIES.map((cat) => {
              const items = docsByCategory(cat.id);
              return (
                <div key={cat.id} className="docs-nav-group">
                  <div className="docs-nav-cat" title={cat.blurb}>
                    {cat.icon} {cat.title} <span className="docs-nav-count">{items.length}</span>
                  </div>
                  {items.map((item) => (
                    <button
                      key={item.id}
                      className={`docs-nav-item ${item.id === article.id ? 'is-active' : ''}`}
                      onClick={() => openArticle(item.id)}
                    >
                      {item.icon} {item.title}
                    </button>
                  ))}
                </div>
              );
            })
          )}
        </nav>
        <div className="docs-content" ref={contentRef}>
          {category && (
            <div className="docs-breadcrumb">{category.icon} {category.title} · {category.blurb}</div>
          )}
          <ArticleBody article={article} onTryIt={onTryIt} onOpenArticle={openArticle} />
          <footer className="docs-footer">
            {prev ? (
              <button className="btn" onClick={() => openArticle(prev.id)}>← {prev.title}</button>
            ) : <span />}
            {next ? (
              <button className="btn" onClick={() => openArticle(next.id)}>{next.title} →</button>
            ) : <span />}
          </footer>
        </div>
      </div>
    </div>
  );
}
