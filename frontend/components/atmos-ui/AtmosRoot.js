'use client';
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
      
      data-zoom={shell ? undefined : ''}
      
      {...rest}
    >
      {children}
    </div>
  );
}
