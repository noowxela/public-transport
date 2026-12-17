import { useLayoutEffect, useState, type RefObject, type WheelEvent } from 'react';

/** Rounded content size of an element, kept up to date. */
export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const read = () => setSize((s) => { const w = Math.round(el.clientWidth); const h = Math.round(el.clientHeight); return s.w === w && s.h === h ? s : { w, h }; });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useLayoutEffect(() => {
    const m = window.matchMedia(query);
    const read = () => setOn(m.matches);
    read();
    m.addEventListener('change', read);
    return () => m.removeEventListener('change', read);
  }, [query]);
  return on;
}

/** An ordinary mouse wheel scrolls a wide strip sideways. */
export function sideways(e: WheelEvent<HTMLElement>) {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
}
