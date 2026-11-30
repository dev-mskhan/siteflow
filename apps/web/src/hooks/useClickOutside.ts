/**
 * useClickOutside — close a floating panel when the user clicks or touches
 * anywhere outside the referenced element.
 *
 * Usage:
 *   const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));
 *   return <div ref={ref}>…</div>;
 *
 * Notes:
 *  - Uses `pointerdown` (covers mouse, touch, and stylus) with `capture: true`
 *    so it fires before any child onClick handlers that might stop propagation.
 *  - Only active when `enabled` is true (pass `open` to avoid a stale listener).
 *  - Also closes on `Escape` key for keyboard users.
 */
import { useEffect, useRef } from 'react';

export function useClickOutside<T extends HTMLElement>(
  handler: () => void,
  enabled = true,
): React.RefObject<T> {
  const ref = useRef<T>(null);

  useEffect(() => {
    if (!enabled) return;

    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        handler();
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handler();
    };

    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [enabled, handler]);

  return ref;
}
