import { useEffect } from 'react';

/**
 * Sets the document body background for the duration a page is mounted, then
 * restores it. The landing stylesheet sets a global `body` background; scoped
 * pages live on a wrapper, so without this their body would show the landing's
 * colour at the viewport edges / on overscroll. Restores on unmount.
 */
export function useBodyBackground(color: string) {
  useEffect(() => {
    const prev = document.body.style.background;
    document.body.style.background = color;
    return () => {
      document.body.style.background = prev;
    };
  }, [color]);
}
