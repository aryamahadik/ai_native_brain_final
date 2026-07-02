'use client';

import { useCallback, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';


// action.icon → sprite symbol id (#i-*). Falls back to a neutral bolt so an
// unknown/absent icon still reads as a button, never a broken glyph.
const ICON_MAP = {
  ticket: 'message',
  message: 'message',
  download: 'download',
  export: 'download',
  share: 'share',
  link: 'link',
  refresh: 'refresh',
  rerun: 'refresh',
  rollback: 'warn',
  revert: 'warn',
  warn: 'warn',
  delete: 'trash',
  trash: 'trash',
  send: 'send',
  mail: 'mail',
  open: 'external',
  external: 'external',
  view: 'eye',
  copy: 'copy',
  edit: 'edit',
  add: 'plus',
  create: 'plus',
};

function iconFor(name) {
  if (!name) return 'bolt';
  const key = String(name).toLowerCase();
  return ICON_MAP[key] || (key.startsWith('i-') ? key.slice(2) : 'bolt');
}

function tierClass(kind) {
  if (kind === 'primary') return 'rb-act--primary';
  if (kind === 'danger') return 'rb-act--danger';
  if (kind === 'tertiary') return 'rb-act--tertiary';
  return 'rb-act--secondary'; // secondary + any unknown kind
}

// Render order so tiers read left→right by weight, regardless of spec order.
const TIER_ORDER = { primary: 0, secondary: 1, tertiary: 2, danger: 3 };

function Icon({ name }) {
  const sym = iconFor(name);
  return (
    <></>
  );
}

function ActionButton({ action }) {
  // notified = the brief "Not wired in this build" note has been shown.
  // armed    = danger button is one click from "firing" (the confirm step).
  const [notified, setNotified] = useState(false);
  const [armed, setArmed] = useState(false);

  const kind = action?.kind || 'secondary';
  const danger = kind === 'danger';
  const label = cleanLabel(action?.label) || 'Action';

  const fire = useCallback(() => {
    // Pure stub — no backend. Just surface the inline note.
    setNotified(true);
    setArmed(false);
    const t = setTimeout(() => setNotified(false), 2400);
    return () => clearTimeout(t);
  }, []);

  const onClick = useCallback(() => {
    if (danger && !armed) {
      // First click on a destructive action → arm a confirm step.
      // Prefer the native confirm when available; if the user cancels there,
      // fall back to the inline 2-click arm so the gesture is never silent.
      const ok =
        typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm(`${label}?\n\nThis is a preview — the action is not wired in this build.`)
          : false;
      if (ok) {
        fire();
      } else {
        setArmed(true);
        setTimeout(() => setArmed(false), 3500);
      }
      return;
    }
    fire();
  }, [danger, armed, label, fire]);

  const displayLabel = danger && armed ? 'Confirm?' : label;

  return (
    <span >
      <button
        type="button"
        
        onClick={onClick}
        title={action?.target ? `${label} · ${action.target}` : label}
        aria-pressed={danger ? armed : undefined}
      >
        <Icon name={action?.icon} />
        <span >{displayLabel}</span>
        {action?.target ? <span >{cleanLabel(action.target)}</span> : null}
      </button>
      {notified ? (
        <span  role="status">
          Not wired in this build
        </span>
      ) : null}
    </span>
  );
}

export default function ActionBar({ block, onOpenCitation }) {
  const actions = Array.isArray(block?.actions) ? block.actions.filter(Boolean) : [];
  const citations = Array.isArray(block?.citations) ? block.citations.filter(Boolean) : [];

  if (!actions.length) return null;

  // Stable sort into tier order, preserving original order within a tier.
  const ordered = actions
    .map((a, i) => ({ a, i }))
    .sort((x, y) => {
      const tx = TIER_ORDER[x.a?.kind] ?? 1;
      const ty = TIER_ORDER[y.a?.kind] ?? 1;
      return tx - ty || x.i - y.i;
    })
    .map(({ a }) => a);

  const title = cleanLabel(block?.title);
  const reason = cleanLabel(block?.reason);

  return (
    <div >
      {title || reason ? (
        <div >
          {title ? <p >{title}</p> : null}
          {reason ? <p >{reason}</p> : null}
        </div>
      ) : null}

      <div >
        {ordered.map((a, i) => (
          <ActionButton key={a?.id || `${a?.kind || 'act'}-${i}`} action={a} />
        ))}
      </div>

      {citations.length ? (
        <div >
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      <ActionBarStyles />
    </div>
  );
}

function ActionBarStyles() {
  return (
    <style
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{
        __html: ``,
      }}
    />
  );
}
