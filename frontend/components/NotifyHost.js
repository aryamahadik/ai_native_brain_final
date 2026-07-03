'use client';

// Renders in-app toasts + the confirm dialog (driven by lib/notify.js events). Mount ONCE in the shell.

import { useState, useEffect, useCallback } from 'react';
import Icon from '@/components/atmos-ui/Icon';
import { Button } from '@/components/atmos-ui';

const ICON = { info: 'help', success: 'check', error: 'x', warn: 'bolt' };
const DOT = { info: 'dot--info', success: 'dot--success', error: 'dot--danger', warn: 'dot--warn' };

export default function NotifyHost() {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);

  const remove = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  useEffect(() => {
    const onToast = (e) => {
      const t = e.detail;
      setToasts((prev) => [...prev, t]);
      if (t.duration) setTimeout(() => remove(t.id), t.duration);
    };
    const onConfirm = (e) => setConfirmState(e.detail);
    window.addEventListener('atmos-toast', onToast);
    window.addEventListener('atmos-confirm', onConfirm);
    return () => { window.removeEventListener('atmos-toast', onToast); window.removeEventListener('atmos-confirm', onConfirm); };
  }, [remove]);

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
          <div key={t.id} className="toast">
            <span className={`dot ${DOT[t.type] || DOT.info}`} />
            <Icon name={ICON[t.type] || ICON.info} size={14} />
            <span style={{ maxWidth: 320 }}>{t.message}</span>
            <button
              type="button"
              onClick={() => remove(t.id)}
              aria-label="Dismiss"
              style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                width: 20, height: 20, marginLeft: 2, background: 'transparent', border: 'none',
                color: 'inherit', opacity: 0.65, cursor: 'pointer', flex: 'none',
              }}
            >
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
