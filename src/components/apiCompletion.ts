import {
  autocompletion,
  completionKeymap,
  snippetCompletion,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { EditorView, hoverTooltip, keymap, type Tooltip } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import {
  API_SNIPPETS,
  analyzeCompletionContext,
  apiRoots,
  enumValues,
  literalProps,
  lookupApiPath,
  memberPathAt,
  type ApiMember,
  type ApiMode,
  type PropDoc,
} from '../core/apiDocs';

/**
 * CodeMirror wiring for studio/plugin API autocomplete + hover docs.
 * Lives in the lazy editor chunk (imported only by CmEditor); all API
 * metadata and context analysis are pure in core/apiDocs.ts.
 */

function infoNode(title: string, detail: string, info: string, example?: string): HTMLElement {
  const dom = document.createElement('div');
  dom.className = 'cm-api-info';
  const head = document.createElement('div');
  head.className = 'cm-api-info-head';
  head.textContent = detail ? `${title} ${detail}` : title;
  dom.appendChild(head);
  const body = document.createElement('div');
  body.textContent = info;
  dom.appendChild(body);
  if (example) {
    const code = document.createElement('code');
    code.className = 'cm-api-info-example';
    code.textContent = example;
    dom.appendChild(code);
  }
  return dom;
}

/** Insert `name.` and immediately reopen completion for its members. */
function applyNamespace(name: string): Completion['apply'] {
  return (view, _completion, from, to) => {
    view.dispatch({
      changes: { from, to, insert: `${name}.` },
      selection: { anchor: from + name.length + 1 },
      userEvent: 'input.complete',
    });
    startCompletion(view);
  };
}

function memberCompletion(member: ApiMember, path: string[], boost: number): Completion {
  const base: Completion = {
    label: member.name,
    type: member.kind,
    detail: member.detail,
    boost,
    info: () => infoNode([...path, member.name].join('.'), member.detail, member.info, member.example),
  };
  if (member.kind === 'namespace') {
    return { ...base, apply: applyNamespace(member.name) };
  }
  if (member.snippet) {
    return snippetCompletion(member.snippet, base);
  }
  return base;
}

function propCompletion(propDoc: PropDoc, boost: number): Completion {
  return snippetCompletion(propDoc.snippet, {
    label: propDoc.name,
    type: 'property',
    detail: propDoc.detail,
    boost,
    info: () => infoNode(propDoc.name, propDoc.detail, propDoc.info),
  });
}

export function apiCompletionSource(mode: ApiMode) {
  return (context: CompletionContext): CompletionResult | null => {
    const before = context.state.doc.sliceString(0, context.pos);
    const analyzed = analyzeCompletionContext(before, mode, context.explicit);
    if (!analyzed) return null;
    const from = context.pos - analyzed.prefix.length;

    switch (analyzed.kind) {
      case 'member': {
        const parent = lookupApiPath(analyzed.path, mode);
        if (!parent?.children?.length) return null;
        return {
          from,
          validFor: /^[\w$]*$/,
          options: parent.children.map((member, i) =>
            memberCompletion(member, analyzed.path, parent.children!.length - i),
          ),
        };
      }
      case 'root': {
        const roots: Completion[] = apiRoots(mode).map((root, i) => ({
          label: root.name,
          type: 'namespace',
          detail: root.detail,
          boost: 100 - i,
          apply: applyNamespace(root.name),
          info: () => infoNode(root.name, root.detail, root.info),
        }));
        const snippets: Completion[] = API_SNIPPETS.filter((s) => s.modes.includes(mode)).map(
          (s, i) =>
            snippetCompletion(s.template, {
              label: s.label,
              type: 'snippet',
              detail: s.detail,
              boost: 50 - i,
              info: () => infoNode(s.label, s.detail, s.info),
            }),
        );
        return { from, validFor: /^[\w$]*$/, options: [...roots, ...snippets] };
      }
      case 'literal': {
        const props = literalProps(analyzed.literal).filter((propDoc) => {
          if (analyzed.existingKeys.includes(propDoc.name)) return false;
          if (
            analyzed.typeValue &&
            propDoc.forTypes &&
            !propDoc.forTypes.includes(analyzed.typeValue)
          ) {
            return false;
          }
          return true;
        });
        if (!props.length) return null;
        return {
          from,
          validFor: /^[\w$]*$/,
          options: props.map((propDoc, i) => propCompletion(propDoc, props.length - i)),
        };
      }
      case 'enum': {
        const values = enumValues(analyzed.enumName, mode);
        return {
          from,
          validFor: /^[\w-]*$/,
          options: values.map((v, i) => ({
            label: v.value,
            type: 'enum',
            detail: v.detail,
            boost: values.length - i,
          })),
        };
      }
    }
  };
}

function apiHoverTooltip(mode: ApiMode): Extension {
  return hoverTooltip((view, pos): Tooltip | null => {
    const text = view.state.doc.toString();
    const path = memberPathAt(text, pos, mode);
    if (!path) return null;
    const member = lookupApiPath(path, mode);
    if (!member) return null;
    let start = pos;
    let end = pos;
    while (start > 0 && /[\w$]/.test(text[start - 1])) start--;
    while (end < text.length && /[\w$]/.test(text[end])) end++;
    if (start === end) return null;
    return {
      pos: start,
      end,
      above: true,
      create: () => ({
        dom: infoNode(path.join('.'), member.detail, member.info, member.example),
      }),
    };
  });
}

const apiTheme = EditorView.theme(
  {
    '.cm-tooltip.cm-tooltip-autocomplete': {
      backgroundColor: 'var(--panel-2)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      color: 'var(--text)',
      fontSize: '12.5px',
      boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
    },
    '.cm-tooltip-autocomplete ul li': { padding: '3px 8px' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
      backgroundColor: 'var(--accent, #4f6df5)',
      color: '#fff',
    },
    '.cm-completionDetail': { color: 'var(--muted, #9aa3c0)', fontStyle: 'normal', marginLeft: '8px' },
    '.cm-tooltip-autocomplete ul li[aria-selected] .cm-completionDetail': { color: '#dbe2ff' },
    '.cm-tooltip.cm-completionInfo': {
      backgroundColor: 'var(--panel-2)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      color: 'var(--text)',
      maxWidth: '340px',
    },
    '.cm-tooltip.cm-hover-tooltip, .cm-tooltip:has(> .cm-api-info)': {
      backgroundColor: 'var(--panel-2)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      color: 'var(--text)',
    },
    '.cm-api-info': { padding: '8px 10px', fontSize: '12.5px', lineHeight: '1.45', maxWidth: '340px' },
    '.cm-api-info-head': {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontWeight: '600',
      marginBottom: '4px',
    },
    '.cm-api-info-example': {
      display: 'block',
      marginTop: '6px',
      padding: '6px 8px',
      backgroundColor: 'var(--panel)',
      border: '1px solid var(--border)',
      borderRadius: '6px',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: '11.5px',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
    },
  },
  { dark: true },
);

/**
 * Extensions for one API mode. Read-only editors (plugin source viewer)
 * get hover docs only; editable editors also get completion (typing,
 * after '.', and Ctrl/Cmd+Space via completionKeymap).
 */
export function apiEditorExtensions(mode: ApiMode, readOnly: boolean): Extension[] {
  const extensions: Extension[] = [apiTheme, apiHoverTooltip(mode)];
  if (readOnly) return extensions;
  extensions.push(
    autocompletion({
      override: [apiCompletionSource(mode)],
      activateOnTyping: true,
      closeOnBlur: true,
      maxRenderedOptions: 40,
    }),
    keymap.of(completionKeymap),
      // Typing '.' after studio/plugin/a namespace should open the popup
    // immediately; activateOnTyping alone only fires on word characters.
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      let dotTyped = false;
      for (const tr of update.transactions) {
        if (!tr.isUserEvent('input.type')) continue;
        tr.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
          if (inserted.toString().endsWith('.')) dotTyped = true;
        });
      }
      if (dotTyped) {
        const view = update.view;
        queueMicrotask(() => startCompletion(view));
      }
    }),
  );
  return extensions;
}
