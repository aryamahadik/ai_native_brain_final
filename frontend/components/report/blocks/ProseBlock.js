'use client';

import { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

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
    <a {...props} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)' }} />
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
    <span className="status mono" title={confidence.why || label} style={{ fontSize: 'var(--t-2xs)' }}>
      {label}
      {score != null ? <span className="faint"> {Math.round(score * 100)}%</span> : null}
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
    <div className="doc" data-role={block.role || undefined} style={{ maxWidth: 'none', margin: 0 }}>
      {isVerdict && headline ? (
        // The lede headline — hero weight, the answer at a glance.
        <p className="display" style={{ fontSize: 'var(--t-lg)', fontWeight: 500, letterSpacing: '-.014em', margin: '0 0 var(--s-2)' }}>
          {headline}
        </p>
      ) : title && !isVerdict && !dupTitle ? (
        // Non-verdict prose may carry a quiet title (e.g. "No reliable time-series").
        <p className="strong" style={{ fontSize: 'var(--t-sm)', margin: '0 0 var(--s-1)' }}>{title}</p>
      ) : null}

      {!isVerdict && reason && !dupReason ? (
        <p className="muted" style={{ fontSize: 'var(--t-sm)', margin: '0 0 var(--s-2)', lineHeight: 1.6 }}>{reason}</p>
      ) : null}

      {hasBody ? (
        <div style={{ fontSize: 'var(--t-body)', lineHeight: 1.7, color: 'var(--ink-2)' }}>
          {hasText ? <Markdown text={block.text} /> : null}
          {list.length ? (
            <ul style={{ margin: hasText ? 'var(--s-2) 0 0' : 0, paddingLeft: '1.15em' }}>
              {list.map((entry, i) => (
                <li key={i} style={{ marginBottom: 'var(--s-1)' }}>{cleanLabel(entry)}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* The single consistent end-of-block moment: citations + confidence,
          on the one sanctioned in-block hairline. No footer ⇒ no hairline. */}
      {hasFoot ? (
        <div
          className="row gap2"
          style={{
            alignItems: 'center',
            flexWrap: 'wrap',
            marginTop: 'var(--s-3)',
            paddingTop: 'var(--s-2)',
            borderTop: '1px solid var(--hairline)',
          }}
        >
          {citations.map((ref, i) => (
            <CiteChip key={`${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
          ))}
          {/* push the confidence pill to the right edge ONLY when chips sit on its
              left; a lone pill stays left-aligned (no orphan floating chip). */}
          {hasConf && citations.length > 0 ? <span style={{ flex: 1 }} /> : null}
          {hasConf ? <ConfidencePill confidence={block.confidence} /> : null}
        </div>
      ) : null}
    </div>
  );
}
