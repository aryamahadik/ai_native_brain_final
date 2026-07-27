import React, { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from './lib/api.js'
import { ToastProvider } from './ui/Toast.jsx'
import { Spinner } from './ui/bits.jsx'
import { Icon } from './lib/icons.jsx'
import Login from './components/Login.jsx'
import Shell from './components/Shell.jsx'

export default function App() {
  const [state, setState] = useState({ phase: 'loading', admin: null, meta: null, error: null })

  const load = useCallback(async () => {
    try {
      const me = await api.me()
      setState({ phase: 'ready', admin: me.admin, meta: me, error: null })
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setState({ phase: 'login', admin: null, meta: null, error: e.status === 403 ? 'not-admin' : null })
      } else {
        setState({ phase: 'login', admin: null, meta: null, error: e.message })
      }
    }
  }, [])

  useEffect(() => { load() }, [load])

  if (state.phase === 'loading') {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--paper)' }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, color: 'var(--ink-3)' }}>
          <div className="brand-mark" style={{ width: 44, height: 44 }}><Icon name="logo" size={26} /></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, fontWeight: 500 }}>
            <Spinner size={16} /> Loading control center…
          </div>
        </div>
      </div>
    )
  }

  return (
    <ToastProvider>
      {state.phase === 'login'
        ? <Login onSignedIn={load} forbidden={state.error === 'not-admin'} note={state.error && state.error !== 'not-admin' ? state.error : null} />
        : <Shell admin={state.admin} meta={state.meta} onReload={load} />}
    </ToastProvider>
  )
}
