import { useEffect, useRef } from 'react';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import {
  history,
  historyKeymap,
  defaultKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  bracketMatching,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  defaultHighlightStyle,
} from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { javascript } from '@codemirror/lang-javascript';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { oneDark } from '@codemirror/theme-one-dark';
import type { CodeEditorProps } from './CodeEditor';
import { apiEditorExtensions } from './apiCompletion';

/**
 * CodeMirror 6 implementation, lazy-loaded via CodeEditor.tsx (separate
 * chunk). Modular imports only — no `codemirror` meta-package/basicSetup —
 * so we ship exactly: state/view/commands/language/search, JS + Markdown
 * grammars, bracket closing, studio/plugin API autocomplete + hover
 * docs (./apiCompletion, metadata in core/apiDocs), and One Dark.
 *
 * Controlled-value contract: the view owns the document while typing;
 * `onChange` fires per edit (the store coalesces commits by key, as it
 * did for the textarea). External value changes (target switch, example
 * insertion, undo, task-checkbox toggle) replace the document only when
 * they differ from the last value this editor emitted.
 */

/* Editor follows the app theme (data-theme on <html>): One Dark for the
   Leklaro/Dark themes, the default light highlight style for Light.
   Chrome colors come from the same CSS variables as the rest of the UI. */
const isLightTheme = () => document.documentElement.dataset.theme === 'light';

const appTheme = (dark: boolean) => EditorView.theme(
  {
    '&': {
      height: '100%',
      fontSize: '13px',
      backgroundColor: 'transparent',
      color: 'var(--code-text)',
    },
    '.cm-scroller': {
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      lineHeight: '1.55',
      overflow: 'auto',
    },
    '.cm-content': { padding: '10px 0', caretColor: 'var(--code-text)' },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      borderRight: '1px solid var(--border)',
      color: 'var(--code-muted)',
    },
    '.cm-activeLine': { backgroundColor: 'var(--accent-softer)' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--accent-softer)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-search': {
      backgroundColor: 'var(--panel-2)',
      color: 'var(--text)',
      fontSize: '12px',
    },
    '.cm-search input, .cm-search button': {
      backgroundColor: 'var(--panel)',
      color: 'var(--text)',
      border: '1px solid var(--border)',
      borderRadius: '6px',
    },
  },
  { dark },
);

const themeExtensions = () =>
  isLightTheme() ? [appTheme(false)] : [oneDark, appTheme(true)];

export function CmEditor(props: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const lastEmitted = useRef<string>(props.value);
  const onChangeRef = useRef(props.onChange);
  onChangeRef.current = props.onChange;
  const onRunRef = useRef(props.onRun);
  onRunRef.current = props.onRun;
  const readOnlyCompartment = useRef(new Compartment());
  const languageCompartment = useRef(new Compartment());
  const apiCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());

  // Create the view once; compartments handle language/readOnly changes.
  useEffect(() => {
    if (!hostRef.current) return;
    // Markdown grammar (which pulls HTML/CSS/JS sub-grammars) loads as its
    // own sub-chunk on demand; JavaScript is the primary editor language.
    const langExtension = (lang: CodeEditorProps['language']) =>
      lang === 'markdown' ? [] : javascript();
    const apiExtension = () =>
      props.language === 'javascript' && props.apiMode !== 'none'
        ? apiEditorExtensions(props.apiMode ?? 'studio', !!props.readOnly)
        : [];
    const state = EditorState.create({
      doc: props.value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        indentUnit.of('  '),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        search({ top: true }),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        languageCompartment.current.of(langExtension(props.language)),
        apiCompartment.current.of(apiExtension()),
        readOnlyCompartment.current.of([
          EditorState.readOnly.of(!!props.readOnly),
          EditorView.editable.of(!props.readOnly),
        ]),
        ...(props.placeholder ? [cmPlaceholder(props.placeholder)] : []),
        ...(props.maxLength
          ? [
              EditorState.transactionFilter.of((tr) =>
                tr.newDoc.length > props.maxLength! ? [] : tr,
              ),
            ]
          : []),
        Prec.highest(
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                if (!onRunRef.current) return false;
                onRunRef.current();
                return true;
              },
            },
          ]),
        ),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        themeCompartment.current.of(themeExtensions()),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const next = update.state.doc.toString();
          if (next === lastEmitted.current) return;
          lastEmitted.current = next;
          onChangeRef.current?.(next);
        }),
        EditorView.contentAttributes.of({ 'aria-label': props.ariaLabel }),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    // Live-switch with the app theme (⋯ More → Theme) without remounting,
    // so undo history and cursor survive the switch.
    const observer = new MutationObserver(() => {
      view.dispatch({
        effects: themeCompartment.current.reconfigure(themeExtensions()),
      });
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => {
      observer.disconnect();
      view.destroy();
      viewRef.current = null;
    };
    // Mount-only: value/language/readOnly sync via effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External value changes (example insert, target switch, undo, …).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (props.value === current || props.value === lastEmitted.current) {
      lastEmitted.current = props.value;
      return;
    }
    lastEmitted.current = props.value;
    const sel = view.state.selection.main;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: props.value },
      selection: {
        anchor: Math.min(sel.anchor, props.value.length),
        head: Math.min(sel.head, props.value.length),
      },
    });
  }, [props.value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (props.language === 'javascript') {
      view.dispatch({
        effects: languageCompartment.current.reconfigure(javascript()),
      });
      return;
    }
    let alive = true;
    import('@codemirror/lang-markdown')
      .then((mod) => {
        if (alive && viewRef.current) {
          viewRef.current.dispatch({
            effects: languageCompartment.current.reconfigure(mod.markdown()),
          });
        }
      })
      .catch(() => undefined); // plain-text editing still works
    return () => {
      alive = false;
    };
  }, [props.language]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.current.reconfigure([
        EditorState.readOnly.of(!!props.readOnly),
        EditorView.editable.of(!props.readOnly),
      ]),
    });
  }, [props.readOnly]);

  // API autocomplete/hover follows language + mode + readOnly.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: apiCompartment.current.reconfigure(
        props.language === 'javascript' && props.apiMode !== 'none'
          ? apiEditorExtensions(props.apiMode ?? 'studio', !!props.readOnly)
          : [],
      ),
    });
  }, [props.language, props.apiMode, props.readOnly]);

  return (
    <div
      ref={hostRef}
      id={props.id}
      className={`cm-editor-host ${props.className ?? ''}`}
    />
  );
}
