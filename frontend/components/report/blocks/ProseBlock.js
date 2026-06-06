'use client';

import { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* ────────────────────────────────────────────────────────────────────────
   ProseBlock — the report's narrative renderer.

   role==="verdict"  → the LEDE: a large display-weight headline followed by
                       the markdown body, the cite chips, and (if present) a
                       confidence pill.
   anything else     → just the markdown body (+ optional title/cites/pill).

   Two real fixture variants of kind:"prose" carry NO `text` but an array
   payload instead — defensive, faithful (the data IS in the block):
     · role:"tldr"  → `bullets:[…]`        (the TL;DR section)
     · appendix     → `items:[…]`          (sub-questions investigated)
   We render those lists rather than leaving the section blank.

   Hard rule: render ONLY what's in the block. Every text path runs through
   cleanLabel to strip leaked `**`. All layout uses Apple design tokens.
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

function ConfidencePill({ confidence }) {
  const level = confidence?.level;
  if (!level) return null;
  const label = CONF_LABEL[level] || level;
  const score = typeof confidence.score === 'number' ? confidence.score : null;
  return (
    <span
      className={`report-conf-pill report-conf-pill--${level}`}
      title={confidence.why || label}
      style={{ alignSelf: 'flex-start' }}
    >
      {label}
      {score != null ? (
        <span style={{ opacity: 0.72, fontVariantNumeric: 'tabular-nums' }}>
          {' '}
          {Math.round(score * 100)}%
        </span>
      ) : null}
    </span>
  );
}

function Citations({ citations, onOpenCitation }) {
  const list = Array.isArray(citations) ? citations.filter(Boolean) : [];
  if (!list.length) return null;
  return (
    <div
      className="rb-prose-cites"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 'var(--s-1)',
        marginTop: 'var(--s-1)',
      }}
    >
      {list.map((ref, i) => (
        <CiteChip key={`${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
      ))}
    </div>
  );
}

export default function ProseBlock({ block, onOpenCitation }) {
  if (!block) return null;

  const isVerdict = block.role === 'verdict';
  const headline = cleanLabel(block.headline);
  const title = cleanLabel(block.title);
  const reason = cleanLabel(block.reason);

  // Faithful array variants of kind:"prose" (tldr bullets / appendix items).
  const bullets = Array.isArray(block.bullets) ? block.bullets.filter(Boolean) : [];
  const items = Array.isArray(block.items) ? block.items.filter(Boolean) : [];
  const list = bullets.length ? bullets : items;

  const hasText = typeof block.text === 'string' && block.text.trim().length > 0;
  const hasBody = hasText || list.length > 0;

  // Honor reduced-motion: the global guard zeroes the animation; we just opt in.
  const wrapStyle = {
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--s-2)',
    animation: 'rbProseIn var(--dur-3, 320ms) var(--ease-out) both',
  };

  return (
    <div className="rb-prose" data-role={block.role || undefined} style={wrapStyle}>
      {/* keyframes scoped here so this file owns its motion without touching report.css */}
      <style jsx>{`
        @keyframes rbProseIn {
          from {
            opacity: 0;
            transform: translateY(6px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .rb-prose {
            animation: none !important;
          }
        }
      `}</style>

      {isVerdict && headline ? (
        // The lede — large, display weight, the answer at a glance.
        <p
          className="rb-prose-headline"
          style={{
            margin: 0,
            fontSize: 'var(--t-h2, 1.5rem)',
            lineHeight: 1.18,
            fontWeight: 700,
            letterSpacing: '-0.018em',
            color: 'var(--ink)',
            textWrap: 'balance',
          }}
        >
          {headline}
        </p>
      ) : title && !isVerdict ? (
        // Non-verdict prose may carry a quiet title (e.g. "What we could not see").
        <p className="rb-block-title" style={{ margin: 0 }}>
          {title}
        </p>
      ) : null}

      {!isVerdict && reason ? (
        <p
          className="rb-block-reason"
          style={{ margin: 0, fontStyle: 'italic', color: 'var(--ink-4)' }}
        >
          {reason}
        </p>
      ) : null}

      {hasBody ? (
        <div
          className="rb-prose-body"
          style={{
            fontSize: 'var(--t-body)',
            lineHeight: 1.55,
            color: isVerdict ? 'var(--ink-2)' : 'var(--ink-2)',
            maxWidth: '74ch',
            letterSpacing: '-0.003em',
          }}
        >
          {hasText ? <Markdown text={block.text} /> : null}
          {list.length ? (
            <ul
              style={{
                margin: hasText ? 'var(--s-2) 0 0' : 0,
                paddingLeft: '1.15em',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--s-1)',
              }}
            >
              {list.map((entry, i) => (
                <li key={i} style={{ color: 'var(--ink-2)' }}>
                  {cleanLabel(entry)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <Citations citations={block.citations} onOpenCitation={onOpenCitation} />
      <ConfidencePill confidence={block.confidence} />
    </div>
  );
}
