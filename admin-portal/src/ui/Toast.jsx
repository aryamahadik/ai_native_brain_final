// Toast system — context + provider + useToast(). Slide-from-edge, auto-fade, reduced-motion safe.
import React, { createContext, useCallback, useContext, useRef, useState } from 'react'
import { Icon } from '../lib/icons.jsx'

const Ctx = createContext(null)

export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const idRef = useRef(0)

  const dismiss = useCallback((id) => setItems((xs) => xs.filter((x) => x.id !== id)), [])

  const push = useCallback((kind, title, sub, ttl = 4200) => {
    const id = ++idRef.current
    setItems((xs) => [...xs, { id, kind, title, sub }])
    if (ttl) setTimeout(() => dismiss(id), ttl)
    return id
  }, [dismiss])

  const toast = {
    ok: (t, s) => push('ok', t, s),
    bad: (t, s) => push('bad', t, s, 6000),
    info: (t, s) => push('info', t, s),
    error: (e) => push('bad', 'Something went wrong', e?.message || String(e), 6000),
  }

  return (
    <Ctx.Provider value={toast}>
      {children}
      <div className="toasts">
        {items.map((it) => (
          <div key={it.id} className={`toast ${it.kind}`} onClick={() => dismiss(it.id)}>
            <Icon className="t-ico" size={18}
              name={it.kind === 'ok' ? 'check' : it.kind === 'bad' ? 'alert' : 'info'} />
            <div className="t-body">
              <div className="t-title">{it.title}</div>
              {it.sub && <div className="t-sub">{it.sub}</div>}
            </div>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

export const useToast = () => useContext(Ctx)
