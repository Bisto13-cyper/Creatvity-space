/**
 * Command registry + fuzzy matching for the Ctrl/Cmd+K palette
 * (usability slice). Pure: App builds the command list (wiring each `run`
 * to real actions and each `disabledReason` to current state), the
 * SearchOverlay renders/ranks them, and everything here is Node-testable.
 */

export interface Command {
  id: string;
  title: string;
  /** Extra match terms (synonyms, categories) beyond the title. */
  keywords?: string;
  /** Display-only shortcut hint, e.g. "Ctrl+G". */
  shortcut?: string;
  /** Icon/glyph shown in the palette row. */
  icon?: string;
  /** When set, the command is shown disabled with this reason. */
  disabledReason?: string | null;
  run: () => void;
}

/**
 * Subsequence fuzzy score: every query char must appear in order in the
 * text. Higher is better; null = no match. Rewards word-boundary hits,
 * consecutive runs, and early matches; penalizes long texts slightly so
 * "Export page as PNG" beats a long title that merely contains the letters.
 * Case-insensitive. An empty query matches everything with score 0.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  let score = 0;
  let ti = 0;
  let prevMatch = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    if (ch === ' ') continue;
    const found = t.indexOf(ch, ti);
    if (found === -1) return null;
    score += 1;
    if (found === prevMatch + 1) score += 4; // consecutive run
    if (found === 0 || /[\s\-_/:(]/.test(t[found - 1])) score += 5; // word start
    if (qi === 0) score += Math.max(0, 6 - found); // early first hit
    prevMatch = found;
    ti = found + 1;
  }
  // Exact substring is a strong signal on top of subsequence scoring.
  if (t.includes(q)) score += 12;
  if (t.startsWith(q)) score += 8;
  return score - Math.min(6, t.length / 24);
}

/** Score a command against a query (title weighs more than keywords). */
export function commandScore(query: string, command: Command): number | null {
  const title = fuzzyScore(query, command.title);
  const keywords = command.keywords ? fuzzyScore(query, command.keywords) : null;
  if (title === null && keywords === null) return null;
  return Math.max(title ?? -Infinity, (keywords ?? -Infinity) - 3);
}

/**
 * Rank commands for a palette query. Empty query returns registry order
 * (callers may substitute recents). Disabled commands stay visible (with
 * their reason) but rank below enabled ones of similar score.
 */
export function rankCommands(query: string, commands: Command[], limit = 30): Command[] {
  const q = query.trim();
  if (!q) return commands.slice(0, limit);
  const scored: { command: Command; score: number; index: number }[] = [];
  commands.forEach((command, index) => {
    const score = commandScore(q, command);
    if (score !== null) scored.push({ command, score, index });
  });
  scored.sort((a, b) => {
    const aDis = a.command.disabledReason ? 1 : 0;
    const bDis = b.command.disabledReason ? 1 : 0;
    if (aDis !== bDis && Math.abs(a.score - b.score) < 10) return aDis - bDis;
    return b.score - a.score || a.index - b.index;
  });
  return scored.slice(0, limit).map((s) => s.command);
}

/* ---------- recent commands (localStorage, most-recent-first) ---------- */

export const RECENT_COMMANDS_KEY = 'ves.ui.recentCommands.v1';
export const MAX_RECENT_COMMANDS = 8;

export function parseRecentCommands(json: string | null): string[] {
  if (!json) return [];
  try {
    const raw = JSON.parse(json) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT_COMMANDS);
  } catch {
    return [];
  }
}

/** Prepend `id`, dedupe, cap. Pure — caller persists. */
export function pushRecentCommand(recents: string[], id: string): string[] {
  return [id, ...recents.filter((r) => r !== id)].slice(0, MAX_RECENT_COMMANDS);
}

/** Resolve recent ids to live commands (skipping vanished/disabled ones). */
export function recentCommandList(recents: string[], commands: Command[]): Command[] {
  const byId = new Map(commands.map((c) => [c.id, c]));
  return recents
    .map((id) => byId.get(id))
    .filter((c): c is Command => !!c && !c.disabledReason);
}
