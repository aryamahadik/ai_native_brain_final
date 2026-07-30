'use client';
import React from 'react';
import Icon from './icons';

/**
 * The agent's tool trace, inside its own chat message.
 *
 * It reads from the MESSAGE ROW (`msg.agent_steps` / `msg.agent_status`), with the live websocket
 * steps merely overriding while a run is in flight. That ordering is deliberate: `_publish` is
 * fire-and-forget and a full connection queue silently drops the socket, so a websocket frame is never
 * a delivery guarantee — the persisted row is. A reload, a reconnect, or a second device therefore
 * shows the true state of a run instead of an empty box.
 *
 * Collapsed by default while running (one live line), expandable once done — a channel is a shared
 * space and a 12-step trace expanded by default would push everyone else's messages off screen.
 */

// Only names that actually exist in ./icons.js — an unknown name renders blank, so this map is
// deliberately restricted to the real set (arrowr at attach bell check chevron compose copy download
// edit file forward hash hashplus lock megaphone members message more pin plus quote reactadd reply
// search send smiley spark target trash x).
const KIND_ICON = {
  count: 'hash', kg_count: 'hash', breakdown: 'hash', kg_breakdown: 'hash',
  reading: 'file', lc_read_thread: 'file', read_doc: 'file', doc: 'file',
  memory_search: 'search', search: 'search', lc_search_channel: 'search', search_docs: 'search',
  web_query: 'target', web_read: 'target', web_sources: 'target',
  tool: 'spark', integration: 'spark',
};

function stepIcon(s) {
  const k = String((s && s.kind) || '').toLowerCase();
  return KIND_ICON[k] || 'spark';
}

export default function AgentTrace({ status, steps }) {
  const [open, setOpen] = React.useState(false);
  const list = Array.isArray(steps) ? steps.filter(Boolean) : [];
  const running = status === 'thinking';

  if (!running && !list.length) return null;

  const last = list.length ? list[list.length - 1] : null;

  return (
    <div className="lc-agent-trace">
      <button
        type="button"
        className="lc-agent-trace__head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {running ? <span className="lc-agent-trace__spin" aria-hidden="true" /> : (
          <Icon name={status === 'done' ? 'check' : 'spark'} size={13} />
        )}
        <span className="lc-agent-trace__label">
          {running
            ? ((last && last.title) || 'Thinking…')
            : `${list.length} step${list.length === 1 ? '' : 's'}`}
        </span>
        {!!list.length && (
          <span className={`lc-agent-trace__chev${open ? ' is-open' : ''}`} aria-hidden="true">
            <Icon name="chevron" size={13} />
          </span>
        )}
      </button>
      {open && !!list.length && (
        <ol className="lc-agent-trace__list">
          {list.map((s, i) => (
            <li key={i}>
              <span className="lc-agent-trace__ico" aria-hidden="true"><Icon name={stepIcon(s)} size={12} /></span>
              <span className="lc-agent-trace__t">{s.title || 'step'}</span>
              {s.detail ? <span className="lc-agent-trace__d">{s.detail}</span> : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
