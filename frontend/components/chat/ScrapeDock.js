'use client';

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

const STATUS_META = {
  running: { label: 'Running', cls: 'run' },
  done: { label: 'Completed', cls: 'done' },
  stopped: { label: 'Stopped', cls: 'stop' },
  error: { label: 'Error', cls: 'err' },
  idle: { label: 'Idle', cls: 'idle' },
};

const trim = (s, n = 42) => { s = (s || '').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const domainOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function Spin({ sm }) { return <span className={`cw-sd-spin${sm ? ' cw-sd-spin--sm' : ''}`} aria-hidden="true" />; }

function LogLine({ line }) {
  // scraper lines are "HH:MM:SS  message"; split the leading timestamp out so it reads as a feed
  const m = /^(\d{2}:\d{2}:\d{2})\s+(.*)$/s.exec(line || '');
  const time = m ? m[1] : '';
  const msg = m ? m[2] : (line || '');
  return (
    <div className="cw-sd-log">
      {time && <span className="cw-sd-log-t">{time}</span>}
      <span className="cw-sd-log-m">{msg}</span>
    </div>
  );
}

function ItemCard({ it }) {
  const dom = domainOf(it._url);
  const title = (it.title || it.name || it.heading || '').trim();
  const text = (it.text || it.body || it.content || it.review || '').trim();
  return (
    <a className="cw-sd-item" href={it._url || undefined} target="_blank" rel="noopener noreferrer">
      <div className="cw-sd-item-top">
        <span className="cw-sd-item-title">{title || (text ? trim(text, 60) : 'Item')}</span>
        {dom && <span className="cw-sd-item-dom">{dom}</span>}
      </div>
      {title && text && <div className="cw-sd-item-text">{trim(text, 150)}</div>}
    </a>
  );
}

function Stat({ label, value }) {
  return (
    <div className="cw-sd-stat">
      <span className="cw-sd-stat-v">{value}</span>
      <span className="cw-sd-stat-l">{label}</span>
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
        <button className={`cw-sd-chip cw-sd-chip--${meta.cls}`} onClick={() => setOpen(true)} title="Open the web scrape">
          <span className="cw-sd-chip-ic">{running ? <Spin /> : (
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="8" cy="8" r="6" /><path d="M2 8h12M8 2c2.2 2 2.2 10 0 12M8 2c-2.2 2-2.2 10 0 12" />
            </svg>
          )}</span>
          <span className="cw-sd-chip-main">
            <span className="cw-sd-chip-title">Web scrape{running ? ' · running' : ` · ${meta.label.toLowerCase()}`}</span>
            <span className="cw-sd-chip-sub">{query ? trim(query, 30) : 'web data'} · {itemCount} items</span>
          </span>
          <span className="cw-sd-chip-exp" aria-hidden="true">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M9 3h4v4M13 3 8.5 7.5M7 13H3V9M3 13l4.5-4.5" /></svg>
          </span>
          {finished && (
            <span className="cw-sd-chip-x" role="button" aria-label="Dismiss"
              onClick={(e) => { e.stopPropagation(); setDismissed(true); }}>×</span>
          )}
        </button>
      )}

      {open && (
        <aside className="cw-sd-panel" role="complementary" aria-label="Web scrape">
          <header className="cw-sd-head">
            <div className="cw-sd-head-l">
              <span className={`cw-sd-badge cw-sd-badge--${meta.cls}`}>{running && <Spin sm />}{meta.label}</span>
              <span className="cw-sd-head-title">Web scrape</span>
            </div>
            <div className="cw-sd-head-r">
              {running && <button className="cw-sd-stopbtn" onClick={() => { stopScrape().catch(() => {}); }}>Stop</button>}
              <button className="cw-sd-icon" onClick={() => setOpen(false)} aria-label="Collapse panel" title="Collapse">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 3v10M13 8H7M10 5l3 3-3 3" /></svg>
              </button>
            </div>
          </header>

          {query && <div className="cw-sd-query">“{query}”</div>}
          {status === 'error' && st?.error && <div className="cw-sd-err">{st.error}</div>}

          <div className="cw-sd-stats">
            <Stat label="Status" value={meta.label} />
            <Stat label="Pages" value={pageCount} />
            <Stat label="Items" value={itemCount} />
          </div>

          <div className="cw-sd-sec">
            <span className="cw-sd-sec-lbl">Live activity</span>
            {running && <span className="cw-sd-live"><Spin sm /> streaming</span>}
          </div>
          <div className="cw-sd-logs" ref={logRef}>
            {logs.length === 0
              ? <div className="cw-sd-empty">{running ? 'Waiting for the scraper to report…' : 'No activity logged.'}</div>
              : logs.slice(-300).map((l, i) => <LogLine key={i} line={l} />)}
          </div>

          {items.length > 0 && (
            <>
              <div className="cw-sd-sec">
                <span className="cw-sd-sec-lbl">Scraped data</span>
                <span className="cw-sd-count">{itemCount}</span>
              </div>
              <div className="cw-sd-items">
                {items.slice(-40).reverse().map((it, i) => <ItemCard key={i} it={it} />)}
              </div>
            </>
          )}
        </aside>
      )}
    </>
  );
}
