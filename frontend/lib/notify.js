'use client';

// In-app notifications — replaces native window.alert / window.confirm with themed toasts + a confirm
// dialog rendered by <NotifyHost/> (mounted once in the shell). Event-bus based so any module can call.

let seq = 0;

export function toast(message, opts = {}) {
  if (typeof window === 'undefined' || !message) return;
  window.dispatchEvent(new CustomEvent('atmos-toast', {
    detail: { id: ++seq, message: String(message), type: opts.type || 'info', duration: opts.duration || 4200 },
  }));
}

// Promise<boolean> — resolves true if the user confirms. Themed modal, not a browser popup.
export function confirmDialog(message, opts = {}) {
  if (typeof window === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    const id = ++seq;
    const onResult = (e) => {
      if (e.detail && e.detail.id === id) {
        window.removeEventListener('atmos-confirm-result', onResult);
        resolve(!!e.detail.ok);
      }
    };
    window.addEventListener('atmos-confirm-result', onResult);
    window.dispatchEvent(new CustomEvent('atmos-confirm', {
      detail: {
        id, message: String(message), title: opts.title || 'Are you sure?',
        confirmLabel: opts.confirmLabel || 'Confirm', cancelLabel: opts.cancelLabel || 'Cancel',
        danger: opts.danger !== false,   // default to a danger (destructive) treatment
      },
    }));
  });
}

export default { toast, confirmDialog };
