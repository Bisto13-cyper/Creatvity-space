import type { PointerEvent } from 'react';
import type { StudioObject } from '../core/types';

interface Props {
  object: StudioObject;
  selected: boolean;
  connectSource: boolean;
  /** Show the resize handle (single, unlocked selection only). */
  showResize?: boolean;
  locked?: boolean;
  onPointerDown: (e: PointerEvent, object: StudioObject) => void;
  onResizePointerDown: (e: PointerEvent, object: StudioObject) => void;
  onDoubleClick?: (object: StudioObject) => void;
}

/**
 * DOM renderer for one object. Rendering is isolated behind this component so
 * a Konva/canvas renderer can replace it later without touching the model.
 */
export function ObjectView({ object, selected, connectSource, showResize, locked, onPointerDown, onResizePointerDown, onDoubleClick }: Props) {
  const p = object.properties;
  const style: React.CSSProperties = {
    left: object.position.x,
    top: object.position.y,
    width: object.size.width,
    height: object.size.height,
    fontSize: p.fontSize ?? 16,
    color: p.color ?? '#f4f4f8',
  };

  let body: React.ReactNode = null;
  if (object.type === 'image') {
    body = p.src ? (
      <img src={p.src} alt={p.text ?? ''} draggable={false} />
    ) : (
      <div className="obj-image-empty">🖼️ No image URL yet — set one in the inspector</div>
    );
  } else if (object.type === 'shape') {
    body = (
      <div
        className={`obj-shape ${p.shape === 'circle' ? 'is-circle' : ''}`}
        style={{ background: p.fill ?? '#4f6df5' }}
      >
        <span>{p.text}</span>
      </div>
    );
  } else if (object.type === 'note') {
    body = (
      <div className="obj-note" style={{ background: p.fill ?? '#f7d774' }}>
        {p.text}
      </div>
    );
  } else if (object.type === 'container') {
    body = (
      <div className="obj-container" style={{ background: p.fill }}>
        <div className="obj-container-title">{p.text}</div>
      </div>
    );
  } else {
    body = <div className="obj-text">{p.text}</div>;
  }

  return (
    <div
      className={`obj obj-${object.type} ${selected ? 'is-selected' : ''} ${connectSource ? 'is-connect-source' : ''} ${locked ? 'is-locked' : ''}`}
      style={style}
      onPointerDown={(e) => onPointerDown(e, object)}
      onDoubleClick={() => onDoubleClick?.(object)}
      data-object-id={object.id}
    >
      {body}
      {(showResize ?? selected) && (
        <div
          className="obj-resize-handle"
          title="Drag to resize"
          onPointerDown={(e) => onResizePointerDown(e, object)}
        />
      )}
    </div>
  );
}
