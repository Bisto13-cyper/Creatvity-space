/**
 * Core object model — the heart of Visual Explanation Studio.
 *
 * Principle: everything is an object. The model is deliberately independent
 * from any rendering technology (DOM/SVG today, Konva/React Flow later), so
 * renderers can change without breaking saved projects or agent tooling.
 */

export const PROJECT_FORMAT = 'visual-explanation-studio';
export const PROJECT_FORMAT_VERSION = 1;

export type ObjectType = 'text' | 'shape' | 'note' | 'image' | 'container';
export type ShapeKind = 'rect' | 'circle';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Object-specific properties. Unknown keys are preserved on round-trip. */
export interface ObjectProperties {
  /** Text / note / container title content. */
  text?: string;
  /** Fill/background color (CSS color). */
  fill?: string;
  /** Text color (CSS color). */
  color?: string;
  fontSize?: number;
  /** For type === 'shape'. */
  shape?: ShapeKind;
  /** For type === 'image'. A URL or relative asset path — never a binary. */
  src?: string;
  [key: string]: unknown;
}

export interface StudioObject {
  /** Stable unique id. Never reuse an id for a different object. */
  id: string;
  type: ObjectType;
  position: Vec2;
  size: Size;
  properties: ObjectProperties;
  /** Ids of nested child objects (containers). Reserved for nesting. */
  children: string[];
  /** Ids of connections touching this object (mirror of page.connections). */
  connections: string[];
}

export interface Connection {
  id: string;
  fromId: string;
  toId: string;
  label?: string;
}

export interface Page {
  id: string;
  name: string;
  objects: StudioObject[];
  connections: Connection[];
}

export interface Project {
  format: typeof PROJECT_FORMAT;
  /** Project format version, for future migrations. */
  version: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  pages: Page[];
  activePageId: string;
}
