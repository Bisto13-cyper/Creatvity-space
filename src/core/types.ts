/**
 * Core object model — the heart of Visual Explanation Studio.
 *
 * Principle: everything is an object. The model is deliberately independent
 * from any rendering technology (DOM/SVG today, Konva/React Flow later), so
 * renderers can change without breaking saved projects or agent tooling.
 */

export const PROJECT_FORMAT = 'visual-explanation-studio';
export const PROJECT_FORMAT_VERSION = 1;

export type ObjectType = 'text' | 'shape' | 'note' | 'image' | 'container' | 'drawing';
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
  /** Text / container title content. For notes: Markdown source. */
  text?: string;
  /**
   * For type === 'drawing': stroke points relative to the object's
   * bounding-box top-left (position), in workspace units at creation time.
   * Rendered via an SVG viewBox of the object size, so resizing scales it.
   */
  points?: Vec2[];
  /** For type === 'drawing': stroke color (CSS color). */
  stroke?: string;
  /** For type === 'drawing': stroke width in workspace units. */
  strokeWidth?: number;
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
  /**
   * Group this object belongs to (see Page.groups), or null/undefined when
   * ungrouped. Additive optional field: v1 files without it load as ungrouped.
   */
  groupId?: string | null;
  /** Hidden objects are not rendered/selectable on canvas. Default true. */
  visible?: boolean;
  /** Locked objects cannot be dragged, edited, or deleted. Default false. */
  locked?: boolean;
}

/** A named set of objects on a page that select/move/layer as one unit. */
export interface Group {
  id: string;
  name: string;
  /** Group-level visibility; hiding a group hides all members. Default true. */
  visible?: boolean;
  /** Group-level lock; locking a group locks all members. Default false. */
  locked?: boolean;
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
  /** Groups on this page. Members reference a group via StudioObject.groupId. */
  groups: Group[];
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
