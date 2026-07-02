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
// atmos-ui — re-skin (Path A: logic UNCHANGED, presentation onto the design system).
import { Icon } from '@/components/atmos-ui';

const STATUS_META = {
  running: { label: 'Running', cls: 'run' },
  done: { label: 'Completed', cls: 'done' },
  stopped: { label: 'Stopped', cls: 'stop' },
  error: { label: 'Error', cls: 'err' },
  idle: { label: 'Idle', cls: 'idle' },
};

const trim = (s, n = 42) => { s = (s || '').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const domainOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function Spin({ sm }) { return <span  aria-hidden="true" />; }

function LogLine({ line }) {
  // scraper lines are "HH:MM:SS  message"; split the leading timestamp out so it reads as a feed
  const m = /^(\d{2}:\d{2}:\d{2})\s+(.*)$/s.exec(line || '');
  const time = m ? m[1] : '';
  const msg = m ? m[2] : (line || '');
  return (
    <div >
      {time && <span >{time}</span>}
      <span >{msg}</span>
    </div>
  );
}

function ItemCard({ it }) {
  const dom = domainOf(it._url);
  const title = (it.title || it.name || it.heading || '').trim();
  const text = (it.text || it.body || it.content || it.review || '').trim();
  return (
    <a  href={it._url || undefined} target="_blank" rel="noopener noreferrer">
      <div >
        <span >{title || (text ? trim(text, 60) : 'Item')}</span>
        {dom && <span >{dom}</span>}
      </div>
      {title && text && <div >{trim(text, 150)}</div>}
    </a>
  );
}

function Stat({ label, value }) {
  return (
    <div >
      <span >{value}</span>
      <span >{label}</span>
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
        <button  onClick={() => setOpen(true)} title="Open the web scrape">
          <span >{running ? <Spin /> : <Icon name="globe" size={15} />}</span>
          <span >
            <span >Web scrape{running ? ' · running' : ` · ${meta.label.toLowerCase()}`}</span>
            <span >{query ? trim(query, 30) : 'web data'} · {itemCount} items</span>
          </span>
          <span  aria-hidden="true">
            <Icon name="arrowR" size={14} />
          </span>
          {finished && (
            <span  role="button" aria-label="Dismiss"
              onClick={(e) => { e.stopPropagation(); setDismissed(true); }}>×</span>
          )}
        </button>
      )}

      {open && (
        <aside  role="complementary" aria-label="Web scrape">
          <header >
            <div >
              <span >{running && <Spin sm />}{meta.label}</span>
              <span >Web scrape</span>
            </div>
            <div >
              {running && <button  onClick={() => { stopScrape().catch(() => {}); }}>Stop</button>}
              <button  onClick={() => setOpen(false)} aria-label="Collapse panel" title="Collapse">
                <Icon name="collapse" size={15} />
              </button>
            </div>
          </header>

          {query && <div >“{query}”</div>}
          {status === 'error' && st?.error && <div >{st.error}</div>}

          <div >
            <Stat label="Status" value={meta.label} />
            <Stat label="Pages" value={pageCount} />
            <Stat label="Items" value={itemCount} />
          </div>

          <div >
            <span >Live activity</span>
            {running && <span ><Spin sm /> streaming</span>}
          </div>
          <div  ref={logRef}>
            {logs.length === 0
              ? <div >{running ? 'Waiting for the scraper to report…' : 'No activity logged.'}</div>
              : logs.slice(-300).map((l, i) => <LogLine key={i} line={l} />)}
          </div>

          {items.length > 0 && (
            <>
              <div >
                <span >Scraped data</span>
                <span >{itemCount}</span>
              </div>
              <div >
                {items.slice(-40).reverse().map((it, i) => <ItemCard key={i} it={it} />)}
              </div>
            </>
          )}
        </aside>
      )}
    </>
  );
}
