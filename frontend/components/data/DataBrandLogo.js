'use client';
// DataBrandLogo — a thin shim over the shared BrandLogo primitive.
//
// This used to carry its own slug->iconify + slug->domain maps and fetch the mark
// at runtime (api.iconify.design, then /api/favicon, then a letter). Both maps were
// missing gdrive/teams, so the domain fallback invented "gdrive.com"/"teams.com".
// Logos are now bundled locally and resolved once in lib/integrationLogos.
//
// Kept as a shim so the existing `components/data/*` imports keep working.
import BrandLogo from '../atmos-ui/primitives/BrandLogo';
import { isIntegrationLogo } from '../../lib/integrationLogos';

export default function DataBrandLogo({ name, slug, size = 18, className = '', bare = false }) {
  // BrandLogo resolves `slug || name`. Callers here pass a slug that is often just
  // the raw host of a scraped source, so prefer `name` when the slug is not one of
  // the 18 — otherwise a named integration would fall to the neutral chip.
  const key = isIntegrationLogo(slug) ? slug : name;

  return (
    <BrandLogo
      name={name}
      slug={key}
      size={size}
      // --bare is backgroundless, which is now the default; the prop stays because
      // several call sites still pass it.
      className={[bare ? 'brandlogo--bare' : '', className].filter(Boolean).join(' ')}
      title={name}
    />
  );
}
