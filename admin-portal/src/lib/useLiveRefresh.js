import { useEffect, useRef } from 'react'

// Keep a live value (chiefly "Last active" / "Online now") true while a page is open.
//
// THE PART THAT ACTUALLY MATTERS IS NOT THE INTERVAL. The real flow is: sign out in one window, then
// look at the admin portal — so the refresh that the operator FEELS is the one triggered by their
// attention returning, not the one the timer happens to fire next. `visibilitychange` covers a tab
// switch; `focus` covers a second browser window already on screen beside the first, where
// visibilitychange never fires at all. With both, coming back to the table refreshes it at once and
// the interval is only a backstop for a page left staring at itself.
//
// Everything is throttled together so a focus/visibility storm (alt-tabbing, a window manager firing
// both) can't hammer an endpoint that reads the whole user table.
const DEFAULT_INTERVAL_MS = 20000
const MIN_GAP_MS = 3000

export function useLiveRefresh(refresh, { intervalMs = DEFAULT_INTERVAL_MS, paused = false } = {}) {
  // Held in a ref so a caller can hand us a fresh closure every render (filters, page, search) without
  // tearing the interval down and starting its clock over on every keystroke.
  const refreshRef = useRef(refresh)
  useEffect(() => { refreshRef.current = refresh }, [refresh])

  useEffect(() => {
    if (paused) return undefined
    let last = 0
    let stopped = false
    const tick = (force = false) => {
      if (stopped) return
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      const now = Date.now()
      if (!force && now - last < MIN_GAP_MS) return
      last = now
      refreshRef.current?.()
    }
    const id = setInterval(() => tick(true), intervalMs)
    const onWake = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    return () => {
      stopped = true
      clearInterval(id)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
    }
  }, [intervalMs, paused])
}

export default useLiveRefresh
