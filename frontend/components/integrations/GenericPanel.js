'use client';
// Reference integration panel + fallback for any integration without a bespoke panel yet.
// This is the EXEMPLAR the 18 bespoke panels (panels/<slug>.js) follow: compose the shared
// primitives (ConnectForm, StreamToggles, SyncControls, AutoSyncDropdown, ActivityGraph) into a
// connect → choose streams → sync flow, then add integration-specific touches.
//
// PANEL CONTRACT — default-export a component taking:
//   { integration, connection, onClose, refresh }
//     integration : catalog entry { slug, name, icon, category, auth_type, auth_fields,
//                    api_base_url_options, pagination, rate_limit_note, docs_url, dlt_source, streams[] }
//     connection  : { id, status, schedule, has_credentials, streams[], last_sync_at, ... } | null
//     onClose()   : close the panel
//     refresh()   : re-fetch catalog+connection after a change (connect/toggle/sync/schedule)

import { ConnectForm, StreamToggles, SyncControls, AutoSyncDropdown, ActivityGraph, StatusPill } from './shared';

export default function GenericPanel({ integration, connection, onClose, refresh }) {
  if (!integration) return null;
  const letter = (integration.slug || '?').charAt(0).toUpperCase();
  return (
    <div className="ig-panel">
      <div className="ig-panel-head">
        <span className="ig-panel-logo" data-slug={integration.slug}>{letter}</span>
        <div className="ig-panel-title-wrap">
          <div className="ig-panel-title">{integration.name || integration.slug}</div>
          <div className="ig-panel-sub">{integration.category} · {integration.dlt_source} source</div>
        </div>
        <StatusPill status={connection?.status} label={connection?.has_credentials ? (connection.status || 'active') : 'not connected'} />
        <button className="ig-panel-close" onClick={onClose} aria-label="Close">
          <svg className="ic" aria-hidden="true"><use href="#i-x" /></svg>
        </button>
      </div>

      {integration.description && <p className="ig-panel-desc">{integration.description}</p>}

      <div className="ig-panel-grid">
        <section className="ig-panel-col">
          <ConnectForm integration={integration} connection={connection} onSaved={refresh} />
          <div className="ig-panel-row">
            <SyncControls connection={connection} onSynced={refresh} />
            <AutoSyncDropdown connection={connection} onChanged={refresh} />
          </div>
          <div className="ig-panel-activity">
            <div className="ig-panel-activity-head">Sync activity</div>
            <ActivityGraph connectionId={connection?.id} />
          </div>
        </section>
        <section className="ig-panel-col">
          <StreamToggles integration={integration} connection={connection} onChanged={refresh} />
        </section>
      </div>

      <div className="ig-panel-foot">
        {integration.pagination && <span>pagination: {integration.pagination}</span>}
        {integration.rate_limit_note && <span>rate limit: {integration.rate_limit_note}</span>}
        {integration.docs_url && <a href={integration.docs_url} target="_blank" rel="noreferrer">API docs ↗</a>}
      </div>
    </div>
  );
}
