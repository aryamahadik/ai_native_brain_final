'use client';

import { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* ────────────────────────────────────────────────────────────────────────
   ProseBlock — the report's narrative renderer.

   role==="verdict"  → the LEDE: a hero-weight headline (.rb-title--hero)
                       followed by the lede body (.rb-body--lead).
   anything else     → a quiet title (.rb-title) + reason (.rb-reason) +
                       the markdown body (.rb-body).

   Either way the block CLOSES with a single .rb-foot — the consistent
   end-of-block hairline carrying the citation chips + confidence pill.

   Two real fixture variants of kind:"prose" carry NO `text` but an array
   payload instead — defensive, faithful (the data IS in the block):
     · role:"tldr"  → `bullets:[…]`        (the TL;DR section)
     · appendix     → `items:[…]`          (sub-questions investigated)
   We render those lists rather than leaving the section blank.

   Cohesion via the SHARED .rb-* layer (report.css), not inline styles or
   per-block chrome. Scoped styled-jsx covers only this block's unique needs
   (list rhythm, markdown spacing). Every text path runs through cleanLabel
   to strip leaked `**`. Apple design tokens only.
   ──────────────────────────────────────────────────────────────────────── */

const CONF_LABEL = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  unverifiable: 'Unverifiable',
};

/* Markdown is authored by the model; strip leaked bold markers from every text
   node so a stray `**` never shows, while still honouring real markdown
   structure (lists, emphasis, links). Mirrors Message.js's react-markdown use. */
const MD_PLUGINS = [remarkGfm];

