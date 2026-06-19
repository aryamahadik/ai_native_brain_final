// Formatting helpers — money, numbers, relative time, plan/limit display.

export const fmtInt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'))

export const fmtMoney = (cents, currency = 'USD') => {
  if (cents == null) return '—'
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100)
}

// platform_fee in plans is stored as whole dollars/month
export const fmtDollars = (n) => {
  if (n == null) return '—'
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n)
}

export const fmtLimit = (v) => (v === null || v === undefined ? 'Unlimited' : Number(v).toLocaleString('en-US'))

export const fmtCompact = (n) => {
  if (n == null) return '—'
  if (Math.abs(n) >= 1000) return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
  return String(n)
}

export function timeAgo(iso) {
  if (!iso) return '—'
  const d = parseTs(iso)
  if (!d) return '—'
  const s = Math.floor((Date.now() - d.getTime()) / 1000)
  if (s < 0) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const days = Math.floor(h / 24)
  if (days < 30) return `${days}d ago`
  const mo = Math.floor(days / 30)
  if (mo < 12) return `${mo}mo ago`
  return `${Math.floor(mo / 12)}y ago`
}

export function parseTs(iso) {
  if (!iso) return null
  // backend stores epoch-seconds (suspended_until/trial) OR ISO strings
  if (typeof iso === 'number') return new Date(iso * 1000)
  if (/^\d+(\.\d+)?$/.test(iso)) return new Date(parseFloat(iso) * 1000)
  const s = iso.includes('T') && !iso.endsWith('Z') && !/[+-]\d\d:?\d\d$/.test(iso) ? iso + 'Z' : iso
  const d = new Date(s)
  return isNaN(d.getTime()) ? null : d
}

export function fmtDate(iso, withTime = false) {
  const d = parseTs(iso)
  if (!d) return '—'
  const opts = withTime
    ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { year: 'numeric', month: 'short', day: 'numeric' }
  return d.toLocaleDateString('en-US', opts)
}

export function dayLabel(iso) {
  const d = parseTs(iso)
  if (!d) return '—'
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const that = new Date(d); that.setHours(0, 0, 0, 0)
  const diff = Math.round((today - that) / 86400000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

export const initials = (name, email) => {
  const base = (name || email || '?').trim()
  const parts = base.split(/[\s@.]+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return base.slice(0, 2).toUpperCase()
}

export const PLAN_COLORS = {
  starter: '#6a6872', growth: '#2536c8', build: '#6a3fc0',
  enterprise: '#0b7d8f', internal: '#9a6312', none: '#97949f',
}

export const titleCase = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)
