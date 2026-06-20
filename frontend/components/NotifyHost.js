'use client';

// Renders in-app toasts + the confirm dialog (driven by lib/notify.js events). Mount ONCE in the shell.

import { useState, useEffect, useCallback } from 'react';
import './notify.css';

function Ic({ d }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
}
const ICON = {
  info: <path d="M12 16v-4M12 8h.01M12 21a9 9 0 100-18 9 9 0 000 18z" />,
  success: <path d="M20 6L9 17l-5-5" />,
  error: <g><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></g>,
  warn: <path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L14.7 3.9a2 2 0 00-3.4 0z" />,
};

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
      <div className="nf-toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`nf-toast nf-toast--${t.type}`}>
            <span className="nf-toast-ic"><Ic d={ICON[t.type] || ICON.info} /></span>
            <span className="nf-toast-msg">{t.message}</span>
            <button className="nf-toast-x" onClick={() => remove(t.id)} aria-label="Dismiss">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        ))}
      </div>

      {confirmState && (
        <div className="nf-confirm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) resolveConfirm(false); }}>
          <div className="nf-confirm" role="alertdialog" aria-modal="true">
            <div className="nf-confirm-title">{confirmState.title}</div>
            <div className="nf-confirm-msg">{confirmState.message}</div>
            <div className="nf-confirm-actions">
              <button className="nf-btn" onClick={() => resolveConfirm(false)}>{confirmState.cancelLabel}</button>
              <button className={`nf-btn nf-btn--${confirmState.danger ? 'danger' : 'primary'}`} onClick={() => resolveConfirm(true)} autoFocus>{confirmState.confirmLabel}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