const MD_COMPONENTS = {
  // Keep links safe + on-brand; never let markdown inject its own colors.
  a: ({ node, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer" className="rb-prose-link" />
  ),
};

/* react-markdown renders raw text nodes too — clean leaked ** out of the string
   before it ever reaches the DOM. */
function Markdown({ text }) {
  const clean = useMemo(() => cleanLabel(text), [text]);
  if (!clean) return null;
  return (
    <ReactMarkdown remarkPlugins={MD_PLUGINS} components={MD_COMPONENTS}>
      {clean}
    </ReactMarkdown>
  );
}

/* The section-shell confidence pill, reused at a block's end (per the design
   system: a block reuses the shell pill for the section's confidence so the
   block-level chip and the section-level chip read as one family). */
function ConfidencePill({ confidence }) {
  const level = confidence?.level;
  if (!level) return null;
  const label = CONF_LABEL[level] || level;
  const score = typeof confidence.score === 'number' ? confidence.score : null;
  return (
    <span
      className={`report-conf-pill report-conf-pill--${level}`}
      title={confidence.why || label}
    >
      {label}
      {score != null ? <span className="rb-tnum"> {Math.round(score * 100)}%</span> : null}
    </span>
  );
}

export default function ProseBlock({ block, section, onOpenCitation }) {
  if (!block) return null;

  const isVerdict = block.role === 'verdict';
  const headline = cleanLabel(block.headline);
  const title = cleanLabel(block.title);
  const reason = cleanLabel(block.reason);
  // Don't repeat the section heading: when this prose block's title (and quiet
  // caption) just echo the section that wraps it (e.g. the "TL;DR" block inside
  // the "TL;DR" section), suppress the block-level ones — the section frames it.
  const secTitle = cleanLabel(section?.title);
  const dupTitle = !!title && !!secTitle && title.toLowerCase() === secTitle.toLowerCase();
  const dupReason = dupTitle && !!reason && !!cleanLabel(section?.reason);

  // Faithful array variants of kind:"prose" (tldr bullets / appendix items).
  const bullets = Array.isArray(block.bullets) ? block.bullets.filter(Boolean) : [];
  const items = Array.isArray(block.items) ? block.items.filter(Boolean) : [];
  const list = bullets.length ? bullets : items;

  const hasText = typeof block.text === 'string' && block.text.trim().length > 0;
  const hasBody = hasText || list.length > 0;

  const citations = Array.isArray(block.citations) ? block.citations.filter(Boolean) : [];
  const hasConf = !!block.confidence?.level;
  const hasFoot = citations.length > 0 || hasConf;

  return (
    <div className="rb-prose" data-role={block.role || undefined}>
      {/* Scoped styles: only this block's bespoke rhythm — the heading→body→list
          stack and the markdown body's internal spacing. The shared .rb-* layer
          (report.css) owns all type, the footer hairline, and the chips. */}
      <style jsx>{`
        .rb-prose {
          display: flex;
          flex-direction: column;
          gap: var(--s-3);
        }
        /* the verdict lede earns a touch more air below its headline */
        .rb-prose[data-role='verdict'] {
          gap: var(--s-4);
        }
        /* a hair more line-height than the shared .rb-body floor (1.6) so dense
           prose in a narrow column reads relaxed — the brief asks for 1.55–1.65. */
        .rb-prose-body {
          line-height: 1.64;
        }
        /* markdown body: kill react-markdown's default <p> margins so the block's
           own gap rhythm is the single source of vertical spacing. Paragraphs get
           comfortable air between them (the brief: comfortable paragraph spacing). */
        .rb-prose-body :global(p) {
          margin: 0;
        }
        .rb-prose-body :global(p + p) {
          margin-top: var(--s-3);
        }
        .rb-prose-body :global(strong) {
          font-weight: 600;
          color: var(--ink);
        }
        .rb-prose-body :global(.rb-prose-link) {
          color: var(--accent);
          text-decoration: none;
        }
        .rb-prose-body :global(.rb-prose-link:hover) {
          text-decoration: underline;
        }
        /* lists — both the markdown-native ones and the bullets/items variant.
           Generous row gap + line-height so each bullet breathes when wrapped. */
        .rb-prose-list,
        .rb-prose-body :global(ul),
        .rb-prose-body :global(ol) {
          margin: 0;
          padding-left: 1.25em;
          display: flex;
          flex-direction: column;
          gap: var(--s-2);
        }
        /* when the body has prose AND a bullets list, separate them */
        .rb-prose-list[data-after-text='true'] {
          margin-top: var(--s-3);
        }
        .rb-prose-list li,
        .rb-prose-body :global(li) {
          margin: 0;
          padding-left: 0.2em;
          line-height: 1.6;
        }
        .rb-prose-list li::marker,
        .rb-prose-body :global(li::marker) {
          color: var(--ink-4);
        }
      `}</style>

      {isVerdict && headline ? (
        // The lede headline — hero weight, the answer at a glance (class, not inline).
        <p className="rb-title rb-title--hero">{headline}</p>
      ) : title && !isVerdict && !dupTitle ? (
        // Non-verdict prose may carry a quiet title (e.g. "No reliable time-series").
        <p className="rb-title">{title}</p>
      ) : null}

      {!isVerdict && reason && !dupReason ? <p className="rb-reason">{reason}</p> : null}

      {hasBody ? (
        <div className={`rb-prose-body rb-body${isVerdict ? ' rb-body--lead' : ''}`}>
          {hasText ? <Markdown text={block.text} /> : null}
          {list.length ? (
            <ul className="rb-prose-list" data-after-text={hasText ? 'true' : undefined}>
              {list.map((entry, i) => (
                <li key={i}>{cleanLabel(entry)}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* The single consistent end-of-block moment: citations + confidence,
          on the one sanctioned in-block hairline. No footer ⇒ no hairline. */}
      {hasFoot ? (
        <div className="rb-foot">
          {citations.map((ref, i) => (
            <CiteChip key={`${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
          ))}
          {/* push the confidence pill to the right edge ONLY when chips sit on its
              left; a lone pill stays left-aligned (no orphan floating chip). */}
          {hasConf && citations.length > 0 ? <span className="rb-foot-spacer" /> : null}
          {hasConf ? <ConfidencePill confidence={block.confidence} /> : null}
        </div>
      ) : null}
    </div>
  );
}
