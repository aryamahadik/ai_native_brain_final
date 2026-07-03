'use client';

import { useCallback, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import { Button } from '@/components/atmos-ui';
import Icon from '@/components/atmos-ui/Icon';
import CiteChip from '../CiteChip';

// action.icon → sprite symbol name (Icon.js ATMOS_ICONS). Falls back to a
// neutral bolt so an unknown/absent icon still reads as a button, never a
// broken glyph.
const ICON_MAP = {
  ticket: 'mail',
  message: 'mail',
  download: 'upload',
  export: 'upload',
  share: 'share',
  link: 'link',
  refresh: 'refresh',
  rerun: 'refresh',
  rollback: 'flag',
  revert: 'flag',
  warn: 'flag',
  delete: 'trash',
  trash: 'trash',
  send: 'arrowR',
  mail: 'mail',
  open: 'link',
  external: 'link',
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

function actionVariant(kind) {
  if (kind === 'primary') return 'primary';
  if (kind === 'danger') return 'danger';
  return 'default'; // secondary + tertiary + any unknown kind → neutral
}

// Render order so tiers read left→right by weight, regardless of spec order.
const TIER_ORDER = { primary: 0, secondary: 1, tertiary: 2, danger: 3 };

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
    <span className="col gap1" style={{ alignItems: 'flex-start' }}>
      <Button
        variant={actionVariant(kind)}
        size="sm"
        onClick={onClick}
        title={action?.target ? `${label} · ${action.target}` : label}
        aria-pressed={danger ? armed : undefined}
      >
        {iconFor(action?.icon) ? <Icon name={iconFor(action?.icon)} size={13} /> : null}
        {displayLabel}
        {action?.target ? <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{cleanLabel(action.target)}</span> : null}
      </Button>
      {notified ? (
        <span className="faint" style={{ fontSize: 'var(--t-2xs)' }} role="status">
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
    <div>
      {title || reason ? (
        <div style={{ marginBottom: 'var(--s-3)' }}>
          {title ? <p className="strong" style={{ margin: 0, fontSize: 'var(--t-sm)' }}>{title}</p> : null}
          {reason ? <p className="muted" style={{ margin: 'var(--s-1) 0 0', fontSize: 'var(--t-xs)' }}>{reason}</p> : null}
        </div>
      ) : null}

      <div className="row gap2" style={{ flexWrap: 'wrap' }}>
        {ordered.map((a, i) => (
          <ActionButton key={a?.id || `${a?.kind || 'act'}-${i}`} action={a} />
        ))}
      </div>

      {citations.length ? (
        <div className="row gap2" style={{ flexWrap: 'wrap', marginTop: 'var(--s-3)' }}>
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
