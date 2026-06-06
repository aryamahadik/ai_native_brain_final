'use client';

import { useCallback, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* ────────────────────────────────────────────────────────────────
   ActionBar — the report's "Next steps". Renders block.actions as
   TIERED buttons grouped by tier:
     primary   → accent solid
     secondary → neutral outline
     tertiary  → ghost
     danger    → red, with a 2-click confirm before it "fires"
   Every button is a STUB (no backend): clicking shows a brief inline
   "Not wired in this build" note. Apple tokens only; reduced-motion safe.
   Edits live entirely in this file, so the styling is co-located in a
   single scoped <style> tag (idempotent — identical content if a second
   actions block ever mounts).
   ──────────────────────────────────────────────────────────────── */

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
    <svg className="rb-act-ic" aria-hidden="true">
      <use href={`#i-${sym}`} />
    </svg>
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
    <span className="rb-act-wrap">
      <button
        type="button"
        className={`rb-act ${tierClass(kind)}${armed ? ' is-armed' : ''}`}
        onClick={onClick}
        title={action?.target ? `${label} · ${action.target}` : label}
        aria-pressed={danger ? armed : undefined}
      >
        <Icon name={action?.icon} />
        <span className="rb-act-label">{displayLabel}</span>
        {action?.target ? <span className="rb-act-target">{cleanLabel(action.target)}</span> : null}
      </button>
      {notified ? (
        <span className="rb-act-note" role="status">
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
    <div className="rb-actions">
      {title || reason ? (
        <div className="rb-actions-head">
          {title ? <p className="rb-title">{title}</p> : null}
          {reason ? <p className="rb-reason">{reason}</p> : null}
        </div>
      ) : null}

      <div className="rb-actions-row">
        {ordered.map((a, i) => (
          <ActionButton key={a?.id || `${a?.kind || 'act'}-${i}`} action={a} />
        ))}
      </div>

      {citations.length ? (
        <div className="rb-actions-cites">
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      <ActionBarStyles />
    </div>
  );
}

/* Co-located styles — Apple tokens only, scoped to .rb-actions.
   Mirrors the section-action visual language so tiers feel native. */
function ActionBarStyles() {
  return (
    <style
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{
        __html: `
.rb-actions { display: flex; flex-direction: column; gap: var(--s-4); }
.rb-actions-head { display: flex; flex-direction: column; gap: var(--s-1); }
/* the button row wraps cleanly; a comfortable gap (both axes) so a second row of
   wrapped buttons keeps the same rhythm as the first — never jammed. */
.rb-actions-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--s-2) var(--s-3);
  max-width: 100%;
}
/* wraps allow shrink so a long button never forces horizontal page overflow in a
   narrow column; it caps at the column width and ellipsizes its label instead. */
.rb-act-wrap { display: inline-flex; align-items: center; gap: var(--s-2); min-width: 0; max-width: 100%; }

/* Base = QUIET ghost: text + icon, no border or fill until hover. Tiers below
   add weight only where it's meaningful (primary fills; danger reds). */
.rb-act {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 var(--s-4);
  max-width: 100%;
  min-width: 0;
  border-radius: var(--r-pill);
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink-2);
  font-size: var(--t-sm);
  font-weight: 550;
  letter-spacing: -0.006em;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease),
              color var(--dur-1) var(--ease), transform var(--dur-1) var(--ease),
              filter var(--dur-1) var(--ease), box-shadow var(--dur-1) var(--ease);
}
.rb-act:hover { transform: translateY(-1px); }
.rb-act:active { transform: translateY(0) scale(0.98); }
.rb-act:focus-visible { outline: none; box-shadow: var(--ring); }
.rb-act-ic { width: 15px; height: 15px; flex: none; }
/* the label truncates gracefully only when a button is wider than the column;
   short labels are untouched, and the full text stays in the button's title. */
.rb-act-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.rb-act-target {
  flex: none;
  font-family: var(--font-mono);
  font-size: var(--t-2xs);
  font-weight: 600;
  padding: 1px 7px;
  border-radius: var(--r-xs);
  background: color-mix(in srgb, currentColor 12%, transparent);
  color: inherit;
  opacity: 0.85;
  text-transform: capitalize;
}

/* primary — THE one filled action (accent solid) */
.rb-act--primary {
  background: var(--accent);
  color: #fff;
}
.rb-act--primary:hover { filter: brightness(0.96); }
.rb-act--primary .rb-act-target { background: color-mix(in srgb, currentColor 20%, transparent); }

/* secondary — quiet ghost: subtle tint on hover, no resting border */
.rb-act--secondary {
  color: var(--ink-2);
}
.rb-act--secondary:hover {
  background: var(--sunken);
  color: var(--ink);
}

/* tertiary — quietest ghost */
.rb-act--tertiary {
  color: var(--ink-3);
}
.rb-act--tertiary:hover { background: var(--sunken); color: var(--ink); }

/* danger — red text + a quiet red hairline outline at rest; hover deepens the
   outline + weak fill; ARMED (2-click confirm) fills solid red */
.rb-act--danger {
  color: var(--danger);
  background: transparent;
  border-color: color-mix(in srgb, var(--danger) 26%, transparent);
}
.rb-act--danger:hover {
  background: var(--danger-weak);
  border-color: color-mix(in srgb, var(--danger) 44%, transparent);
}
.rb-act--danger.is-armed {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
  font-weight: 600;
  box-shadow: 0 0 0 4px var(--danger-weak);
}

/* the brief inline stub note */
.rb-act-note {
  font-size: var(--t-2xs);
  font-weight: 500;
  color: var(--ink-4);
  letter-spacing: -0.003em;
  animation: rb-act-note-in var(--dur-2) var(--ease-out) both;
}
@keyframes rb-act-note-in {
  from { opacity: 0; transform: translateX(-4px); }
  to   { opacity: 1; transform: translateX(0); }
}

.rb-actions-cites {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--s-1);
}

@media (prefers-reduced-motion: reduce) {
  .rb-act { transition: none; }
  .rb-act:hover, .rb-act:active { transform: none; }
  .rb-act-note { animation: none; }
}
`,
      }}
    />
  );
}
