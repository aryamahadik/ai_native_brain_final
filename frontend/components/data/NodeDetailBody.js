'use client';

import { useMemo, useState } from 'react';
import {
  toScalar, titleCase, integName, NODE_TYPE_LABEL, ROUTE_NAME, fmtNum, nodeColor,
  cleanLabel, factLabel, buildCompleteRows,
} from '@/lib/kgNode';

/* ─────────────────────────────────────────────────────────────────────────────
   NodeDetailBody — ONE premium, complete node-detail body, shared by BOTH the Data
   table Drawer and the validation-graph side sheet, so a click on any node / data
   point shows the SAME defined, aligned detail for all 18 integrations.

   It is layout-neutral (a padding-less flex column) — the host supplies the chrome
   (the Drawer header, or the graph aside's header). Reads everything from the fetched
   `detail` (`/api/graph/node/{id}`), so degree / stream / lane are always authoritative.
   ──────────────────────────────────────────────────────────────────────────── */

function Meta({ k, v }) {
  return (
    <div className="col gap1">
      <span className="metric__label">{k}</span>
      <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{v}</span>
    </div>
  );
}

// key / value row — key left (faint), value right (mono), long values wrap instead of overflowing.
// The dotted source path rides on `title`, so a reader can always see exactly where a value came
// from without that path cluttering every line.
function KV({ rows }) {
  if (!rows.length) return null;
  return (
    <div className="col gap1">
      {rows.map(([k, v, path], i) => (
        <div className="row between kg-kv" style={{ gap: 14, alignItems: 'flex-start' }} key={`${path || k}-${i}`} title={path || k}>
          <span className="faint" style={{ fontSize: 'var(--t-xs)', flex: 'none' }}>{k}</span>
          <span className="mono" style={{ fontSize: 'var(--t-xs)', textAlign: 'right', wordBreak: 'break-word', minWidth: 0 }}>{v}</span>
        </div>
      ))}
    </div>
  );
}

/* A field list that stays readable at 99 rows: the most-looked-for fields are shown, the tail is
   one click away. Collapsing beats scrolling here — the important properties are ranked to the
   top, so an expander hides only the long plumbing tail, never the answer you came for. */
const FIELD_PREVIEW = 12;
function FieldSection({ label, rows }) {
  const [open, setOpen] = useState(false);
  const hidden = rows.length - FIELD_PREVIEW;
  const shown = open || hidden <= 0 ? rows : rows.slice(0, FIELD_PREVIEW);
  return (
    <div className="field">
      <span className="label">
        {label}
        <span className="faint mono" style={{ marginLeft: 6, fontSize: 'var(--t-2xs)' }}>{rows.length}</span>
      </span>
      <KV rows={shown} />
      {hidden > 0 && (
        <button type="button" className="kg-more" onClick={() => setOpen((o) => !o)}>
          {open ? 'Show less' : `Show ${hidden} more field${hidden === 1 ? '' : 's'}`}
        </button>
      )}
    </div>
  );
}

