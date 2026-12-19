import { memo, useEffect, useMemo, useState } from 'react';
import type { EquationConfig } from '../core/types';
import {
  clampEquationIndex,
  equationPlainText,
  renderableLatex,
} from '../core/equation';

/**
 * KaTeX renderer for equation objects — LAZY-loaded: the KaTeX JS/CSS
 * (and its fonts, fetched per glyph) only load when an equation first
 * appears on screen, so projects without math never pay for it.
 * Safety: trust:false (no links/HTML injection), throwOnError:false
 * (bad LaTeX renders red, never crashes), a single custom macro
 * (\highlight), and expansion/size caps. Until KaTeX arrives — or if
 * it fails to load — the styled plain-text snapshot shows instead,
 * which is also what SVG/scrolly export uses (self-contained files
 * cannot carry KaTeX fonts/CSS).
 */

type KatexModule = typeof import('katex').default;

let katexPromise: Promise<KatexModule> | null = null;
function loadKatex(): Promise<KatexModule> {
  if (!katexPromise) {
    katexPromise = Promise.all([
      import('katex'),
      import('katex/dist/katex.min.css'),
    ]).then(([mod]) => mod.default);
  }
  return katexPromise;
}

/** The one custom macro: an amber-boxed, amber-text term. */
export const HIGHLIGHT_MACRO =
  '\\fcolorbox{##ffb020}{##3a2f00}{$\\textcolor{##ffd166}{#1}$}';

interface Props {
  config: EquationConfig;
  /** State to show (presentation overrides the authored stateIndex). */
  stateIndex?: number;
  variables?: Record<string, number>;
  /** Fallback text color (properties.color) when config.color is unset. */
  color?: string;
  fill?: string;
  /** Plain label shown top-left when it adds information. */
  label?: string;
}

export const EquationView = memo(function EquationView({
  config,
  stateIndex,
  variables,
  color,
  fill,
  label,
}: Props) {
  const index = clampEquationIndex(config, stateIndex ?? config.stateIndex ?? 0);
  const vars = variables ?? {};
  const latex = useMemo(
    () => renderableLatex(config, index, vars, index > 0 ? index - 1 : undefined),
    // vars identity is memoized by callers (collectVariables useMemo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config, index, variables],
  );
  const [katex, setKatex] = useState<KatexModule | null>(null);
  useEffect(() => {
    let alive = true;
    loadKatex()
      .then((mod) => { if (alive) setKatex(mod); })
      .catch(() => { /* plain-text fallback stays */ });
    return () => { alive = false; };
  }, []);
  const html = useMemo(() => {
    if (!katex) return null;
    try {
      return katex.renderToString(latex, {
        displayMode: config.display !== false,
        throwOnError: false,
        trust: false,
        strict: 'ignore',
        maxExpand: 200,
        maxSize: 20,
        macros: { '\\highlight': HIGHLIGHT_MACRO },
      });
    } catch {
      return null;
    }
  }, [katex, latex, config.display]);

  const fontSize = config.fontSize ?? 28;
  const align = config.align ?? 'center';
  return (
    <div
      className="obj-equation"
      style={{
        background: fill ?? 'rgba(255,255,255,0.04)',
        color: config.color ?? color ?? '#f4f4f8',
        fontSize,
        textAlign: align,
      }}
      role="img"
      aria-label={`Equation: ${equationPlainText(config.states[index], vars)}`}
      title={
        config.states.length > 1
          ? `∑ Equation — state ${index + 1} of ${config.states.length}. While presenting, click it (or advance) for the next state.`
          : '∑ Equation — edit its LaTeX in the inspector.'
      }
    >
      {label && <span className="obj-equation-label">{label}</span>}
      {html ? (
        <div
          // KaTeX output with trust:false — no user HTML can reach here.
          key={`${index}:${latex}`}
          className="obj-equation-body equation-state-enter"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <div key={`${index}:plain`} className="obj-equation-body obj-equation-plain equation-state-enter">
          {equationPlainText(config.states[index], vars)}
        </div>
      )}
      {config.states.length > 1 && (
        <span className="obj-equation-counter" aria-hidden>
          ∑ {index + 1}/{config.states.length}
        </span>
      )}
    </div>
  );
});
