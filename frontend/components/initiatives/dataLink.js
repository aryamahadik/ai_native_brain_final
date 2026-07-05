'use client';
// Shared "open the Data section, filtered to THESE records" primitive for the Initiatives detail view.
//
// Every clickable number/signal in an initiative pane routes through here, reusing the exact
// mechanism the Identify signal-cluster "View records" button already uses: dispatch the app-wide
// `atmos-open-data-filter` CustomEvent → app/page.js switches to the Data section and passes the
// detail to <DataPage openFilters> → /api/data filters the KG node table.
//
// Two ID namespaces exist in the initiative data. Only ONE is browsable in the Data section:
//   • KG node ids  (== signal_clean signal ids, e.g. from clusters[].signal_ids, signals_list[].id,
//                    factor node_ids, investigation_evidence[].node_id) → real kg_nodes rows.
//   • captured "if_…" ids (chat/transcript/page signals in the initiative_files table) → NOT in the
//                    KG, so they must never be sent as node_ids (they'd return zero rows).
// kgSignalIds() strips the if_ ids so a number backed by captured signals never dangles a dead link.
import React from 'react';

// Keep only real KG signal/node ids: drop empties + the captured-signal `if_…` initiative_file ids.
export function kgSignalIds(ids) {
  const out = [];
  const seen = new Set();
  for (const raw of ids || []) {
    const s = raw == null ? '' : String(raw);
    if (!s || s.startsWith('if_') || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

// Flatten + dedup the signal_ids of a set of Identify clusters into one node_ids array.
export function clusterNodeIds(clusters) {
  const all = [];
  for (const c of clusters || []) {
    for (const id of (c && c.signal_ids) || []) all.push(id);
  }
  return kgSignalIds(all);
}

// The whole scoped signal set for an initiative: prefer the (larger, up-to-5000) cluster union,
// fall back to the display-capped signals_list. Both resolve to real kg_nodes ids.
export function allSignalIds(data) {
  const fromClusters = clusterNodeIds((data && data.clusters) || []);
  if (fromClusters.length) return fromClusters;
  return kgSignalIds(((data && data.signals_list) || []).map((s) => s && s.id));
}

// Does this filter resolve to at least one browsable record? Gates the clickable affordance so a
// "0 signals" / captured-only number stays inert (a plain, non-clickable value).
export function hasDataFilter(detail = {}) {
  if (!detail) return false;
  const len = (a) => (Array.isArray(a) ? a.filter(Boolean).length : 0);
  return !!(
    len(detail.nodeIds) || len(detail.integrations) || len(detail.streams) ||
    len(detail.entityTypes) || len(detail.nodeTypes) || detail.route || detail.q
  );
}

// Fire the app-wide "open Data filtered" event. Returns true when a filter was dispatched, false when
// there was nothing to browse (no-op guard — NEVER open the Data section unfiltered = the whole KG).
export function openDataFilter(detail = {}) {
  const clean = (a) => {
    const out = [];
    const seen = new Set();
    for (const raw of a || []) {
      const s = raw == null ? '' : String(raw);
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const nodeIds = clean(detail.nodeIds);
  const integrations = clean(detail.integrations);
  const streams = clean(detail.streams);
  const entityTypes = clean(detail.entityTypes);
  const nodeTypes = clean(detail.nodeTypes);
  const route = detail.route ? String(detail.route) : '';
  const q = detail.q ? String(detail.q) : '';
  if (!(nodeIds.length || integrations.length || streams.length || entityTypes.length || nodeTypes.length || route || q)) {
    return false;
  }
  const payload = { tab: detail.tab || 'signal', title: detail.title || '' };
  if (nodeIds.length) payload.nodeIds = nodeIds;
  if (integrations.length) payload.integrations = integrations;
  if (streams.length) payload.streams = streams;
  if (entityTypes.length) payload.entityTypes = entityTypes;
  if (nodeTypes.length) payload.nodeTypes = nodeTypes;
  if (route) payload.route = route;
  if (q) payload.q = q;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('atmos-open-data-filter', { detail: payload }));
  }
  return true;
}

// Spread these props onto an EXISTING element to make it redirect to Data (no layout wrapper, full
// keyboard a11y). Returns {} when the filter is empty, so the element stays inert. Merge the returned
// className with `iv-datalink` (see hasDataFilter) for the hover/focus affordance.
export function dataLinkProps(filter, opts = {}) {
  if (!hasDataFilter(filter)) return {};
  const title = opts.title || (filter && filter.title ? `View in Data · ${filter.title}` : 'View these records in the Data section');
  const go = (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    openDataFilter(filter);
  };
  return {
    role: 'button',
    tabIndex: 0,
    title,
    'aria-label': title,
    'data-datalink': '1',
    onClick: go,
    onKeyDown: (e) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); go(e); }
    },
  };
}

// A convenience wrapper for inline values: renders a clickable element when the filter is browsable,
// else a plain inert span. `as` picks the tag (default span). Extra className merges with iv-datalink.
export function DataLink({ filter, children, className = '', as = 'span', title, ...rest }) {
  const active = hasDataFilter(filter);
  const Tag = as;
  if (!active) {
    return <Tag className={className} {...rest}>{children}</Tag>;
  }
  const props = dataLinkProps(filter, { title });
  return (
    <Tag className={`iv-datalink ${className}`.trim()} {...props} {...rest}>
      {children}
    </Tag>
  );
}
