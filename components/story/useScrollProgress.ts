import { useEffect, useRef, useState } from 'react';

/**
 * Reports how far an element has travelled through the viewport, as 0 → 1.
 *
 * 0 = the element's top edge is at the bottom of the viewport (just entering).
 * 1 = the element's bottom edge is at the top of the viewport (just leaving).
 *
 * Reads are throttled to one per animation frame so scroll stays smooth even
 * with several scenes mounted, and it recomputes on resize.
 */
export function useScrollProgress<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let frame = 0;

    const measure = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const viewport = window.innerHeight;
      // Distance the element travels from fully-below to fully-above the viewport.
      const travel = rect.height + viewport;
      const seen = viewport - rect.top;
      // Guard against a zero-height measurement (e.g. a not-yet-laid-out or hidden
      // tab), which would make seen/travel NaN and cascade into NaN styles.
      const raw = travel > 0 ? seen / travel : 0;
      setProgress(Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0);
    };

    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(measure);
    };

    measure();
    // Capture phase so this also fires when an inner scroll container (like the
    // full-screen story player) scrolls — plain bubbling `scroll` on window
    // would never see those, freezing every scene's progress at 0.
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll, { capture: true } as any);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  return { ref, progress };
}

/** Maps `p` from the range [a, b] onto [0, 1], clamped. */
export const rangeProgress = (p: number, a: number, b: number) =>
  Math.max(0, Math.min(1, (p - a) / (b - a)));
