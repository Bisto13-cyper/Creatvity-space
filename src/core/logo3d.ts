/**
 * Settings + geometry for the floating 3D Leklaro logo.
 *
 * Pure logic only (Node-testable): the React component owns pointer events
 * and CSS animation; this module owns parsing/clamping/persistence shape.
 * Position is stored as fractions of the presentation stage (0..1, the
 * logo's center), so the badge stays in the same relative corner across
 * window sizes, fullscreen, and devices. `ves.*` prefix predates the
 * Leklaro name and is kept for storage compatibility.
 */

export const LOGO3D_STORAGE_KEY = 'ves.logo3d.v1';
export const LOGO3D_MIN_SIZE = 44;
export const LOGO3D_MAX_SIZE = 220;
export const LOGO3D_DEFAULT_SIZE = 96;
/** Seconds per full rotateY turn. */
export const LOGO3D_DEFAULT_SPIN_SECONDS = 9;

export interface Logo3dSettings {
  /** Show the floating badge while presenting. */
  visible: boolean;
  /** Center position as a fraction of stage width/height (0..1). */
  x: number;
  y: number;
  /** Badge size in CSS px (square). */
  size: number;
  /** Seconds per full spin; 0 = no spin (static 3D pose). */
  spinSeconds: number;
}

export const DEFAULT_LOGO3D_SETTINGS: Logo3dSettings = {
  visible: true,
  x: 0.93,
  y: 0.84,
  size: LOGO3D_DEFAULT_SIZE,
  spinSeconds: LOGO3D_DEFAULT_SPIN_SECONDS,
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

function finiteOr(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Repair any stored/partial settings into a safe, complete object. */
export function normalizeLogo3dSettings(raw: unknown): Logo3dSettings {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Partial<Logo3dSettings>)
      : {};
  const spin = finiteOr(obj.spinSeconds, DEFAULT_LOGO3D_SETTINGS.spinSeconds);
  return {
    visible: typeof obj.visible === 'boolean' ? obj.visible : DEFAULT_LOGO3D_SETTINGS.visible,
    x: clamp(finiteOr(obj.x, DEFAULT_LOGO3D_SETTINGS.x), 0, 1),
    y: clamp(finiteOr(obj.y, DEFAULT_LOGO3D_SETTINGS.y), 0, 1),
    size: Math.round(
      clamp(finiteOr(obj.size, DEFAULT_LOGO3D_SETTINGS.size), LOGO3D_MIN_SIZE, LOGO3D_MAX_SIZE),
    ),
    // 0 stays 0 (spin off); anything else is kept in a sane, non-strobe range.
    spinSeconds: spin === 0 ? 0 : clamp(spin, 3, 30),
  };
}

/** Parse the localStorage payload; corrupt/missing data yields defaults. */
export function parseLogo3dSettings(raw: string | null | undefined): Logo3dSettings {
  if (!raw) return { ...DEFAULT_LOGO3D_SETTINGS };
  try {
    return normalizeLogo3dSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_LOGO3D_SETTINGS };
  }
}

export function serializeLogo3dSettings(settings: Logo3dSettings): string {
  return JSON.stringify(normalizeLogo3dSettings(settings));
}

/**
 * Clamp a center position (fractions) so the whole badge stays on stage.
 * On a stage smaller than the badge the center wins (badge may overflow
 * symmetrically rather than pinning to one edge).
 */
export function clampLogoPosition(
  x: number,
  y: number,
  size: number,
  stageWidth: number,
  stageHeight: number,
): { x: number; y: number } {
  const halfX = stageWidth > 0 ? size / 2 / stageWidth : 0;
  const halfY = stageHeight > 0 ? size / 2 / stageHeight : 0;
  return {
    x: halfX >= 0.5 ? 0.5 : clamp(x, halfX, 1 - halfX),
    y: halfY >= 0.5 ? 0.5 : clamp(y, halfY, 1 - halfY),
  };
}

export type LogoCorner = 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left';

/** Corner order for double-click cycling. */
export const LOGO_CORNERS: LogoCorner[] = [
  'bottom-right',
  'bottom-left',
  'top-left',
  'top-right',
];

/** Center fractions for a corner, inset so the badge clears the edges. */
export function logoCornerPosition(
  corner: LogoCorner,
  size: number,
  stageWidth: number,
  stageHeight: number,
  margin = 18,
): { x: number; y: number } {
  const insetX = stageWidth > 0 ? (size / 2 + margin) / stageWidth : 0.5;
  const insetY = stageHeight > 0 ? (size / 2 + margin) / stageHeight : 0.5;
  const left = insetX;
  const right = 1 - insetX;
  const top = insetY;
  const bottom = 1 - insetY;
  switch (corner) {
    case 'top-left':
      return clampLogoPosition(left, top, size, stageWidth, stageHeight);
    case 'top-right':
      return clampLogoPosition(right, top, size, stageWidth, stageHeight);
    case 'bottom-left':
      return clampLogoPosition(left, bottom, size, stageWidth, stageHeight);
    case 'bottom-right':
      return clampLogoPosition(right, bottom, size, stageWidth, stageHeight);
  }
}

/** Which corner a position is closest to (for double-click cycling). */
export function nearestLogoCorner(x: number, y: number): LogoCorner {
  const horizontal = x < 0.5 ? 'left' : 'right';
  const vertical = y < 0.5 ? 'top' : 'bottom';
  return `${vertical}-${horizontal}` as LogoCorner;
}

/** Next corner after the one nearest the current position. */
export function nextLogoCorner(x: number, y: number): LogoCorner {
  const current = nearestLogoCorner(x, y);
  const idx = LOGO_CORNERS.indexOf(current);
  return LOGO_CORNERS[(idx + 1) % LOGO_CORNERS.length];
}

/** Step the badge size by a delta, clamped to the allowed range. */
export function resizedLogoSize(size: number, delta: number): number {
  return Math.round(clamp(size + delta, LOGO3D_MIN_SIZE, LOGO3D_MAX_SIZE));
}
