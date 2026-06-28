'use client';

import dynamic from 'next/dynamic';

/** Client-only force graph — explicit default export for stable Next/Webpack chunk loading. */
const ForceGraph2D = dynamic(
  () => import('react-force-graph-2d').then((mod) => mod.default ?? mod),
  { ssr: false },
);

export default ForceGraph2D;
