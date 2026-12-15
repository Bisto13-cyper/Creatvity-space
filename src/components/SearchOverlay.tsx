import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Project } from '../core/types';
import { highlightSegments, queryTerms, searchProject, type SearchResult } from '../core/search';
import { ApiError, type LibrarySearchMatch, type LibrarySearchResult } from '../core/api';
import {
  RECENT_COMMANDS_KEY,
  parseRecentCommands,
  pushRecentCommand,
  rankCommands,
  recentCommandList,
  type Command,
} from '../core/commands';

interface Props {
  project: Project;
  /** null = not checked yet; false = backend offline. */
  backendOnline: boolean | null;
  onClose: () => void;
  onJump: (result: SearchResult) => void;
  searchLibrary: (query: string) => Promise<LibrarySearchResult[]>;
  onLibraryJump: (projectId: string, match: LibrarySearchMatch) => void;
  /** Command-palette registry (core/commands.ts), wired in App. */
  commands?: Command[];
  /** Prefill, e.g. '>' from the toolbar Commands button (touch users). */
  initialQuery?: string;
}

type Scope = 'project' | 'library';

const KIND_LABEL: Record<SearchResult['kind'], string> = {
  object: 'Object',
  page: 'Page',
  step: 'Step',
  connection: 'Connection',
  group: 'Group',
};

function Segments({ text, terms }: { text: string; terms: string[] }) {
  return (
    <>
      {highlightSegments(text, terms).map((seg, i) =>
        seg.match ? <mark key={i}>{seg.text}</mark> : <span key={i}>{seg.text}</span>,
      )}
    </>
  );
}

/**
 * Command-palette search (Ctrl/Cmd+K). Two scopes: this project (local,
 * instant, works offline) and the backend library. Snippets highlight via
 * React text nodes only — content markup is never interpreted.
 */
