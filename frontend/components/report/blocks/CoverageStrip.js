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
    <div className="rb-cov">
      {/* ONE calm caption. The backend trust_line already states the ratio in
          prose ("…16 of 18 connected sources."), so don't echo "16/18 lit" beside
          it — that's the same number twice. The compact tally appears only as a
          fallback when there's no trust sentence to carry it. */}
      {trustLine ? (
        <p className="rb-cov-trust">{trustLine}</p>
      ) : (
        <p className="rb-cov-trust">
          <span className="rb-cov-count">{litCount}</span> of{' '}
          <span className="rb-cov-count">{cov.total_tools || tools.length}</span> sources returned data.
        </p>
      )}

      <div className="rb-cov-grid" role="list">
        {tools.map((slug, i) => {
          const info = byTool.get(slug);
          const lit = !!info;
          const name = toolName(slug);
          const isEmpty = !lit && emptySet.has(slug);
          const title = lit
            ? contributedTitle(name, info)
            : `${name} — queried, no data`;
          // stagger the reveal in fixed order; capped so the whole strip
          // finishes well under a beat. The global reduced-motion guard
          // (report.css) zeroes this out for users who opt out.
          const delay = `${Math.min(i * 22, 360)}ms`;
          return (
            <span
              key={slug}
              role="listitem"
              className={`rb-cov-chip${lit ? ' rb-cov-chip--lit' : ' rb-cov-chip--dim'}`}
              data-empty={isEmpty ? '' : undefined}
              title={title}
              style={{ animationDelay: delay }}
            >
              <span
                className="rb-cov-dot"
                style={lit ? { background: intColor(slug) } : undefined}
                aria-hidden="true"
              />
              <span className="rb-cov-name">{name}</span>
              {lit ? <span className="rb-cov-num">{info.count ?? 0}</span> : null}
            </span>
          );
        })}
      </div>

      {citations.length ? (
        <div className="rb-cov-cites">
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      <style jsx>{`
        .rb-cov {
          display: flex;
          flex-direction: column;
          /* DENSITY A: one tight step between the caption, the chip field, and the
             cites. Calm but compact — a summary strip, not a roomy panel. */
          gap: var(--s-3);
        }
        /* ONE muted caption (matches the shared .rb-reason rhythm) — the
           trust sentence and its lit count read as a single quiet thought,
           not two competing ink levels. */
        .rb-cov-trust {
          margin: 0;
          font-size: var(--t-sm);
          font-weight: 400;
          line-height: 1.5;
          color: var(--ink-3);
          letter-spacing: -0.004em;
        }
        /* the figures in the fallback sentence are the meaningful part — keep
           them at the sentence's ink (not fainter) and tabular so they read as
           the anchor, not an afterthought. */
        .rb-cov-count {
          color: var(--ink-2);
          font-weight: 500;
          font-variant-numeric: tabular-nums;
        }
        /* the 18 chips wrap freely with tight gaps — a touch more air between
           wrapped ROWS than between neighbours in a row (asymmetric, so the
           multi-row grid never reads as a cramped wall of pills) but both pulled
           in for DENSITY A. */
        .rb-cov-grid {
          display: flex;
          flex-wrap: wrap;
          gap: var(--s-2) 6px;
        }
        /* Light chips — no heavy border; a subtle tint fill carries the shape.
           Lit = faint neutral tint + full ink + colored dot + count; dim = a
           fainter tint + muted ink + hollow dot + no count (still legible). */
        .rb-cov-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          height: 26px;
          padding: 0 10px 0 8px;
          border-radius: var(--r-pill);
          background: color-mix(in srgb, var(--ink) 6%, transparent);
          font-size: var(--t-xs);
          font-weight: 500;
          line-height: 1;
          white-space: nowrap;
          animation: rb-cov-pop var(--dur-2) var(--ease-out) both;
          transition: background var(--dur-1) var(--ease),
                      transform var(--dur-1) var(--ease);
        }
        .rb-cov-chip:hover {
          transform: translateY(-1px);
          background: color-mix(in srgb, var(--ink) 10%, transparent);
        }
        /* contributed — full ink, integration-colored dot */
        .rb-cov-chip--lit {
          color: var(--ink);
        }
        /* queried-no-data — a clear, deliberate step dimmer than a lit chip:
           muted ink + a fainter tint + a hollow dot + no count. NO blanket
           opacity (that double-muted ink-4 into an unreadable, unfinished-
           looking smudge) — the ink level + tint carry the "secondary" read
           while the name stays legible. */
        .rb-cov-chip--dim {
          color: var(--ink-4);
          background: color-mix(in srgb, var(--ink) 4%, transparent);
        }
        .rb-cov-chip--dim:hover {
          color: var(--ink-3);
          background: color-mix(in srgb, var(--ink) 7%, transparent);
        }
        .rb-cov-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          flex: none;
        }
        .rb-cov-chip--dim .rb-cov-dot {
          background: transparent;
          border: 1px solid var(--ink-4);
          box-sizing: border-box;
        }
        .rb-cov-name {
          letter-spacing: -0.006em;
        }
        /* the contributed count — a quiet tabular figure paired to the name,
           not a heavy badge. One small lead-gap, light weight, muted ink. */
        .rb-cov-num {
          font-variant-numeric: tabular-nums;
          font-weight: 500;
          color: var(--ink-3);
          padding-left: 6px;
        }
        .rb-cov-chip--lit .rb-cov-num {
          color: var(--ink-2);
        }
        .rb-cov-cites {
          display: flex;
          flex-wrap: wrap;
          gap: 4px;
        }
        @keyframes rb-cov-pop {
          from { opacity: 0; transform: translateY(4px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @media (prefers-reduced-motion: reduce) {
          .rb-cov-chip {
            animation: none;
          }
          .rb-cov-chip:hover {
            transform: none;
          }
        }
      `}</style>
    </div>
  );
}
