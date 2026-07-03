'use client';

import { useMemo, useState } from 'react';
import { intColor, cleanLabel } from '@/components/viz/vizTheme';
import { Chip } from '@/components/atmos-ui';
import CiteChip from '../CiteChip';

/* Default column set if the block omits `columns` (it always carries them in the
   real spec, but be defensive — never invent, fall back to the shape we know). */
const DEFAULT_COLUMNS = [
  { key: 'ref', label: 'Ref', type: 'ref' },
  { key: 'claim', label: 'Claim', type: 'text' },
  { key: 'integration', label: 'Source', type: 'integration' },
  { key: 'timestamp', label: 'When', type: 'date' },
  { key: 'entail_icon', label: 'Check', type: 'icon' },
  { key: 'nli_score', label: 'Score', type: 'score' },
];

const ENTAIL = {
  confirms: { tone: 'success', glyph: '✓', label: 'Entailed by source' },
  correlates: { tone: 'warning', glyph: '⚠', label: 'Correlated, not entailed' },
  insufficient: { tone: 'muted', glyph: '?', label: 'Insufficient support' },
};
const ENTAIL_DOT = {
  success: 'var(--success)',
  warning: 'var(--warning, var(--warn))',
  muted: 'var(--ink-4)',
};
function entailMeta(icon) {
  return ENTAIL[icon] || ENTAIL.insufficient;
}

/* Format an nli_score (0–1) to 3 dp, tabular. Missing → em-dash. */
function fmtScore(v) {
  if (v == null || Number.isNaN(Number(v))) return '';
  return Number(v).toFixed(3);
}

/* ── Shared atoms, reused by BOTH the wide table and the narrow stacked layout so
   the two never drift. ── */
function EntailBadge({ icon }) {
  const meta = entailMeta(icon);
  return (
    <span
      className="dot"
      style={{ background: ENTAIL_DOT[meta.tone] || 'var(--ink-4)' }}
      title={meta.label}
      aria-label={meta.label}
    />
  );
}

function SourceTag({ integration }) {
  if (!integration) return <span className="faint">—</span>;
  return (
    <span className="row gap2 mono" style={{ alignItems: 'center', fontSize: 'var(--t-xs)' }}>
      <span aria-hidden="true" className="dot" style={{ background: intColor(integration) }} />
      <span>{cleanLabel(integration)}</span>
    </span>
  );
}

function ScoreText({ value }) {
  return <span className="mono num">{fmtScore(value)}</span>;
}

/* ── A single evidence row as a STACKED card (narrow column). Reads top-down:
   [ref · check]  ·  claim sentence  ·  [source · when · score] — comfortable,
   nothing clipped, no horizontal scroll-hunting. ── */
function EvidenceCard({ row, onOpenCitation }) {
  const ref = row?.ref;
  const claim = row?.claim ? cleanLabel(row.claim) : '';
  const when = row?.timestamp;
  return (
    <li style={{ padding: 'var(--s-3) 0', borderTop: '1px solid var(--hairline)' }} className="col gap2">
      <div className="between" style={{ alignItems: 'center' }}>
        <span>
          {ref ? <CiteChip refId={ref} nodeId={row?.node_id} onOpen={onOpenCitation} /> : null}
        </span>
        <EntailBadge icon={row?.entail_icon} />
      </div>
      {claim ? <p style={{ margin: 0, fontSize: 'var(--t-sm)', color: 'var(--ink-2)', lineHeight: 1.55 }}>{claim}</p> : null}
      <div className="row gap3" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <SourceTag integration={row?.integration} />
        {when ? <span className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>{when}</span> : null}
        <span className="row gap1" style={{ alignItems: 'center', marginLeft: 'auto' }}>
          <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>Score</span>
          <ScoreText value={row?.nli_score} />
        </span>
      </div>
    </li>
  );
}

