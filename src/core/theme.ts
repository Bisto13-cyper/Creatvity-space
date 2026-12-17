/**
 * Leklaro themes.
 *
 * Three built-in themes, applied as `data-theme` on <html> and driven
 * entirely by CSS variables in styles.css:
 *  - `leklaro` (default): deep navy + blue/cyan sampled from the logo.
 *  - `dark`: neutral dark grays.
 *  - `light`: clean light chrome with a blue accent.
 *
 * The choice persists in localStorage under `ves.theme.v1` (the `ves.*`
 * prefix predates the Leklaro name and is kept for compatibility).
 * Default is Leklaro for everyone — including existing users — until
 * they pick another theme; prefers-color-scheme is intentionally not
 * consulted, so the brand theme is what you first see.
 *
 * Themes restyle app chrome only (panels, modals, docs, menus,
 * timeline, code editor, toasts). Page backgrounds and object colors
 * are user content and are never touched by a theme switch.
 */

export type ThemeId = 'leklaro' | 'dark' | 'light';

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  icon: string;
  description: string;
  /** CodeMirror / color-scheme polarity. */
  scheme: 'dark' | 'light';
}

export const THEMES: ThemeMeta[] = [
  {
    id: 'leklaro',
    label: 'Leklaro',
    icon: '◆',
    description: 'Deep navy, blue and cyan — the logo colors (default).',
    scheme: 'dark',
  },
  {
    id: 'dark',
    label: 'Dark',
    icon: '🌙',
    description: 'Neutral dark grays.',
    scheme: 'dark',
  },
  {
    id: 'light',
    label: 'Light',
    icon: '☀️',
    description: 'Clean light panels, dark text, blue accent.',
    scheme: 'light',
  },
];

export const DEFAULT_THEME: ThemeId = 'leklaro';
export const THEME_STORAGE_KEY = 'ves.theme.v1';

export function isThemeId(value: unknown): value is ThemeId {
  return value === 'leklaro' || value === 'dark' || value === 'light';
}

/** Parse a stored value; anything unknown falls back to the default. */
export function parseTheme(value: string | null | undefined): ThemeId {
  return isThemeId(value) ? value : DEFAULT_THEME;
}

export function themeMeta(id: ThemeId): ThemeMeta {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
