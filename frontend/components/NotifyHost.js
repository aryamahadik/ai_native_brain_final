'use client';

// Renders in-app toasts + the confirm dialog (driven by lib/notify.js events). Mount ONCE in the shell.

import { useState, useEffect, useCallback } from 'react';
import Icon from '@/components/atmos-ui/Icon';
import { Button } from '@/components/atmos-ui';

// type → .toast-- tone modifier (unknown types fall back to the accent tone)
const TONE = { success: 'toast--success', error: 'toast--error', warn: 'toast--warn' };
/* type → leading glyph. The tone used to be a 3px bar down the left edge; it is now this
   tinted round icon, which is legible at a glance and still readable in greyscale.
   Every name below exists in ATMOS_ICONS (components/atmos-ui/Icon.js). */
const TONE_ICON = { success: 'check', error: 'alertTriangle', warn: 'alertTriangle', info: 'info' };

// exit-animation length — keep in sync with `.toast--leaving` (var(--d2) ≈ .2s)
const EXIT_MS = 220;

export default function NotifyHost() {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);

  // Two-phase dismiss: flag → slide-out animation → remove. Safe to call twice.
  const dismiss = useCallback((id) => {
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), EXIT_MS);
  }, []);

  useEffect(() => {
    const onToast = (e) => {
      const t = e.detail;
      // The wrap is anchored BOTTOM-right and stacks upward, so the newest toast must be
      // LAST in the DOM to sit nearest the corner (it was first while the wrap was top-anchored).
      // REPLACE IN PLACE when the id already exists: that is how a loading toast becomes its own
      // success/error line instead of leaving a stale "Attaching…" behind a second toast.
      setToasts((prev) => (prev.some((x) => x.id === t.id)
        ? prev.map((x) => (x.id === t.id ? { ...t, leaving: false } : x))
        : [...prev, t]));
      if (t.duration) setTimeout(() => dismiss(t.id), t.duration);
    };
    const onDismiss = (e) => { if (e.detail && e.detail.id) dismiss(e.detail.id); };
    const onConfirm = (e) => setConfirmState(e.detail);
    window.addEventListener('atmos-toast', onToast);
    window.addEventListener('atmos-toast-dismiss', onDismiss);
    window.addEventListener('atmos-confirm', onConfirm);
    return () => { window.removeEventListener('atmos-toast', onToast); window.removeEventListener('atmos-toast-dismiss', onDismiss); window.removeEventListener('atmos-confirm', onConfirm); };
  }, [dismiss]);

  const resolveConfirm = (ok) => {
    if (confirmState) window.dispatchEvent(new CustomEvent('atmos-confirm-result', { detail: { id: confirmState.id, ok } }));
    setConfirmState(null);
  };

  useEffect(() => {
    if (!confirmState) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') resolveConfirm(false); if (e.key === 'Enter') resolveConfirm(true); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmState]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="toast-wrap" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${TONE[t.type] ? ` ${TONE[t.type]}` : ''}${t.leaving ? ' toast--leaving' : ''}`}>
            <span className="toast__ico" aria-hidden="true">
              <Icon name={TONE_ICON[t.type] || TONE_ICON.info} size={13} />
            </span>
            <span className="toast__msg">{t.message}</span>
            <button type="button" className="toast__x" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <Icon name="x" size={13} />
            </button>
          </div>
        ))}
      </div>

      {confirmState && (
        <>
          <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) resolveConfirm(false); }} />
          <div className="modal" role="alertdialog" aria-modal="true" style={{ width: 'min(420px,calc(100vw - 48px))' }}>
            <div className="modal__head">
              <div>
                <div className="eyebrow eyebrow--accent" style={{ marginBottom: 6 }}>CONFIRM</div>
                <h2 style={{ fontSize: 19 }}>{confirmState.title}</h2>
              </div>
            </div>
            <div className="modal__body">
              <p className="muted" style={{ fontSize: 'var(--t-sm)' }}>{confirmState.message}</p>
            </div>
            <div className="modal__foot">
              <Button variant="default" pill onClick={() => resolveConfirm(false)}>{confirmState.cancelLabel}</Button>
              <Button variant={confirmState.danger ? 'danger' : 'accent'} pill onClick={() => resolveConfirm(true)} autoFocus>
                {confirmState.confirmLabel}
              </Button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
