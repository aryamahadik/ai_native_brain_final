'use client';

import { intColor, cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* The 18 tools, in the fixed product order. Every chip is rendered in this
   order regardless of which ones contributed — the strip is a constant "here's
   everything we asked" surface, lit where data came back, dimmed where it
   didn't. (Matches vizTheme.INTEGRATIONS but pinned locally so the order is the
   contract, not a coincidence of import.) */
const TOOL_ORDER = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];

/* Pretty display name for a tool slug (a couple need casing the title-caser
   gets wrong). cleanLabel strips any leaked markdown, then we Title-Case. */
const NAME_OVERRIDES = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gdrive: 'Google Drive',
  posthog: 'PostHog',
};
function toolName(slug) {
  const s = cleanLabel(slug);
  if (NAME_OVERRIDES[s]) return NAME_OVERRIDES[s];
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/* Build the tooltip for a contributed tool from its real streams + reasons.
   Defensive: render only what's present. */
function contributedTitle(name, info) {
  const lines = [`${name} · ${info?.count ?? 0}`];
  const streams = Array.isArray(info?.streams) ? info.streams.filter(Boolean) : [];
  if (streams.length) lines.push(`Streams: ${streams.map(cleanLabel).join(', ')}`);
  const reasons = Array.isArray(info?.reasons) ? info.reasons.filter(Boolean) : [];
  if (reasons.length) lines.push(`Why: ${reasons.map(cleanLabel).join(' · ')}`);
  return lines.join('\n');
}

export default function CoverageStrip({ block, onOpenCitation }) {
  const cov = block?.coverage || {};
  const contributed = Array.isArray(cov.contributed) ? cov.contributed : [];
  const empty = Array.isArray(cov.empty) ? cov.empty : [];
  const citations = Array.isArray(block?.citations) ? block.citations : [];

  // index the live data so each chip in fixed order can resolve itself.
  const byTool = new Map();
  for (const c of contributed) {
    if (c?.integration) byTool.set(c.integration, c);
  }
  const emptySet = new Set(empty);

  // Don't invent the universe: render the fixed 18, but also surface any tool
  // the spec listed that we somehow don't know about (defensive — keeps real
  // data visible even if TOOL_ORDER drifts from the backend).
  const extra = [
    ...contributed.map((c) => c?.integration),
    ...empty,
  ].filter((t) => t && !TOOL_ORDER.includes(t));
  const tools = [...TOOL_ORDER, ...Array.from(new Set(extra))];

  const litCount = tools.filter((t) => byTool.has(t)).length;
  const trustLine = cleanLabel(cov.trust_line);

  return (
    <div>
      {/* ONE calm caption. The backend trust_line already states the ratio in
          prose ("…16 of 18 connected sources."), so don't echo "16/18 lit" beside
          it — that's the same number twice. The compact tally appears only as a
          fallback when there's no trust sentence to carry it. */}
      {trustLine ? (
        <p className="muted" style={{ fontSize: 'var(--t-sm)', margin: '0 0 var(--s-3)', lineHeight: 1.6 }}>{trustLine}</p>
      ) : (
        <p className="muted" style={{ fontSize: 'var(--t-sm)', margin: '0 0 var(--s-3)' }}>
          <span className="strong mono">{litCount}</span> of{' '}
          <span className="strong mono">{cov.total_tools || tools.length}</span> sources returned data.
        </p>
      )}

      <div className="row gap2" role="list" style={{ flexWrap: 'wrap' }}>
        {tools.map((slug) => {
          const info = byTool.get(slug);
          const lit = !!info;
          const name = toolName(slug);
          const title = lit
            ? contributedTitle(name, info)
            : `${name} — queried, no data`;
          return (
            <span
              key={slug}
              role="listitem"
              className="chip mono"
              title={title}
              style={{
                fontSize: 'var(--t-2xs)',
                opacity: lit ? 1 : 0.45,
                borderStyle: lit ? 'solid' : 'dashed',
              }}
            >
              <span
                aria-hidden="true"
                className="dot"
                style={{ background: lit ? intColor(slug) : 'var(--ink-4)' }}
              />
              <span>{name}</span>
              {lit ? <span className="faint">&nbsp;{info.count ?? 0}</span> : null}
            </span>
          );
        })}
      </div>

      {citations.length ? (
        <div className="row gap2" style={{ flexWrap: 'wrap', marginTop: 'var(--s-3)' }}>
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
