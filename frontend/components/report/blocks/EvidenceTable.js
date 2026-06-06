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

/* Format an nli_score (0–1) to 3 dp, tabular. Missing → em-dash. */
function fmtScore(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toFixed(3);
}

/* ── Shared atoms, reused by BOTH the wide table and the narrow stacked layout so
   the two never drift. ── */
function EntailBadge({ icon }) {
  const meta = entailMeta(icon);
  return (
    <span className={`rb-entail rb-entail--${meta.tone}`} title={meta.label} aria-label={meta.label}>
      {meta.glyph}
    </span>
  );
}

function SourceTag({ integration }) {
  if (!integration) return <span className="rb-evtable-src rb-evtable-src--muted">—</span>;
  return (
    <span className="rb-evtable-src">
      <span className="rb-evtable-srcdot" aria-hidden="true" style={{ background: intColor(integration) }} />
      <span className="rb-evtable-srcname">{cleanLabel(integration)}</span>
    </span>
  );
}

function ScoreText({ value, icon }) {
  const meta = entailMeta(icon);
  return (
    <span className={`rb-evtable-score rb-mono rb-tnum rb-evtable-score--${meta.tone}`}>
      {fmtScore(value)}
    </span>
  );
}

/* ── A single evidence row as a STACKED card (narrow column). Reads top-down:
   [ref · check]  ·  claim sentence  ·  [source · when · score] — comfortable,
   nothing clipped, no horizontal scroll-hunting. ── */
