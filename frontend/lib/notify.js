'use client';

// In-app notifications — replaces native window.alert / window.confirm with themed toasts + a confirm
// dialog rendered by <NotifyHost/> (mounted once in the shell). Event-bus based so any module can call.

let seq = 0;

export function toast(message, opts = {}) {
  if (typeof window === 'undefined' || !message) return;
  window.dispatchEvent(new CustomEvent('atmos-toast', {
    detail: {
      id: opts.id || ++seq, message: String(message), type: opts.type || 'info',
      // `duration: 0` must mean "stay until dismissed". It used to coerce to 4200 via `||`, so a
      // sticky toast was not even expressible — which is why a long action had no way to show
      // progress. Exactly one caller passes `duration` today and none passes 0, so this is safe.
      duration: opts.duration === 0 ? 0 : (opts.duration || 4200),
      loading: !!opts.loading,
    },
  }));
}

/**
 * A STICKY toast for an action that takes a while, returning a handle to resolve it.
 *
 * Attaching a signal runs a classification pass — MEASURED tens of seconds — and until now the UI
 * said nothing at all, so the user could not tell a slow attach from a dead one. `update` re-emits
 * under the SAME id, which the host replaces in place rather than stacking.
 *
 *   const t = toastLoading('Attaching to IN-42…');
 *   try { await attach(); t.success('Attached to IN-42'); }
 *   catch (e) { t.error(e.message || 'Could not attach'); }
 */
export function toastLoading(message, opts = {}) {
  const id = ++seq;
  if (typeof window === 'undefined') {
    return { id, update() {}, success() {}, error() {}, dismiss() {} };
  }
  const emit = (msg, o = {}) => toast(msg, { ...o, id });
  emit(message, { type: 'info', duration: 0, loading: true, ...opts });
  return {
    id,
    update: (m, o = {}) => emit(m, { type: 'info', duration: 0, loading: true, ...o }),
    success: (m) => emit(m || message, { type: 'success', duration: 3200 }),
    error: (m) => emit(m || 'Something went wrong', { type: 'error', duration: 5200 }),
    dismiss: () => window.dispatchEvent(new CustomEvent('atmos-toast-dismiss', { detail: { id } })),
  };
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

export default { toast, toastLoading, confirmDialog };