export default function NodeDetailBody({ detail, loading, onNavigate }) {
  const node = detail?.node || {};
  const src = detail?.source || {};

  // The COMPLETE record: curated fields + every raw-payload leaf they don't already cover.
  // `payloadRows` used to be `fieldRows.length ? [] : buildPayloadRows(src)` — the payload was
  // hidden whenever ANY curated field existed, which silently suppressed Jira's ~99 real
  // properties (reporter / key / priority) because Jira happens to have 5 shallow curated keys.
  const { fields: fieldRows, extra: payloadRows } = useMemo(
    () => buildCompleteRows(src), [src.structured_fields, src.payload],
  );
  const factRows = useMemo(() => (
    (detail?.facts || []).slice(0, 40).map((f) => [factLabel(f), toScalar(f.value)]).filter(([, v]) => v != null && v !== '')
  ), [detail?.facts]);
  const neighbors = useMemo(() => [
    ...(detail?.outbound || []).map((e) => ({ ...e, dir: 'out' })),
    ...(detail?.inbound || []).map((e) => ({ ...e, dir: 'in' })),
  ].filter((e) => e.id).slice(0, 60), [detail]);

  if (loading && !detail) {
    return (
      <div className="col gap2">
        <div className="skel" style={{ height: 14 }} />
        <div className="skel" style={{ height: 14, width: '82%' }} />
        <div className="skel" style={{ height: 14, width: '68%' }} />
      </div>
    );
  }
  if (!detail || detail.error || !detail.node) {
    return <div className="muted" style={{ fontSize: 'var(--t-sm)' }}>Could not load this record.</div>;
  }

  return (
    <div className="col gap4">
      {/* META GRID — Type · Integration · Stream · Lane · Entity type · Connections · Mentions · Members */}
      <div className="row gap4" style={{ flexWrap: 'wrap', rowGap: 12 }}>
        {node.node_type && <Meta k="Type" v={NODE_TYPE_LABEL[node.node_type] || titleCase(node.node_type)} />}
        {node.integration && <Meta k="Integration" v={integName(node.integration)} />}
        {node.stream && <Meta k="Stream" v={titleCase(node.stream)} />}
        {node.route && <Meta k="Lane" v={ROUTE_NAME[node.route] || node.route} />}
        {node.entity_type && <Meta k="Entity type" v={titleCase(node.entity_type)} />}
        {node.degree != null && <Meta k="Connections" v={fmtNum(node.degree)} />}
        {node.source_count != null && <Meta k="Mentions" v={fmtNum(node.source_count)} />}
        {node.member_count != null && <Meta k="Members" v={fmtNum(node.member_count)} />}
        {src.external_id && <Meta k="External ID" v={String(src.external_id)} />}
      </div>

      {/* SIGNAL TEXT */}
      {src.normalized_text && (
        <div className="field">
          <span className="label">Signal text</span>
          <p style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55, margin: 0 }}>{src.normalized_text}</p>
        </div>
      )}

      {/* INTEGRATION FIELDS — the record's REAL properties, fully flattened (Jira
          fields.reporter.displayName, Stripe metadata.*, …), most-looked-for first. */}
      {fieldRows.length > 0 && (
        <FieldSection label={`${integName(node.integration) || 'Integration'} fields`} rows={fieldRows} />
      )}
      {payloadRows.length > 0 && (
        <FieldSection label="Source payload" rows={payloadRows} />
      )}

      {/* ENTITY — resolved-from mentions + aliases */}
      {Array.isArray(src.resolved_from) && src.resolved_from.length > 0 && (
        <div className="field">
          <span className="label">Resolved from {src.resolved_from.length} mention{src.resolved_from.length > 1 ? 's' : ''}</span>
          <div className="tchip-row">
            {src.resolved_from.slice(0, 40).map((m, i) => (
              <span className="tchip" key={i} title={[m.mention_type, m.method].filter(Boolean).join(' · ')}>{m.mention_text}</span>
            ))}
          </div>
        </div>
      )}
      {Array.isArray(src.aliases) && src.aliases.length > 0 && (
        <div className="field">
          <span className="label">Aliases</span>
          <div className="tchip-row">{src.aliases.slice(0, 30).map((a, i) => <span className="tchip" key={i}>{toScalar(a)}</span>)}</div>
        </div>
      )}

      {/* TOPIC / UMBRELLA — keywords + members + subtopics */}
      {Array.isArray(src.keywords) && src.keywords.length > 0 && (
        <div className="field">
          <span className="label">Keywords</span>
          <div className="tchip-row">{src.keywords.slice(0, 30).map((k, i) => <span className="tchip" key={i}>{cleanLabel(String(k))}</span>)}</div>
        </div>
      )}
      {Array.isArray(src.members) && src.members.length > 0 && (
        <div className="field">
          <span className="label">Members ({fmtNum(node.member_count ?? src.members.length)})</span>
          <div className="col gap1">
            {src.members.slice(0, 40).map((m, i) => (
              <div className="tres" key={i} style={{ width: '100%' }}>
                <span className="dot" style={{ background: nodeColor({ node_type: 'signal', integration: m.integration }), flex: 'none' }} />
                <span style={{ fontSize: 'var(--t-xs)', minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cleanLabel(m.label)}</span>
                {m.integration && <span className="faint mono" style={{ fontSize: 'var(--t-2xs)', flex: 'none' }}>{integName(m.integration)}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      {Array.isArray(src.affinity_members) && src.affinity_members.length > 0 && (
        <div className="field">
          <span className="label">Context links · not verified members</span>
          <div className="col gap1">
            {src.affinity_members.slice(0, 30).map((m, i) => (
              <div className="tres" key={i} style={{ width: '100%' }} title="Nearest-topic retrieval context; it does not assert topic membership.">
                <span className="dot" style={{ background: 'var(--amber, #d9901a)', flex: 'none' }} />
                <span style={{ fontSize: 'var(--t-xs)', minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cleanLabel(m.label)}</span>
                {typeof m.score === 'number' && <span className="faint mono" style={{ fontSize: 'var(--t-2xs)', flex: 'none' }}>{m.score.toFixed(2)}</span>}
                {m.integration && <span className="faint mono" style={{ fontSize: 'var(--t-2xs)', flex: 'none' }}>{integName(m.integration)}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      {Array.isArray(src.subtopics) && src.subtopics.length > 0 && (
        <div className="field">
          <span className="label">Subtopics</span>
          <div className="tchip-row">{src.subtopics.slice(0, 30).map((s, i) => <span className="tchip" key={i}>{cleanLabel(typeof s === 'string' ? s : s?.label)}</span>)}</div>
        </div>
      )}

      {/* FACTS — correctly labelled via evidence_span (fixes the "Has Status ×3" collapse) */}
      {factRows.length > 0 && (
        <div className="field">
          <span className="label">Facts</span>
          <KV rows={factRows} />
        </div>
      )}

      {/* CONNECTIONS — merged inbound + outbound, colored dots, friendly predicate, clickable */}
      {neighbors.length > 0 && (
        <div className="field">
          <span className="label">Connections ({neighbors.length})</span>
          <div className="col gap1">
            {neighbors.map((e, i) => (
              <button
                key={i}
                type="button"
                className="tres"
                style={{ cursor: 'pointer', width: '100%', textAlign: 'left', gap: 8 }}
                onClick={() => onNavigate?.(e)}
              >
                <span className="dot" style={{ background: nodeColor(e), flex: 'none' }} />
                <span className="muted mono" style={{ fontSize: 'var(--t-2xs)', flex: 'none' }}>
                  {e.dir === 'out' ? '→' : '←'} {(e.predicate || e.edge_type || '').toLowerCase().replace(/_/g, ' ')}
                </span>
                <span style={{ fontSize: 'var(--t-xs)', minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-strong)' }}>
                  {cleanLabel(e.label)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* RAW PAYLOAD — the complete original integration record */}
      {src.payload && (
        <details className="field">
          <summary className="label" style={{ cursor: 'pointer', listStyle: 'revert' }}>Raw payload</summary>
          <pre className="mono" style={{ fontSize: 'var(--t-micro)', whiteSpace: 'pre-wrap', background: 'var(--fill-2)', padding: 10, borderRadius: 'var(--r-md)', overflow: 'auto', marginTop: 6, maxHeight: 340 }}>
            {JSON.stringify(src.payload, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
