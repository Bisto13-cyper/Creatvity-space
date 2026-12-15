import { useEffect, useRef } from 'react';

/**
 * Dismiss an open menu/popover on outside pointer-down or Escape.
 * Attach the returned ref to the wrapper containing both the toggle
 * button and the menu, so clicks on the toggle itself don't count as
 * "outside" (the toggle handles open/close). Escape closes and returns
 * focus to the toggle button when one is marked data-dismiss-toggle.
 */
export function useDismiss<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const el = ref.current;
      if (el && e.target instanceof Node && !el.contains(e.target)) {
        closeRef.current();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeRef.current();
      ref.current
        ?.querySelector<HTMLElement>('[data-dismiss-toggle]')
        ?.focus();
    };
    // Capture phase: close before canvas handlers treat it as a pan/select.
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  return ref;
}