function EvidenceCard({ row, onOpenCitation }) {
  const ref = row?.ref;
  const claim = row?.claim ? cleanLabel(row.claim) : '';
  const when = row?.timestamp;
  return (
    <li className="rb-evcard">
      <div className="rb-evcard-head">
        <span className="rb-evcard-ref">
          {ref ? <CiteChip refId={ref} nodeId={row?.node_id} onOpen={onOpenCitation} /> : null}
        </span>
        <EntailBadge icon={row?.entail_icon} />
      </div>
      {claim ? <p className="rb-evcard-claim">{claim}</p> : null}
      <div className="rb-evcard-meta">
        <SourceTag integration={row?.integration} />
        {when ? <span className="rb-evcard-when rb-mono rb-tnum">{when}</span> : null}
        <span className="rb-evcard-spacer" />
        <span className="rb-evcard-scorewrap">
          <span className="rb-evcard-scorelabel">Score</span>
          <ScoreText value={row?.nli_score} icon={row?.entail_icon} />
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
          <FilterPill active={filter === 'all'} onClick={() => setFilter('all')}>
            All
          </FilterPill>
          {integrations.map((it) => (
            <FilterPill key={it} active={filter === it} onClick={() => setFilter(it)} dot={intColor(it)}>
              {it}
            </FilterPill>
          ))}
        </div>
        <span className="rb-evtable-count rb-mono rb-tnum">
          {visible.length} of {rows.length}
        </span>
      </div>

      {/* ── WIDE: the table (row hairlines only, NO outer box). Shown when the
          container is wide enough to hold all columns without crushing the claim;
          it can still scroll horizontally as a last resort, never clip. ── */}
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

      {/* ── NARROW: a stacked card list. Same filtered/sorted rows, but each is a
          comfortable top-down record so nothing clips in a chat-width column. The
          container query in <Styles> picks ONE of the two. ── */}
      <ul className="rb-evtable-cards" role="list">
        {visible.map((row, i) => (
          <EvidenceCard key={row?.ref || row?.node_id || i} row={row} onOpenCitation={onOpenCitation} />
        ))}
      </ul>

      {/* Block-level citations — the sanctioned end-of-block footer hairline. */}
      {blockCitations.length ? (
        <div className="rb-foot">
          <span className="rb-evtable-citelabel">Cited</span>
          {blockCitations.map((c) => (
            <CiteChip key={c} refId={c} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ── A single cell, dispatched on the column type. ── */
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
      <td className="rb-evtable-td rb-evtable-td--nowrap">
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

  // Default: text (the claim). cleanLabel to strip any leaked markdown.
  const text = row?.[col.key];
  return (
    <td className="rb-evtable-td rb-evtable-td--claim">
      {text ? cleanLabel(text) : ''}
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
      /* container-typed so the table↔cards switch tracks the ACTUAL column width
         (chat bubble / page), not the viewport. */
      .rb-evtable { display: flex; flex-direction: column; container-type: inline-size; }
      .rb-evtable-head { display: flex; flex-direction: column; gap: var(--s-1); margin-bottom: var(--s-4); }

      /* ── CONTROLS ──────────────────────────────────────────────── */
      .rb-evtable-controls {
        display: flex;
        align-items: center;
        gap: var(--s-3);
        flex-wrap: wrap;
        margin-bottom: var(--s-4);
      }
      .rb-evtable-filters { display: flex; align-items: center; gap: var(--s-1); flex-wrap: wrap; }
      .rb-evtable-count { margin-left: auto; font-size: var(--t-2xs); color: var(--ink-4); }

      /* Filter toggle — quiet ghost; active = accent-weak fill + 1px accent border
         (the shared pill metric: h20, pill radius, t-2xs). */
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

      /* ── RESPONSIVE SWITCH ─────────────────────────────────────────
         WIDE (default): the table shows, the stacked cards hide.
         NARROW (container < 560px): the cards show, the table hides — so a
         chat-width column reads top-down with no clipped/cut-off text. */
      .rb-evtable-cards { display: none; }
      @container (max-width: 559px) {
        .rb-evtable-scroll { display: none; }
        .rb-evtable-cards { display: flex; }
      }

      /* ── TABLE ─────────────────────────────────────────────────── */
      /* Sits directly on the canvas: row hairlines are the only structure —
         no outer box, no card, no shadow. */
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
        padding: 0 var(--s-4) var(--s-2);
        font-size: var(--t-xs);
        font-weight: 600;
        letter-spacing: -0.006em;
        color: var(--ink-2);
        border-bottom: 1px solid var(--hairline-strong);
        white-space: nowrap;
        vertical-align: bottom;
      }
      .rb-evtable-th--num { text-align: right; }
      .rb-evtable-th--sort { cursor: pointer; user-select: none; transition: color var(--dur-1) var(--ease); }
      .rb-evtable-th--sort:hover { color: var(--ink); }
      .rb-evtable-sortglyph { margin-left: 4px; opacity: 0.5; font-weight: 600; }
      .rb-evtable-th--sort.is-active .rb-evtable-sortglyph { opacity: 1; color: var(--accent); }

      /* Rows: comfortable cells, hairline between rows only, last row clean. */
      .rb-evtable-row { transition: background var(--dur-1) var(--ease); }
      .rb-evtable-row:hover { background: var(--pearl); }
      .rb-evtable-td {
        padding: var(--s-3) var(--s-4);
        vertical-align: top;
        font-size: var(--t-sm);
        line-height: 1.5;
        color: var(--ink-3);
        border-bottom: 1px solid var(--hairline);
      }
      .rb-evtable-row:last-child .rb-evtable-td { border-bottom: none; }
      .rb-evtable-td--nowrap { white-space: nowrap; }
      .rb-evtable-td--muted { color: var(--ink-4); }

      /* The claim is the primary content → lift it to --ink-2 (over the --ink-3
         metadata cells) and give it a comfortable reading width. */
      .rb-evtable-td--claim {
        color: var(--ink-2);
        min-width: 24ch;
        max-width: 54ch;
      }
      .rb-evtable-td--when { color: var(--ink-4); }

      /* Source: integration dot + capitalized name. */
      .rb-evtable-src { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
      .rb-evtable-src--muted { color: var(--ink-4); }
      .rb-evtable-srcdot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
      .rb-evtable-srcname { color: var(--ink-2); text-transform: capitalize; }

      /* Score: tabular mono, right-aligned, tinted by the row's entail tone so the
         number echoes the ✓/⚠/? verdict. */
      .rb-evtable-td--num { text-align: right; }
      .rb-evtable-score { font-weight: 600; color: var(--ink-3); }
      .rb-evtable-score--confirms { color: var(--success); }
      .rb-evtable-score--correlates { color: var(--warning); }
      .rb-evtable-score--insufficient { color: var(--ink-4); }

      /* ── STACKED CARDS (narrow column) ─────────────────────────────
         Each row is a calm top-down record separated by a single hairline —
         no boxes, matching the table's hairline-only rhythm. Text wraps; the
         claim is the primary content; ref/check ride the header, source/when/
         score the footer meta line. ── */
      .rb-evtable-cards {
        flex-direction: column;
        list-style: none;
        margin: 0;
        padding: 0;
      }
      .rb-evcard {
        display: flex;
        flex-direction: column;
        gap: var(--s-2);
        padding: var(--s-4) 0;
        border-bottom: 1px solid var(--hairline);
      }
      .rb-evcard:first-child { padding-top: var(--s-1); }
      .rb-evcard:last-child { border-bottom: none; padding-bottom: 0; }
      .rb-evcard-head {
        display: flex;
        align-items: center;
        gap: var(--s-2);
      }
      .rb-evcard-ref { display: inline-flex; }
      /* the check badge sits at the right end of the header line */
      .rb-evcard-head .rb-entail { margin-left: auto; }
      .rb-evcard-claim {
        margin: 0;
        font-size: var(--t-sm);
        line-height: 1.55;
        color: var(--ink-2);
        letter-spacing: -0.004em;
      }
      .rb-evcard-meta {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: var(--s-1) var(--s-3);
        font-size: var(--t-xs);
      }
      .rb-evcard-when { color: var(--ink-4); font-size: var(--t-2xs); }
      .rb-evcard-spacer { flex: 1 1 auto; }
      .rb-evcard-scorewrap { display: inline-flex; align-items: baseline; gap: 6px; }
      .rb-evcard-scorelabel { font-size: var(--t-2xs); color: var(--ink-4); }

      /* Footer cite label (sits inside the shared .rb-foot hairline row). */
      .rb-evtable-citelabel {
        font-size: var(--t-2xs);
        color: var(--ink-4);
        margin-right: var(--s-1);
      }
    `}</style>
  );
}
