'use client';

import { safeHref } from '@/lib/safeHref';

/*
  ScrapeDock — a Claude-Code-style live view of an AI web scrape, mounted once in the chat root.

  • While a scrape runs (or just finished), a floating BACKGROUND-TASK CHIP appears bottom-right.
  • Click it → a right-docked PANEL slides in (pushing the chat) and streams the scrape LIVE:
      status · pages · items · a live activity feed (the scraper's own log lines) · the scraped items.
  • It auto-opens when a NEW scrape starts, and you can collapse it back to the chip or dismiss it.

  Self-contained: it polls the GLOBAL scrape state (/api/webscrape/status + /result), so it reflects any
  scrape in flight regardless of which turn started it. Renders nothing when truly idle.
*/

import { useEffect, useRef, useState } from 'react';
import { getScrapeStatus, getScrapeResult, stopScrape } from '@/lib/webscrapeApi';
import { Icon, IconButton, Button } from '@/components/atmos-ui';

const STATUS_META = {
  running: { label: 'Running', tone: 'accent' },
  done: { label: 'Completed', tone: 'success' },
  stopped: { label: 'Stopped', tone: 'warn' },
  error: { label: 'Error', tone: 'danger' },
  idle: { label: 'Idle', tone: 'muted' },
};

const trim = (s, n = 42) => { s = (s || '').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const domainOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function Spin({ sm }) {
  return <span className="tspin" style={{ width: sm ? 12 : 14, height: sm ? 12 : 14 }} aria-hidden="true" />;
}

function LogLine({ line }) {
  // scraper lines are "HH:MM:SS  message"; split the leading timestamp out so it reads as a feed
  const m = /^(\d{2}:\d{2}:\d{2})\s+(.*)$/s.exec(line || '');
  const time = m ? m[1] : '';
  const msg = m ? m[2] : (line || '');
  return (
    <div className="ro-bash__out" style={{ display: 'flex', gap: 8, padding: '2px 0' }}>
      {time && <span className="mono" style={{ color: 'var(--text-3)', fontSize: 10, flex: 'none' }}>{time}</span>}
      <span style={{ fontSize: 11, color: 'var(--text-2)' }}>{msg}</span>
    </div>
  );
}

function ItemCard({ it }) {
  const dom = domainOf(it._url);
  const title = (it.title || it.name || it.heading || '').trim();
  const text = (it.text || it.body || it.content || it.review || '').trim();
  return (
    <a className="ro-result" style={{ display: 'block', textDecoration: 'none', padding: '9px 11px', borderTop: '1px solid var(--hairline)' }}
      href={safeHref(it._url)} target="_blank" rel="noopener noreferrer">
      <div className="row between" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text)', fontWeight: 500 }}>{title || (text ? trim(text, 60) : 'Item')}</span>
        {dom && <span className="mono" style={{ fontSize: 9, color: 'var(--text-3)', flex: 'none' }}>{dom}</span>}
      </div>
      {title && text && <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 3, lineHeight: 1.5 }}>{trim(text, 150)}</div>}
    </a>
  );
}

