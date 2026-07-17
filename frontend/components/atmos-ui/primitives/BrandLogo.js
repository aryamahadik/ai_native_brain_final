'use client';
// BrandLogo — the ONE integration brand mark for the whole product.
//
// Renders the locally-bundled official SVG from lib/integrationLogos. It used to
// fetch a Google s2 favicon per render, which shipped a baked-in background and
// meant the same brand looked different depending on which view you were in.
//
// Backgroundless: no tile, plate or disc is drawn behind a mark. Mono marks are
// currentColor and coloured per theme by CSS (see `.brandlogo` in atmosphor.css),
// which is what removed the need for the old light-tile-in-dark-mode hack.
//
// `name` accepts a slug, a display name ("Google Drive") or a domain. Anything
// that is not one of the 18 integrations falls back to a neutral letter chip.
import React from 'react';
import { getLogo, resolveSlug } from '../../../lib/integrationLogos';

export { resolveSlug };

/** Kept for back-compat: a few call sites still ask for a favicon domain. */
const DOMAINS = {
  slack: 'slack.com', jira: 'atlassian.com', github: 'github.com', gitlab: 'gitlab.com', linear: 'linear.app',
  figma: 'figma.com', pagerduty: 'pagerduty.com', snowflake: 'snowflake.com', stripe: 'stripe.com',
  sentry: 'sentry.io', zendesk: 'zendesk.com', notion: 'notion.so', datadog: 'datadoghq.com',
  mixpanel: 'mixpanel.com', amplitude: 'amplitude.com', posthog: 'posthog.com',
  confluence: 'atlassian.com', hubspot: 'hubspot.com', salesforce: 'salesforce.com', intercom: 'intercom.com',
  gdrive: 'drive.google.com', 'google drive': 'drive.google.com', gdocs: 'docs.google.com', gsheets: 'sheets.google.com',
  teams: 'microsoft.com', 'microsoft teams': 'microsoft.com', outlook: 'outlook.com',
  'google calendar': 'calendar.google.com', gcal: 'calendar.google.com',
  airbyte: 'airbyte.com',
};
export function domainFor(k) {
  const key = (k || '').toLowerCase().trim();
  if (DOMAINS[key]) return DOMAINS[key];
  if (key.indexOf('.') > -1) return key.replace(/^https?:\/\//, '').split('/')[0];
  return key.replace(/\s+/g, '') + '.com';
}

export default function BrandLogo({ name, slug, size = 18, className = '', style, title, ...rest }) {
  const logo = getLogo(slug || name);
  const label = title || logo?.name || name || '';
  // Some marks (Jira, Confluence, Teams) are polychrome via <linearGradient> referenced by
  // `fill="url(#id)"`. The bundled ids are STATIC, so two copies of the same logo on one page emit
  // duplicate ids — the browser resolves `url(#id)` to the FIRST match, and when that instance is
  // hidden/unmounted the gradient-filled paths vanish, leaving only literally-coloured paths (Jira showed
  // "only one part"). Namespacing every id + url(#) per instance with useId makes the reference collision-
  // proof. useId is SSR-stable, so no hydration mismatch. No-op for the single-fill/mono logos.
  const rawId = React.useId();
  const body = React.useMemo(() => {
    if (!logo || logo.body.indexOf('url(#') === -1) return logo ? logo.body : '';
    const uid = 'bl' + String(rawId).replace(/[^a-zA-Z0-9]/g, '');
    return logo.body.replace(/id="/g, `id="${uid}-`).replace(/url\(#/g, `url(#${uid}-`);
  }, [logo, rawId]);

  if (!logo) {
    // Not one of our integrations (a scraped source, an unknown tool). Never guess
    // a brand mark — show a neutral chip instead of the wrong company's logo.
    const letter = ((name || slug || '?').trim()[0] || '?').toUpperCase();
    return (
      <span
        className={['brandlogo', 'brandlogo--init', className].filter(Boolean).join(' ')}
        style={{ width: size, height: size, ...style }}
        title={label}
        {...rest}
      >
        <span className="brandlogo__f">{letter}</span>
      </span>
    );
  }

  // `scale` is the measured optical normalisation — dense marks (intercom ~81% ink)
  // are eased down so they carry the same weight as sparse ones (sentry ~31%).
  const px = Math.round(size * logo.scale);
  return (
    <span
      className={['brandlogo', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size, ...style }}
      data-brand={logo.slug}
      title={label}
      {...rest}
    >
      <svg
        width={px}
        height={px}
        viewBox={logo.vb}
        role="img"
        aria-label={label}
        focusable="false"
        preserveAspectRatio="xMidYMid meet"
        dangerouslySetInnerHTML={{ __html: body }}
      />
    </span>
  );
}
