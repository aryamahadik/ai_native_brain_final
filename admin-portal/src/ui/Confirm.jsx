// ConfirmModal — destructive-action guard with typed confirmation + required reason. The reason
// flows into the backend audit log. Used for ban/suspend/delete/discount/limit/etc.
import React, { useState } from 'react'
import { Modal } from './Modal.jsx'
import { Spinner } from './bits.jsx'
import { Icon } from '../lib/icons.jsx'

export function ConfirmModal({
  title, message, confirmLabel = 'Confirm', danger, confirmMatch, requireReason,
  reasonPlaceholder = 'Reason (recorded in the audit log)', onConfirm, onClose, children,
}) {
  const [typed, setTyped] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const matched = !confirmMatch || typed.trim().toLowerCase() === String(confirmMatch).trim().toLowerCase()
  const reasonOk = !requireReason || reason.trim().length > 0
  const ready = matched && reasonOk && !busy

  const go = async () => {
    if (!ready) return
    setBusy(true)
    try { await onConfirm(reason.trim()) }
    finally { setBusy(false) }
  }

  return (
    <Modal title={title} onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className={`btn ${danger ? 'btn--danger' : 'btn--accent'}`} onClick={go} disabled={!ready}>
            {busy ? <Spinner /> : null}{confirmLabel}
          </button>
        </>
      }>
      {danger && (
        <div className="alert alert--bad">
          <Icon name="alert" className="a-ico" />
          <div>{message}</div>
        </div>
      )}
      {!danger && message && <p className="muted" style={{ margin: 0 }}>{message}</p>}
      {children}
      {requireReason && (
        <div className="field">
          <label>Reason {requireReason === 'required' && <span style={{ color: 'var(--bad)' }}>*</span>}</label>
          <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder={reasonPlaceholder} rows={2} />
        </div>
      )}
      {confirmMatch && (
        <div className="field">
          <label>Type <b className="mono" style={{ color: 'var(--ink)' }}>{confirmMatch}</b> to confirm</label>
          <input className="input input--mono" value={typed} onChange={(e) => setTyped(e.target.value)}
            placeholder={confirmMatch} autoFocus autoComplete="off" />
        </div>
      )}
    </Modal>
  )
}

export default ConfirmModal
