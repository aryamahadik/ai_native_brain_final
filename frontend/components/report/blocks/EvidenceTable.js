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

/* How many rows to show before the inline "Show all N claims" toggle — exactly
   like the timeline's show-all affordance, collapsed by default so the table is
   never an endless-scroll wall. */
const DEFAULT_VISIBLE = 4;

/* entail_icon → shared .rb-entail tone + glyph. confirms = ✓ (success),
   correlates = ⚠ (warning), insufficient / anything else = ? (muted). The badge
   styling lives in report.css — here we only pick the tone class + glyph. */
const ENTAIL = {
  confirms: { tone: 'confirms', glyph: '✓', label: 'Entailed by source' },
  correlates: { tone: 'correlates', glyph: '⚠', label: 'Correlated, not entailed' },
  insufficient: { tone: 'insufficient', glyph: '?', label: 'Insufficient support' },
};
function entailMeta(icon) {
  return ENTAIL[icon] || ENTAIL.insufficient;
}

/* Format an nli_score (0–1) to 2 dp, tabular. Missing → em-dash. */
function fmtScore(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toFixed(2);
}

export default function EvidenceTable({ block, onOpenCitation }) {
  const rows = Array.isArray(block?.rows) ? block.rows : [];
  const columns = Array.isArray(block?.columns) && block.columns.length ? block.columns : DEFAULT_COLUMNS;

  // Distinct integrations present in the rows (skip null/empty), stable order.
  const integrations = useMemo(() => {
    const seen = [];
    for (const r of rows) {
      const it = r?.integration;
      if (it && !seen.includes(it)) seen.push(it);
    }
    return seen;
  }, [rows]);

  // How many claims are actually ENTAILED by their source (entail_icon ===
  // 'confirms'). A small grounded affordance — never invented; it's just a count
  // of the rows already shown. 0 → no badge (don't tout an empty verification).
  const verifiedCount = useMemo(
    () => rows.reduce((n, r) => (r?.entail_icon === 'confirms' ? n + 1 : n), 0),
    [rows],
  );

  // Client UI state: filter by integration, sort by nli_score, expand to all rows.
  const [filter, setFilter] = useState('all');
  // sort: null = original order; 'desc' / 'asc' = by nli_score.
  const [sortDir, setSortDir] = useState(null);
  const [showAll, setShowAll] = useState(false);

  // Full filtered+sorted set (drives the count + the toggle threshold).
  const filteredSorted = useMemo(() => {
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

  // Capped to DEFAULT_VISIBLE unless the user expands — never an inline wall.
  const visible = useMemo(
    () => (showAll ? filteredSorted : filteredSorted.slice(0, DEFAULT_VISIBLE)),
    [filteredSorted, showAll],
  );

  const hiddenCount = filteredSorted.length - visible.length;

  if (!rows.length) return null;

  const toggleSort = () =>
    setSortDir((d) => (d === 'desc' ? 'asc' : d === 'asc' ? null : 'desc'));

  const sortGlyph = sortDir === 'desc' ? '↓' : sortDir === 'asc' ? '↑' : '↕';

  return (
    <div className="rb-evtable">
      <Styles />

      {(block?.title || block?.reason) ? (
        <div className="rb-evtable-head">
          {block?.title ? <h3 className="rb-title">{cleanLabel(block.title)}</h3> : null}
          {block?.reason ? <p className="rb-reason">{cleanLabel(block.reason)}</p> : null}
        </div>
      ) : null}

      {/* ── Controls: integration filter (quiet toggles) + a count.
          Sort lives on the Score header. ── */}
      <div className="rb-evtable-controls">
        <div className="rb-evtable-filters">
          <FilterPill active={filter === 'all'} onClick={() => { setFilter('all'); setShowAll(false); }}>
            All
          </FilterPill>
          {integrations.map((it) => (
            <FilterPill
              key={it}
              active={filter === it}
              onClick={() => { setFilter(it); setShowAll(false); }}
              dot={intColor(it)}
            >
              {it}
            </FilterPill>
          ))}
        </div>
        {verifiedCount > 0 ? (
          <span
            className="rb-evtable-verified"
            title={`${verifiedCount} of ${rows.length} claims entailed by their source`}
          >
            <span className="rb-entail rb-entail--confirms" aria-hidden="true">✓</span>
            <span className="rb-evtable-verified-n rb-tnum">{verifiedCount}</span>
            <span className="rb-evtable-verified-w">verified</span>
          </span>
        ) : null}
      </div>

      {/* ── The table sits directly on the canvas — row hairlines are the only
          structure (no outer box). Single-line ellipsized cells; the wrapper
          scrolls horizontally at narrow widths rather than clipping text. ── */}
      <div className="rb-evtable-scroll">
        <table className="rb-evtable-table">
          <thead>
            <tr>
              {columns.map((col) => {
                const sortable = col.type === 'score';
                const numeric = col.type === 'score';
                return (
                  <th
                    key={col.key}
                    className={[
                      'rb-evtable-th',
                      numeric ? 'rb-evtable-th--num' : '',
                      col.type === 'text' ? 'rb-evtable-th--claim' : '',
                      sortable ? 'rb-evtable-th--sort' : '',
                      sortable && sortDir ? 'is-active' : '',
                    ].filter(Boolean).join(' ')}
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
                  >
                    {cleanLabel(col.label)}
                    {sortable ? <span className="rb-evtable-sortglyph">{sortGlyph}</span> : null}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => (
              <tr key={row?.ref || row?.node_id || i} className="rb-evtable-row">
                {columns.map((col) => (
                  <Cell key={col.key} col={col} row={row} onOpenCitation={onOpenCitation} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Inline show-all affordance (collapsed by default), mirroring the
          timeline's. Only appears when there is more than one screenful. ── */}
      {filteredSorted.length > DEFAULT_VISIBLE ? (
        <button
          type="button"
          className="rb-evtable-showall"
          onClick={() => setShowAll((s) => !s)}
          aria-expanded={showAll}
        >
          {showAll
            ? 'Show fewer'
            : `Show all ${filteredSorted.length} claim${filteredSorted.length === 1 ? '' : 's'}`}
          <span className="rb-evtable-showall-glyph" aria-hidden="true">{showAll ? '↑' : '↓'}</span>
        </button>
      ) : null}
    </div>
  );
}

/* ── A single cell, dispatched on the column type. Every cell is a single line —
   the claim ellipsizes with the full text in a title attribute. ── */
function Cell({ col, row, onOpenCitation }) {
  if (col.type === 'ref') {
    const id = row?.[col.key];
    return (
      <td className="rb-evtable-td rb-evtable-td--nowrap">
        {id ? <CiteChip refId={id} nodeId={row?.node_id} onOpen={onOpenCitation} /> : null}
      </td>
    );
  }

  if (col.type === 'integration') {
    const it = row?.[col.key];
    if (!it) {
      return <td className="rb-evtable-td rb-evtable-td--nowrap rb-evtable-td--muted">—</td>;
    }
    return (
      <td className="rb-evtable-td rb-evtable-td--nowrap">
        <span className="rb-evtable-src">
          <span className="rb-evtable-srcdot" aria-hidden="true" style={{ background: intColor(it) }} />
          <span className="rb-evtable-srcname">{cleanLabel(it)}</span>
        </span>
      </td>
    );
  }

  if (col.type === 'date') {
    const v = row?.[col.key];
    return (
      <td className="rb-evtable-td rb-evtable-td--nowrap rb-evtable-td--when rb-mono rb-tnum">
        {v || '—'}
      </td>
    );
  }

  if (col.type === 'icon') {
    const meta = entailMeta(row?.[col.key]);
    return (
      <td className="rb-evtable-td rb-evtable-td--nowrap rb-evtable-td--center">
        <span className={`rb-entail rb-entail--${meta.tone}`} title={meta.label} aria-label={meta.label}>
          {meta.glyph}
        </span>
      </td>
    );
  }

  if (col.type === 'score') {
    const raw = row?.[col.key];
    const meta = entailMeta(row?.entail_icon);
    return (
      <td className={`rb-evtable-td rb-evtable-td--num rb-evtable-score rb-mono rb-tnum rb-evtable-score--${meta.tone}`}>
        {fmtScore(raw)}
      </td>
    );
  }

  // Default: the claim — a SINGLE ellipsized line, full text in the title attr so
  // nothing is lost and the table never becomes a multi-line wall.
  const text = row?.[col.key] ? cleanLabel(row[col.key]) : '';
  return (
    <td className="rb-evtable-td rb-evtable-td--claim" title={text || undefined}>
      <span className="rb-evtable-claim">{text}</span>
    </td>
  );
}

/* ── Small filter toggle (integration). Speaks the shared pill language: quiet
   ghost by default (text + optional integration dot), and when active gets the
   accent-weak fill + a 1px accent border (the report's "selected" affordance). ── */
function FilterPill({ active, onClick, dot, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rb-evtable-pill${active ? ' is-active' : ''}`}
    >
      {dot ? <span className="rb-evtable-pilldot" aria-hidden="true" style={{ background: dot }} /> : null}
      {children}
    </button>
  );
}

/* Scoped styling — report.css is the FOUNDATION's file, so this renderer carries
   its own bespoke CSS under the rb-evtable* namespace and only APPLIES the shared
   .rb-* classes (never redefines them). Apple tokens only; the global
   reduced-motion guard collapses every transition here automatically. */
function Styles() {
  return (
    <style jsx global>{`
      .rb-evtable { display: flex; flex-direction: column; }
      .rb-evtable-head { display: flex; flex-direction: column; gap: var(--s-1); margin-bottom: var(--s-3); }

      /* ── CONTROLS ──────────────────────────────────────────────── */
      .rb-evtable-controls {
        display: flex;
        align-items: center;
        gap: var(--s-2) var(--s-3);
        flex-wrap: wrap;
        margin-bottom: var(--s-2);
      }
      .rb-evtable-filters { display: flex; align-items: center; gap: var(--s-1); flex-wrap: wrap; }
      /* the right-hand "✓ N verified" affordance, pushed to the trailing edge. */
      .rb-evtable-verified {
        margin-left: auto;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: var(--t-2xs);
        color: var(--ink-3);
        white-space: nowrap;
      }
      /* the shared entail badge is 18px; shrink it here so the affordance stays a
         quiet inline tag, not a loud round chip. */
      .rb-evtable-verified .rb-entail { width: 14px; height: 14px; font-size: 9px; }
      .rb-evtable-verified-n { font-weight: 600; color: var(--success); }
      .rb-evtable-verified-w { color: var(--ink-4); }

      /* Filter toggle — quiet ghost; active = accent-weak fill + 1px accent border
         (the shared pill metric: h22, pill radius, t-2xs). */
      .rb-evtable-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 22px;
        padding: 0 10px;
        border-radius: var(--r-pill);
        border: 1px solid transparent;
        background: transparent;
        color: var(--ink-3);
        font-size: var(--t-2xs);
        font-weight: 500;
        letter-spacing: -0.005em;
        text-transform: capitalize;
        white-space: nowrap;
        cursor: pointer;
        transition: background var(--dur-1) var(--ease), color var(--dur-1) var(--ease),
          border-color var(--dur-1) var(--ease);
      }
      .rb-evtable-pill:hover { background: var(--pearl); color: var(--ink-2); }
      .rb-evtable-pill.is-active {
        background: var(--accent-weak);
        border-color: color-mix(in srgb, var(--accent) 30%, transparent);
        color: var(--accent);
        font-weight: 600;
      }
      .rb-evtable-pill.is-active:hover { background: var(--accent-weak); color: var(--accent); }
      .rb-evtable-pill:focus-visible { outline: none; box-shadow: var(--ring); }
      .rb-evtable-pilldot { width: 7px; height: 7px; border-radius: 50%; flex: none; }

      /* ── TABLE ─────────────────────────────────────────────────── */
      /* Sits directly on the canvas: row hairlines are the only structure — no
         outer box, no card, no shadow. The wrapper scrolls horizontally at narrow
         widths instead of clipping any cell. */
      .rb-evtable-scroll { overflow-x: auto; }
      .rb-evtable-table {
        width: 100%;
        border-collapse: collapse;
        table-layout: auto;
      }

      /* Header: sentence-case, NOT inverted/all-caps; the stronger --ink-2 over the
         --ink-3 body cells, separated by a single emphasized hairline. */
      .rb-evtable-th {
        text-align: left;
        padding: 0 var(--s-3) var(--s-1);
        font-size: var(--t-xs);
        font-weight: 600;
        letter-spacing: -0.006em;
        color: var(--ink-2);
        border-bottom: 1px solid var(--hairline-strong);
        white-space: nowrap;
        vertical-align: bottom;
      }
      .rb-evtable-th:first-child { padding-left: 0; }
      .rb-evtable-th--num { text-align: right; }
      /* the claim header carries the flex width so the metadata columns hug content
         and the table stays compact. */
      .rb-evtable-th--claim { width: 100%; }
      .rb-evtable-th--sort { cursor: pointer; user-select: none; transition: color var(--dur-1) var(--ease); }
      .rb-evtable-th--sort:hover { color: var(--ink); }
      .rb-evtable-sortglyph { margin-left: 4px; opacity: 0.5; font-weight: 600; }
      .rb-evtable-th--sort.is-active .rb-evtable-sortglyph { opacity: 1; color: var(--accent); }

      /* Rows: tight single-line cells, hairline between rows only, last row clean. */
      .rb-evtable-row { transition: background var(--dur-1) var(--ease); }
      .rb-evtable-row:hover { background: var(--pearl); }
      .rb-evtable-td {
        padding: var(--s-1) var(--s-3);
        vertical-align: middle;
        font-size: var(--t-sm);
        line-height: 1.4;
        color: var(--ink-3);
        border-bottom: 1px solid var(--hairline);
        white-space: nowrap;
      }
      .rb-evtable-td:first-child { padding-left: 0; }
      .rb-evtable-row:last-child .rb-evtable-td { border-bottom: none; }
      .rb-evtable-td--nowrap { white-space: nowrap; }
      .rb-evtable-td--center { text-align: center; }
      .rb-evtable-td--muted { color: var(--ink-4); }

      /* The claim is the primary content → lift it to --ink-2, but it's a SINGLE
         ellipsized line (full text in the title attr). max-width keeps the table
         from stretching; min-width keeps it readable; overflow → ellipsis. */
      .rb-evtable-td--claim { color: var(--ink-2); }
      .rb-evtable-claim {
        display: block;
        max-width: 52ch;
        min-width: 14ch;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .rb-evtable-td--when { color: var(--ink-4); }

      /* Source: integration dot + capitalized name. */
      .rb-evtable-src { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
      .rb-evtable-srcdot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
      .rb-evtable-srcname { color: var(--ink-2); text-transform: capitalize; }

      /* Score: tabular mono, right-aligned, tinted by the row's entail tone so the
         number echoes the ✓/⚠/? verdict. */
      .rb-evtable-td--num { text-align: right; }
      .rb-evtable-score { font-weight: 600; color: var(--ink-3); }
      .rb-evtable-score--confirms { color: var(--success); }
      .rb-evtable-score--correlates { color: var(--warning); }
      .rb-evtable-score--insufficient { color: var(--ink-4); }

      /* ── SHOW-ALL TOGGLE ───────────────────────────────────────────
         A quiet inline text affordance (no box) directly under the table —
         mirrors the timeline's show-all. */
      .rb-evtable-showall {
        align-self: flex-start;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        margin-top: var(--s-2);
        padding: 0;
        border: none;
        background: transparent;
        color: var(--accent);
        font-size: var(--t-xs);
        font-weight: 500;
        letter-spacing: -0.005em;
        cursor: pointer;
        transition: color var(--dur-1) var(--ease);
      }
      .rb-evtable-showall:hover { color: var(--accent); opacity: 0.78; }
      .rb-evtable-showall:focus-visible { outline: none; box-shadow: var(--ring); border-radius: var(--r-xs); }
      .rb-evtable-showall-glyph { font-weight: 600; opacity: 0.7; }
    `}</style>
  );
}
