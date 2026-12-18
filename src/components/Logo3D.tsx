import { useEffect, useState, type CSSProperties } from 'react';
import { LOGO3D_DEFAULT_SPIN_SECONDS } from '../core/logo3d';

/**
 * The Leklaro mark recreated as a real-time CSS-3D object: nested folded
 * frames/planes around a glowing core node with orbiting dots, spinning
 * around its Y axis. CSS transforms only — no WebGL, no three.js, zero
 * bundle-weight beyond a few divs — so it can live in the sidebar, the
 * Docs header, and as a draggable badge over a presentation.
 *
 * Accessibility/perf: `prefers-reduced-motion` swaps in the static
 * logo.svg tile; the spin pauses while the tab is hidden and (brand
 * variant) on hover. Animations are transform/opacity only.
 */

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(query.matches);
    onChange();
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

function useDocumentHidden(): boolean {
  const [hidden, setHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden,
  );
  useEffect(() => {
    const onChange = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return hidden;
}

interface Props {
  /** Square size in CSS px. */
  size?: number;
  /** Seconds per full turn; 0 = static 3D pose. */
  spinSeconds?: number;
  /** Brand placements pause the spin on hover. */
  pauseOnHover?: boolean;
  className?: string;
  /** Accessible label; omit for purely decorative use next to the wordmark. */
  label?: string;
}

export function Logo3D({
  size = 40,
  spinSeconds = LOGO3D_DEFAULT_SPIN_SECONDS,
  pauseOnHover = false,
  className = '',
  label,
}: Props) {
  const reducedMotion = usePrefersReducedMotion();
  const documentHidden = useDocumentHidden();
  const spinning = spinSeconds > 0 && !reducedMotion;

  const style = {
    width: size,
    height: size,
    '--logo-size': `${size}px`,
    '--logo-spin': `${spinSeconds > 0 ? spinSeconds : LOGO3D_DEFAULT_SPIN_SECONDS}s`,
  } as CSSProperties;

  if (reducedMotion) {
    return (
      <span
        className={`logo3d is-static ${className}`}
        style={style}
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        data-testid="logo3d"
        data-spinning="false"
      >
        <img className="logo3d-fallback" src="/logo.svg" alt="" width={size} height={size} />
      </span>
    );
  }

  return (
    <span
      className={`logo3d ${pauseOnHover ? 'is-brand' : ''} ${documentHidden ? 'is-paused' : ''} ${className}`}
      style={style}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-testid="logo3d"
      data-spinning={spinning ? 'true' : 'false'}
    >
      <span className="logo3d-float">
        <span className={`logo3d-scene ${spinning ? 'is-spinning' : 'is-posed'}`}>
          {/* Folded planes, back to front */}
          <span className="logo3d-plane is-back" />
          <span className="logo3d-frame is-outer" />
          <span className="logo3d-plane is-left" />
          <span className="logo3d-plane is-right" />
          <span className="logo3d-frame is-middle" />
          <span className="logo3d-plane is-top" />
          <span className="logo3d-plane is-bottom" />
          <span className="logo3d-frame is-inner" />
          {/* Orbit ring + satellite dots around the core */}
          <span className="logo3d-orbit">
            <span className="logo3d-dot is-a" />
            <span className="logo3d-dot is-b" />
            <span className="logo3d-dot is-c" />
          </span>
          <span className="logo3d-core" />
        </span>
      </span>
      <span className="logo3d-shadow" aria-hidden />
    </span>
  );
}
