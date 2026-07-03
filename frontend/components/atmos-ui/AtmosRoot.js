'use client';
// AtmosRoot — wrap any atmos-ui content in the design-system scope.
//
// • Adds `.atmos-ui` → tokens + base type + all verbatim component styles apply.
// • Density: sets `--zoom` (so `--vh100` + `.app{zoom:var(--zoom)}` resolve).
//   - standalone (default): self-zooms via `data-zoom` (the local CSS rule), so
//     a re-skinned pane renders at the app's 80% density with no full shell.
//   - shell={true}: does NOT self-zoom — the inner `.app` shell owns the zoom
//     (prevents double-zoom = .64). Use when this root wraps <AppShell>.
// Density comes from <AtmosProvider> context when present, else the `density` prop.
import React, { useContext } from 'react';
import { useAtmos } from './AtmosProvider';

// read context density without throwing when used outside a provider
function useDensity(fallback) {
  try { return useAtmos().density; } catch { return fallback; }
}

export default function AtmosRoot({ children, className = '', style, shell = false, density = 0.8, ...rest }) {
  const d = useDensity(density);
  return (
    <div
      className={`atmos-ui${className ? ' ' + className : ''}`}
      data-zoom={shell ? undefined : ''}
      style={{ '--zoom': d, ...style }}
      {...rest}
    >
      {children}
    </div>
  );
}