export default function EvidenceTable({ block, onOpenCitation }) {
  const rows = Array.isArray(block?.rows) ? block.rows : [];
  const columns = Array.isArray(block?.columns) && block.columns.length ? block.columns : DEFAULT_COLUMNS;
  const blockCitations = Array.isArray(block?.citations) ? block.citations.filter(Boolean) : [];

  // Distinct integrations present in the rows (skip null/empty), stable order.
  const integrations = useMemo(() => {
    const seen = [];
    for (const r of rows) {
      const it = r?.integration;
      if (it && !seen.includes(it)) seen.push(it);
    }
    return seen;
  }, [rows]);

  // Client UI state: filter by integration, sort by nli_score.
  const [filter, setFilter] = useState('all');
  // sort: null = original order; 'desc' / 'asc' = by nli_score.
  const [sortDir, setSortDir] = useState(null);

  const visible = useMemo(() => {
    let out = rows;
    if (filter !== 'all') {
      out = out.filter((r) => (r?.integration || null) === filter);
    }
    if (sortDir) {
      out = [...out].sort((a, b) => {
        const av = Number(a?.nli_score ?? -1);
        const bv = Number(b?.nli_score ?? -1);
        return sortDir === 'desc' ? bv - av : av - bv;
      });
    }
    return out;
  }, [rows, filter, sortDir]);

  if (!rows.length) return null;

  const toggleSort = () =>
    setSortDir((d) => (d === 'desc' ? 'asc' : d === 'asc' ? null : 'desc'));

  const sortGlyph = sortDir === 'desc' ? '↓' : sortDir === 'asc' ? '↑' : '↕';

  return (
    <div>
      {(block?.title || block?.reason) ? (
        <div style={{ marginBottom: 'var(--s-3)' }}>
          {block?.title ? <h3 className="strong" style={{ fontSize: 'var(--t-sm)', margin: 0 }}>{cleanLabel(block.title)}</h3> : null}
          {block?.reason ? <p className="muted" style={{ fontSize: 'var(--t-xs)', margin: 'var(--s-1) 0 0' }}>{cleanLabel(block.reason)}</p> : null}
        </div>
      ) : null}

      {/* ── Controls: integration filter (quiet toggles) + a count.
          Sort lives on the Score header. ── */}
      <div className="between" style={{ alignItems: 'center', marginBottom: 'var(--s-2)', flexWrap: 'wrap', gap: 'var(--s-2)' }}>
        <div className="row gap2" style={{ flexWrap: 'wrap' }}>
          <Chip active={filter === 'all'} onClick={() => setFilter('all')} style={{ cursor: 'pointer' }}>
            All
          </Chip>
          {integrations.map((it) => (
            <Chip key={it} active={filter === it} onClick={() => setFilter(it)} style={{ cursor: 'pointer' }}>
              <span aria-hidden="true" className="dot" style={{ background: intColor(it) }} />
              {it}
            </Chip>
          ))}
        </div>
        <span className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>
          {visible.length} of {rows.length}
        </span>
      </div>

      {/* ── WIDE: the table (row hairlines only, NO outer box). Shown when the
          container is wide enough to hold all columns without crushing the claim;
          it can still scroll horizontally as a last resort, never clip. ── */}
      <div className="et-wide" style={{ overflowX: 'auto' }}>
        <table className="tbl">
          <thead>
            <tr>
              {columns.map((col) => {
                const sortable = col.type === 'score';
                return (
                  <th
                    key={col.key}
                    className={col.type === 'score' || col.type === 'icon' ? 'td-right' : undefined}
                    onClick={sortable ? toggleSort : undefined}
                    aria-sort={
                      sortable
                        ? sortDir === 'desc'
                          ? 'descending'
                          : sortDir === 'asc'
                            ? 'ascending'
                            : 'none'
                        : undefined
                    }
                    title={sortable ? 'Sort by score' : undefined}
                    style={sortable ? { cursor: 'pointer' } : undefined}
                  >
                    {cleanLabel(col.label)}
                    {sortable ? <span className="faint mono" style={{ marginLeft: 4 }}>{sortGlyph}</span> : null}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => (
              <tr key={row?.ref || row?.node_id || i}>
                {columns.map((col) => (
                  <Cell key={col.key} col={col} row={row} onOpenCitation={onOpenCitation} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── NARROW: a stacked card list. Same filtered/sorted rows, but each is a
          comfortable top-down record so nothing clips in a chat-width column. ── */}
      <ul className="et-narrow" role="list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'none' }}>
        {visible.map((row, i) => (
          <EvidenceCard key={row?.ref || row?.node_id || i} row={row} onOpenCitation={onOpenCitation} />
        ))}
      </ul>

      {/* Block-level citations — the sanctioned end-of-block footer hairline. */}
      {blockCitations.length ? (
        <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap', marginTop: 'var(--s-3)', paddingTop: 'var(--s-2)', borderTop: '1px solid var(--hairline)' }}>
          <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>Cited</span>
          {blockCitations.map((c) => (
            <CiteChip key={c} refId={c} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      <style jsx>{`
        @media (max-width: 640px) {
          .et-wide { display: none; }
          .et-narrow { display: block !important; }
        }
      `}</style>
    </div>
  );
}

/* ── A single cell, dispatched on the column type. ── */
function Cell({ col, row, onOpenCitation }) {
  if (col.type === 'ref') {
    const id = row?.[col.key];
    return (
      <td>
        {id ? <CiteChip refId={id} nodeId={row?.node_id} onOpen={onOpenCitation} /> : null}
      </td>
    );
  }

  if (col.type === 'integration') {
    const it = row?.[col.key];
    if (!it) {
      return <td className="faint">—</td>;
    }
    return (
      <td>
        <SourceTag integration={it} />
      </td>
    );
  }

  if (col.type === 'date') {
    const v = row?.[col.key];
    return <td className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{v || ''}</td>;
  }

  if (col.type === 'icon') {
    return (
      <td className="td-right">
        <EntailBadge icon={row?.[col.key]} />
      </td>
    );
  }

  if (col.type === 'score') {
    const raw = row?.[col.key];
    return <td className="td-right"><ScoreText value={raw} /></td>;
  }

  // Default: text (the claim). cleanLabel to strip any leaked markdown.
  const text = row?.[col.key];
  return <td style={{ fontSize: 'var(--t-sm)' }}>{text ? cleanLabel(text) : ''}</td>;
}
