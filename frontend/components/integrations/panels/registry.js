'use client';
// Panel registry — maps an integration slug to its bespoke panel (panels/<slug>.js), falling
// back to GenericPanel. Uses a variable dynamic import so each bespoke panel can be added as its
// own file with NO central edit (collision-free fan-out). A missing panel file resolves to
// GenericPanel via .catch.

import { lazy } from 'react';
import GenericPanel from '../GenericPanel';

const _cache = {};

export function getPanel(slug) {
  if (!slug) return GenericPanel;
  if (!_cache[slug]) {
    _cache[slug] = lazy(() =>
      import(`./${slug}.js`)
        .then((m) => (m && m.default ? m : { default: GenericPanel }))
        .catch(() => ({ default: GenericPanel }))
    );
  }
  return _cache[slug];
}

export { GenericPanel };