function Stat({ label, value }) {
  return (
    <div className="tkpi">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export default function ScrapeDock() {
  const [st, setSt] = useState(null);       // /status payload
  const [res, setRes] = useState(null);     // /result payload
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const openRef = useRef(open); openRef.current = open;
  const stRef = useRef(null);
  const lastIdRef = useRef(null);
  const logRef = useRef(null);

  // single self-rescheduling poll loop (fast while running/open, slow while idle just to catch a new run)
  useEffect(() => {
    let alive = true; let timer;
    const tick = async () => {
      try {
        const s = await getScrapeStatus();
        if (!alive) return;
        setSt(s); stRef.current = s;
        const running = s.status === 'running';
        if (running && s.scrape_id && s.scrape_id !== lastIdRef.current) {
          lastIdRef.current = s.scrape_id; setDismissed(false); setOpen(true);   // auto-open a NEW scrape
        }
        if (running || openRef.current) {
          try { const r = await getScrapeResult(); if (alive) setRes(r); } catch { /* keep last */ }
        }
      } catch { /* server momentarily unreachable (e.g. dev reload) — keep last state */ }
      if (!alive) return;
      const active = stRef.current?.status === 'running' || openRef.current;
      timer = setTimeout(tick, active ? 1500 : 5000);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  // keep the live feed pinned to the newest line while open
  useEffect(() => {
    if (open && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [open, st?.logs?.length, res?.item_count]);

  const status = st?.status || 'idle';
  const running = status === 'running';
  const finished = status === 'done' || status === 'stopped' || status === 'error';
  const query = st?.query || '';
  const logs = st?.logs || [];
  const items = res?.items || [];
  const pageCount = res?.page_count || 0;
  const itemCount = res?.item_count != null ? res.item_count : items.length;
  const meta = STATUS_META[status] || STATUS_META.idle;

  // chip shows while running, or after a finished scrape (until dismissed); nothing when truly idle
  const showChip = running || (finished && !!query && !dismissed);
  if (!showChip && !open) return null;

  return (
    <>
      {showChip && !open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Open the web scrape"
          style={{
            position: 'fixed', right: 22, bottom: 22, zIndex: 40,
            display: 'flex', alignItems: 'center', gap: 10,
            background: 'var(--over)', border: '1px solid var(--border)',
            borderRadius: 'var(--r-sm)', padding: '10px 12px', cursor: 'pointer',
            boxShadow: '0 6px 24px rgba(0,0,0,.14)', minWidth: 240,
          }}
        >
          <span className="tstep__dot" style={{ flex: 'none' }}>
            {running ? <Spin /> : <Icon name="globe" size={15} />}
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 1, minWidth: 0 }}>
            <span className="tstep__name" style={{ fontSize: 'var(--t-xs)' }}>Web scrape{running ? ' · running' : ` · ${meta.label.toLowerCase()}`}</span>
            <span className="tstep__tool" style={{ textTransform: 'none' }}>{query ? trim(query, 30) : 'web data'} · {itemCount} items</span>
          </span>
          <span aria-hidden="true" style={{ marginLeft: 'auto', color: 'var(--text-3)' }}>
            <Icon name="arrowR" size={14} />
          </span>
          {finished && (
            <span role="button" aria-label="Dismiss" className="tstep__ms"
              style={{ cursor: 'pointer', fontSize: 15, lineHeight: 1, marginLeft: 4 }}
              onClick={(e) => { e.stopPropagation(); setDismissed(true); }}>×</span>
          )}
        </button>
      )}

      {open && (
        <aside
          role="complementary"
          aria-label="Web scrape"
          style={{
            // In-flow docked column (a flex sibling of chat__main + the context rail inside `.chat`),
            // NOT a position:fixed overlay — inside the zoomed `.app` shell, `fixed` anchors to the
            // scaled app box (not the viewport), so it mispositioned/overlapped the chat and buried the
            // collapse button. As a real column it PUSHES the chat and collapses cleanly to the chip.
            flex: 'none', width: 360, minHeight: 0, alignSelf: 'stretch', position: 'relative', zIndex: 5,
            background: 'var(--over)', borderLeft: '1px solid var(--border)',
            display: 'flex', flexDirection: 'column',
          }}
        >
          <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: '1px solid var(--hairline)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span className="tstep__name" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                {running && <Spin sm />}{meta.label}
              </span>
              <span className="eyebrow">Web scrape</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {running && <Button size="sm" variant="ghost" onClick={() => { stopScrape().catch(() => {}); }}>Stop</Button>}
              <IconButton size="sm" onClick={() => setOpen(false)} aria-label="Collapse panel" title="Collapse">
                <Icon name="collapse" size={15} />
              </IconButton>
            </div>
          </header>

          {query && <div className="tstep__detail" style={{ padding: '10px 16px 0', fontStyle: 'italic' }}>“{query}”</div>}
          {status === 'error' && st?.error && (
            <div className="ro-err" style={{ margin: '10px 16px 0', padding: '9px 11px', color: 'var(--danger)', fontSize: 'var(--t-xs)' }}>{st.error}</div>
          )}

          <div className="tkpis" style={{ padding: '12px 16px', gridTemplateColumns: 'repeat(3,1fr)' }}>
            <Stat label="Status" value={meta.label} />
            <Stat label="Pages" value={pageCount} />
            <Stat label="Items" value={itemCount} />
          </div>

          <div className="ro__h" style={{ margin: '0 16px', border: 0, padding: '0 0 8px' }}>
            <span>Live activity</span>
            {running && <span className="tstep__tool" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 5 }}><Spin sm /> streaming</span>}
          </div>
          <div ref={logRef} style={{ flex: '0 1 220px', overflowY: 'auto', padding: '0 16px 12px', borderBottom: '1px solid var(--hairline)' }}>
            {logs.length === 0
              ? <div className="tstep__detail">{running ? 'Waiting for the scraper to report…' : 'No activity logged.'}</div>
              : logs.slice(-300).map((l, i) => <LogLine key={i} line={l} />)}
          </div>

          {items.length > 0 && (
            <>
              <div className="ro__h" style={{ margin: '12px 16px 0', border: 0, padding: 0 }}>
                <span>Scraped data</span>
                <span className="chip chip--mono" style={{ marginLeft: 'auto' }}>{itemCount}</span>
              </div>
              <div style={{ flex: '1 1 auto', overflowY: 'auto', margin: '8px 16px 16px' }}>
                {items.slice(-40).reverse().map((it, i) => <ItemCard key={i} it={it} />)}
              </div>
            </>
          )}
        </aside>
      )}
    </>
  );
}