export function SearchOverlay(p: Props) {
  const [query, setQuery] = useState(p.initialQuery ?? '');
  const [scope, setScope] = useState<Scope>('project');
  const [active, setActive] = useState(0);
  const [libraryResults, setLibraryResults] = useState<LibrarySearchResult[] | null>(null);
  const [libraryState, setLibraryState] = useState<'idle' | 'loading' | 'error'>('idle');
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const terms = useMemo(() => queryTerms(query), [query]);
  const projectResults = useMemo(
    () => (scope === 'project' ? searchProject(p.project, query) : []),
    [scope, p.project, query],
  );

  /* ----- command palette: '>' prefix = commands only; otherwise matching
     commands appear as a section above project search results. ----- */
  const commandMode = query.trimStart().startsWith('>');
  const commandQuery = commandMode ? query.trimStart().slice(1).trim() : query.trim();
  const [recents, setRecents] = useState<string[]>(() => {
    try { return parseRecentCommands(localStorage.getItem(RECENT_COMMANDS_KEY)); }
    catch { return []; }
  });
  const recentCommands = useMemo(
    () => recentCommandList(recents, p.commands ?? []),
    [recents, p.commands],
  );
  const commandResults = useMemo(() => {
    const all = p.commands ?? [];
    if (commandMode && !commandQuery) {
      const recentIds = new Set(recentCommands.map((c) => c.id));
      return [...recentCommands, ...all.filter((c) => !recentIds.has(c.id))];
    }
    if (!commandQuery) return [];
    return rankCommands(commandQuery, all, commandMode ? 40 : 6);
  }, [p.commands, commandMode, commandQuery, recentCommands]);
  const showCommands = (scope === 'project' || commandMode) && commandResults.length > 0;

  /** Flattened library matches for keyboard navigation. */
  const libraryFlat = useMemo(
    () =>
      (libraryResults ?? []).flatMap((r) =>
        r.matches.length > 0
          ? r.matches.map((m) => ({ result: r, match: m }))
          : [
              {
                result: r,
                match: {
                  pageId: null,
                  pageName: null,
                  objectId: null,
                  kind: 'page' as const,
                  snippet: 'Project name match',
                },
              },
            ],
      ),
    [libraryResults],
  );

  const flatCount = commandMode ? commandResults.length : scope === 'project' ? (showCommands ? commandResults.length : 0) + projectResults.length : libraryFlat.length;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => setActive(0), [query, scope]);

  // Library search: debounced; local search above is instant.
  useEffect(() => {
    if (scope !== 'library') return;
    if (terms.length === 0 || p.backendOnline === false) {
      setLibraryResults(null);
      setLibraryState('idle');
      return;
    }
    setLibraryState('loading');
    let cancelled = false;
    const timer = window.setTimeout(() => {
      p.searchLibrary(query.trim())
        .then((results) => {
          if (cancelled) return;
          setLibraryResults(results);
          setLibraryState('idle');
        })
        .catch((err) => {
          if (cancelled) return;
          setLibraryResults(null);
          setLibraryState('error');
          if (err instanceof ApiError && err.isOffline) setLibraryState('error');
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, query, p.backendOnline]);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-search-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const runCommand = (command: Command) => {
    if (command.disabledReason) return;
    const next = pushRecentCommand(recents, command.id);
    setRecents(next);
    try { localStorage.setItem(RECENT_COMMANDS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    p.onClose();
    command.run();
  };

  const choose = (index: number) => {
    if (commandMode || scope === 'project') {
      if (showCommands && index < commandResults.length) {
        runCommand(commandResults[index]);
        return;
      }
      const r = projectResults[index - (showCommands ? commandResults.length : 0)];
      if (r) p.onJump(r);
    } else {
      const item = libraryFlat[index];
      if (item) p.onLibraryJump(item.result.projectId, item.match);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(flatCount - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      p.onClose();
    }
  };

  // Group project results by page, preserving ranked order within the page
  // and first-appearance order of pages. Flat index drives keyboard nav.
  const projectSections = useMemo(() => {
    const sections: { pageId: string; pageName: string; items: { r: SearchResult; index: number }[] }[] = [];
    projectResults.forEach((r, index) => {
      let section = sections.find((s) => s.pageId === r.pageId);
      if (!section) {
        section = { pageId: r.pageId, pageName: r.pagePath, items: [] };
        sections.push(section);
      }
      section.items.push({ r, index });
    });
    return sections;
  }, [projectResults]);

  return (
    <div className="modal-backdrop search-backdrop" onClick={p.onClose}>
      <div
        className="modal search-modal"
        role="dialog"
        aria-label="Search"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="search-input-row">
          <span aria-hidden>🔍</span>
          <input
            ref={inputRef}
            className="search-input"
            type="text"
            value={query}
            placeholder="Search objects, notes, pages…  ·  > for commands"
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>esc</kbd>
        </div>
        <div className="search-scope" role="tablist" aria-label="Search scope">
          <button
            className={`btn ${scope === 'project' ? 'is-active' : ''}`}
            onClick={() => setScope('project')}
          >
            In this project
          </button>
          <button
            className={`btn ${scope === 'library' ? 'is-active' : ''}`}
            onClick={() => setScope('library')}
          >
            In library{p.backendOnline === false ? ' (offline)' : ''}
          </button>
          <span className="search-count">
            {commandMode
              ? commandQuery
                ? `${commandResults.length} command${commandResults.length === 1 ? '' : 's'}`
                : 'Commands — recent first'
              : terms.length === 0
              ? 'Type to search — multiple words must all match · > commands'
              : scope === 'project'
                ? `${projectResults.length} result${projectResults.length === 1 ? '' : 's'}`
                : libraryState === 'loading'
                  ? 'Searching library…'
                  : libraryResults
                    ? `${libraryResults.length} project${libraryResults.length === 1 ? '' : 's'}`
                    : ''}
          </span>
        </div>

        <div className="search-results" ref={listRef}>
          {showCommands && (
            <div className="search-section">
              <div className="search-section-title">
                ⌘ {commandMode && !commandQuery && recentCommands.length > 0 ? 'Recent & all commands' : 'Commands'}
              </div>
              {commandResults.map((command, index) => (
                <button
                  key={command.id}
                  data-search-index={index}
                  data-command-id={command.id}
                  aria-disabled={!!command.disabledReason}
                  className={`search-result ${index === active ? 'is-active' : ''} ${command.disabledReason ? 'is-disabled' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(index)}
                >
                  <span className="search-result-icon" aria-hidden>{command.icon ?? '⌘'}</span>
                  <span className="search-result-main">
                    <span className="search-result-title">
                      {command.title}
                      {commandMode && !commandQuery && index < recentCommands.length && (
                        <span className="search-badge">recent</span>
                      )}
                    </span>
                    {command.disabledReason && (
                      <span className="search-result-snippet">{command.disabledReason}</span>
                    )}
                  </span>
                  {command.shortcut && <kbd className="command-shortcut">{command.shortcut}</kbd>}
                </button>
              ))}
            </div>
          )}
          {commandMode && commandResults.length === 0 && (
            <p className="search-empty">No commands match “{commandQuery}”.</p>
          )}
          {scope === 'project' && !commandMode && terms.length > 0 && projectResults.length === 0 && !showCommands && (
            <p className="search-empty">No matches in this project for “{query.trim()}”.</p>
          )}
          {scope === 'project' && !commandMode &&
            projectSections.map((section) => (
              <div key={section.pageId} className="search-section">
                <div className="search-section-title">📄 {section.pageName}</div>
                {section.items.map(({ r, index }) => (
                  <button
                    key={`${r.kind}-${r.objectId ?? r.stepId ?? r.connectionId ?? r.groupId ?? r.pageId}-${index}`}
                    data-search-index={index + (showCommands ? commandResults.length : 0)}
                    className={`search-result ${index + (showCommands ? commandResults.length : 0) === active ? 'is-active' : ''}`}
                    onMouseEnter={() => setActive(index + (showCommands ? commandResults.length : 0))}
                    onClick={() => choose(index + (showCommands ? commandResults.length : 0))}
                  >
                    <span className="search-result-icon" aria-hidden>{r.icon}</span>
                    <span className="search-result-main">
                      <span className="search-result-title">
                        <Segments text={r.title} terms={terms} />
                        {r.hidden && <span className="search-badge">hidden 👁</span>}
                        {r.locked && <span className="search-badge">locked 🔒</span>}
                      </span>
                      <span className="search-result-snippet">
                        {r.snippet.map((seg, i) =>
                          seg.match ? <mark key={i}>{seg.text}</mark> : <span key={i}>{seg.text}</span>,
                        )}
                      </span>
                    </span>
                    <span className="search-result-kind">
                      {KIND_LABEL[r.kind]}
                      {r.objectType ? ` · ${r.objectType}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            ))}

          {scope === 'library' && !commandMode && p.backendOnline === false && (
            <p className="search-empty">
              ⚠ Backend offline — library search needs the local backend running.
              “In this project” search works offline.
            </p>
          )}
          {scope === 'library' && !commandMode && p.backendOnline !== false && libraryState === 'error' && (
            <p className="search-empty">Library search failed — is the backend still running?</p>
          )}
          {scope === 'library' && !commandMode &&
            p.backendOnline !== false &&
            terms.length > 0 &&
            libraryState !== 'loading' &&
            libraryResults !== null &&
            libraryResults.length === 0 && (
              <p className="search-empty">No library projects match “{query.trim()}”.</p>
            )}
          {scope === 'library' && !commandMode &&
            (libraryResults ?? []).map((result) => (
              <div key={result.projectId} className="search-section">
                <div className="search-section-title">
                  📚 {result.projectName}
                  {result.projectId === p.project.id && <span className="search-badge">open</span>}
                </div>
                {libraryFlat
                  .map((item, index) => ({ item, index }))
                  .filter(({ item }) => item.result.projectId === result.projectId)
                  .map(({ item, index }) => (
                    <button
                      key={index}
                      data-search-index={index}
                      className={`search-result ${index === active ? 'is-active' : ''}`}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(index)}
                    >
                      <span className="search-result-icon" aria-hidden>
                        {item.match.kind === 'object' ? '▭' : item.match.kind === 'step' ? '🎬' : item.match.kind === 'connection' ? '↗' : item.match.kind === 'group' ? '⧉' : '📄'}
                      </span>
                      <span className="search-result-main">
                        <span className="search-result-title">
                          {item.match.pagePath ?? item.match.pageName ?? result.projectName}
                        </span>
                        <span className="search-result-snippet">
                          <Segments text={item.match.snippet} terms={terms} />
                        </span>
                      </span>
                      <span className="search-result-kind">{item.match.kind}</span>
                    </button>
                  ))}
              </div>
            ))}
        </div>
        <div className="search-footer">↑↓ navigate · Enter {commandMode ? 'run' : 'jump / run'} · &gt; commands · Esc close</div>
      </div>
    </div>
  );
}
