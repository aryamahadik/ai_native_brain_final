'use client';

// Renders in-app toasts + the confirm dialog (driven by lib/notify.js events). Mount ONCE in the shell.

import { useState, useEffect, useCallback } from 'react';

function Ic({ d }) {
  return <></>;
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
      <div  role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} >
            <span ><Ic d={ICON[t.type] || ICON.info} /></span>
            <span >{t.message}</span>
            <button  onClick={() => remove(t.id)} aria-label="Dismiss">
              <></>
            </button>
          </div>
        ))}
      </div>

      {confirmState && (
        <div  onMouseDown={(e) => { if (e.target === e.currentTarget) resolveConfirm(false); }}>
          <div  role="alertdialog" aria-modal="true">
            <div >{confirmState.title}</div>
            <div >{confirmState.message}</div>
            <div >
              <button  onClick={() => resolveConfirm(false)}>{confirmState.cancelLabel}</button>
              <button  onClick={() => resolveConfirm(true)} autoFocus>{confirmState.confirmLabel}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
