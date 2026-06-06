'use client';

import { useMemo, useState } from 'react';
import { intColor, cleanLabel } from '@/components/viz/vizTheme';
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

/* entail_icon → glyph + token color. confirms = ✓ success, correlates = ⚠ warning,
   insufficient (or anything else) = ? muted ink-4. */
const ENTAIL = {
  confirms: { glyph: '✓', color: 'var(--success)', bg: 'var(--success-weak)', label: 'Entailed by source' },
  correlates: { glyph: '⚠', color: 'var(--warning)', bg: 'var(--warning-weak)', label: 'Correlated, not entailed' },
  insufficient: { glyph: '?', color: 'var(--ink-4)', bg: 'var(--sunken)', label: 'Insufficient support' },
};
function entailMeta(icon) {
  return ENTAIL[icon] || ENTAIL.insufficient;
}

/* Format an nli_score (0–1) to 3 dp, tabular. Missing → em-dash. */
function fmtScore(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toFixed(3);
}

export default function EvidenceTable({ block, onOpenCitation }) {
  const rows = Array.isArray(block?.rows) ? block.rows : [];
  const columns = Array.isArray(block?.columns) && block.columns.length ? block.columns : DEFAULT_COLUMNS;
  const blockCitations = Array.isArray(block?.citations) ? block.citations : [];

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
    <div className="rb-evtable">
      {block?.title ? <div className="rb-block-title">{cleanLabel(block.title)}</div> : null}
      {block?.reason ? <p className="rb-block-reason">{cleanLabel(block.reason)}</p> : null}

      {/* ── Controls: integration filter + a count, sort lives on the Score header ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-2)',
          flexWrap: 'wrap',
          marginBottom: 'var(--s-3)',
        }}
      >
        <FilterPill active={filter === 'all'} onClick={() => setFilter('all')}>
          All
        </FilterPill>
        {integrations.map((it) => (
          <FilterPill key={it} active={filter === it} onClick={() => setFilter(it)} dot={intColor(it)}>
            {it}
          </FilterPill>
        ))}
        <span
          style={{
            marginLeft: 'auto',
            fontSize: 'var(--t-2xs)',
            color: 'var(--ink-4)',
            fontFamily: 'var(--font-mono)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {visible.length} of {rows.length}
        </span>
      </div>

      {/* ── The table ── */}
      <div style={{ overflowX: 'auto' }}>
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: 'var(--t-xs)',
            tableLayout: 'auto',
          }}
        >
          <thead>
            <tr>
              {columns.map((col) => {
                const sortable = col.type === 'score';
                const align = col.type === 'score' ? 'right' : 'left';
                return (
                  <th
                    key={col.key}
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
                    style={{
                      textAlign: align,
                      padding: '0 var(--s-3) var(--s-2)',
                      fontSize: 'var(--t-2xs)',
                      fontWeight: 600,
                      letterSpacing: '0.02em',
                      textTransform: 'uppercase',
                      color: sortable && sortDir ? 'var(--ink-2)' : 'var(--ink-4)',
                      borderBottom: '1px solid var(--hairline-strong)',
                      whiteSpace: 'nowrap',
                      cursor: sortable ? 'pointer' : 'default',
                      userSelect: 'none',
                      transition: 'color var(--dur-1) var(--ease)',
                    }}
                    title={sortable ? 'Sort by score' : undefined}
                  >
                    {cleanLabel(col.label)}
                    {sortable ? (
                      <span style={{ marginLeft: 4, opacity: sortDir ? 1 : 0.5 }}>{sortGlyph}</span>
                    ) : null}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => (
              <tr
                key={row?.ref || row?.node_id || i}
                className="rb-evtable-row"
                style={{ borderBottom: '1px solid var(--hairline)' }}
              >
                {columns.map((col) => (
                  <Cell key={col.key} col={col} row={row} onOpenCitation={onOpenCitation} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Block-level citations strip (render exactly what's in block.citations). */}
      {blockCitations.length ? (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 2,
            marginTop: 'var(--s-3)',
          }}
        >
          <span style={{ fontSize: 'var(--t-2xs)', color: 'var(--ink-4)', marginRight: 'var(--s-1)' }}>
            Cited:
          </span>
          {blockCitations.map((c) => (
            <CiteChip key={c} refId={c} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      {/* Scoped row-hover + motion. Inline <style> keeps this self-contained to
          this file (no shared-CSS edits) and honors prefers-reduced-motion. */}
      <style>{`
        .rb-evtable-row { transition: background var(--dur-1) var(--ease); }
        .rb-evtable-row:last-child { border-bottom: none; }
        .rb-evtable-row:hover { background: var(--pearl); }
        @media (prefers-reduced-motion: reduce) {
          .rb-evtable-row { transition: none; }
        }
      `}</style>
    </div>
  );
}

/* ── A single cell, dispatched on the column type. ── */
function Cell({ col, row, onOpenCitation }) {
  const baseTd = {
    padding: 'var(--s-2) var(--s-3)',
    verticalAlign: 'top',
    color: 'var(--ink-2)',
  };

  if (col.type === 'ref') {
    const id = row?.[col.key];
    return (
      <td style={{ ...baseTd, whiteSpace: 'nowrap' }}>
        {id ? <CiteChip refId={id} nodeId={row?.node_id} onOpen={onOpenCitation} /> : null}
      </td>
    );
  }

  if (col.type === 'integration') {
    const it = row?.[col.key];
    if (!it) {
      return (
        <td style={{ ...baseTd, color: 'var(--ink-4)', whiteSpace: 'nowrap' }}>—</td>
      );
    }
    return (
      <td style={{ ...baseTd, whiteSpace: 'nowrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span
            aria-hidden="true"
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: intColor(it),
              flex: 'none',
            }}
          />
          <span style={{ color: 'var(--ink-2)' }}>{it}</span>
        </span>
      </td>
    );
  }

  if (col.type === 'date') {
    const v = row?.[col.key];
    return (
      <td
        style={{
          ...baseTd,
          whiteSpace: 'nowrap',
          color: 'var(--ink-3)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {v || '—'}
      </td>
    );
  }

  if (col.type === 'icon') {
    const meta = entailMeta(row?.[col.key]);
    return (
      <td style={{ ...baseTd, whiteSpace: 'nowrap' }}>
        <span
          title={meta.label}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 18,
            height: 18,
            borderRadius: 'var(--r-pill)',
            background: meta.bg,
            color: meta.color,
            fontSize: 11,
            fontWeight: 700,
            lineHeight: 1,
          }}
        >
          {meta.glyph}
        </span>
      </td>
    );
  }

  if (col.type === 'score') {
    const raw = row?.[col.key];
    const meta = entailMeta(row?.entail_icon);
    return (
      <td
        style={{
          ...baseTd,
          textAlign: 'right',
          whiteSpace: 'nowrap',
          fontFamily: 'var(--font-mono)',
          fontVariantNumeric: 'tabular-nums',
          color: meta.color,
          fontWeight: 600,
        }}
      >
        {fmtScore(raw)}
      </td>
    );
  }

  // Default: text (the claim). cleanLabel to strip any leaked markdown.
  const text = row?.[col.key];
  return (
    <td style={{ ...baseTd, minWidth: '22ch', maxWidth: '52ch', lineHeight: 1.5 }}>
      {text ? cleanLabel(text) : ''}
    </td>
  );
}

/* ── Small filter pill (integration toggle). Mirrors the prov-chip look but is a
   real toggle button driven by tokens. ── */
function FilterPill({ active, onClick, dot, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '4px var(--s-3)',
        borderRadius: 'var(--r-pill)',
        border: `1px solid ${active ? 'var(--accent-weak-line)' : 'var(--hairline)'}`,
        background: active ? 'var(--accent-weak)' : 'var(--canvas)',
        color: active ? 'var(--accent)' : 'var(--ink-3)',
        fontSize: 'var(--t-2xs)',
        fontWeight: active ? 600 : 500,
        cursor: 'pointer',
        textTransform: 'capitalize',
        transition: 'background var(--dur-1) var(--ease), color var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease)',
      }}
    >
      {dot ? (
        <span
          aria-hidden="true"
          style={{ width: 7, height: 7, borderRadius: '50%', background: dot, flex: 'none' }}
        />
      ) : null}
      {children}
    </button>
  );
}
