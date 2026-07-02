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
  if (v == null || Number.isNaN(Number(v))) return '';
  return Number(v).toFixed(3);
}

/* ── Shared atoms, reused by BOTH the wide table and the narrow stacked layout so
   the two never drift. ── */
function EntailBadge({ icon }) {
  const meta = entailMeta(icon);
  return (
    <span  title={meta.label} aria-label={meta.label}>
      {meta.glyph}
    </span>
  );
}

function SourceTag({ integration }) {
  if (!integration) return <span ></span>;
  return (
    <span >
      <span  aria-hidden="true"  />
      <span >{cleanLabel(integration)}</span>
    </span>
  );
}

function ScoreText({ value, icon }) {
  const meta = entailMeta(icon);
  return (
    <span >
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
    <li >
      <div >
        <span >
          {ref ? <CiteChip refId={ref} nodeId={row?.node_id} onOpen={onOpenCitation} /> : null}
        </span>
        <EntailBadge icon={row?.entail_icon} />
      </div>
      {claim ? <p >{claim}</p> : null}
      <div >
        <SourceTag integration={row?.integration} />
        {when ? <span >{when}</span> : null}
        <span  />
        <span >
          <span >Score</span>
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
    <div >
{(block?.title || block?.reason) ? (
        <div >
          {block?.title ? <h3 >{cleanLabel(block.title)}</h3> : null}
          {block?.reason ? <p >{cleanLabel(block.reason)}</p> : null}
        </div>
      ) : null}

      {/* ── Controls: integration filter (quiet toggles) + a count.
          Sort lives on the Score header. ── */}
      <div >
        <div >
          <FilterPill active={filter === 'all'} onClick={() => setFilter('all')}>
            All
          </FilterPill>
          {integrations.map((it) => (
            <FilterPill key={it} active={filter === it} onClick={() => setFilter(it)} dot={intColor(it)}>
              {it}
            </FilterPill>
          ))}
        </div>
        <span >
          {visible.length} of {rows.length}
        </span>
      </div>

      {/* ── WIDE: the table (row hairlines only, NO outer box). Shown when the
          container is wide enough to hold all columns without crushing the claim;
          it can still scroll horizontally as a last resort, never clip. ── */}
      <div >
        <table >
          <thead>
            <tr>
              {columns.map((col) => {
                const sortable = col.type === 'score';
                const numeric = col.type === 'score';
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
                    title={sortable ? 'Sort by score' : undefined}
                  >
                    {cleanLabel(col.label)}
                    {sortable ? <span >{sortGlyph}</span> : null}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => (
              <tr key={row?.ref || row?.node_id || i} >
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
      <ul  role="list">
        {visible.map((row, i) => (
          <EvidenceCard key={row?.ref || row?.node_id || i} row={row} onOpenCitation={onOpenCitation} />
        ))}
      </ul>

      {/* Block-level citations — the sanctioned end-of-block footer hairline. */}
      {blockCitations.length ? (
        <div >
          <span >Cited</span>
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
      <td >
        {id ? <CiteChip refId={id} nodeId={row?.node_id} onOpen={onOpenCitation} /> : null}
      </td>
    );
  }

  if (col.type === 'integration') {
    const it = row?.[col.key];
    if (!it) {
      return <td ></td>;
    }
    return (
      <td >
        <span >
          <span  aria-hidden="true"  />
          <span >{cleanLabel(it)}</span>
        </span>
      </td>
    );
  }

  if (col.type === 'date') {
    const v = row?.[col.key];
    return (
      <td >
        {v || ''}
      </td>
    );
  }

  if (col.type === 'icon') {
    const meta = entailMeta(row?.[col.key]);
    return (
      <td >
        <span  title={meta.label} aria-label={meta.label}>
          {meta.glyph}
        </span>
      </td>
    );
  }

  if (col.type === 'score') {
    const raw = row?.[col.key];
    const meta = entailMeta(row?.entail_icon);
    return (
      <td >
        {fmtScore(raw)}
      </td>
    );
  }

  // Default: text (the claim). cleanLabel to strip any leaked markdown.
  const text = row?.[col.key];
  return (
    <td >
      {text ? cleanLabel(text) : ''}
    </td>
  );
}

function FilterPill({ active, onClick, dot, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      
    >
      {dot ? <span  aria-hidden="true"  /> : null}
      {children}
    </button>
  );
}

