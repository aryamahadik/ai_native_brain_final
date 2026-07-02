'use client';

// Sources & scrapes — the AI web scraper UI. You give a query; the backend runs ai_web_scraper.py:
// it fires MULTIPLE DuckDuckGo searches, opens each result URL one-by-one in a stealth Chrome, and
// has Mistral extract structured JSON. The live log (same detail as the terminal) streams on the left
// while the extracted items fill the right. A "Pages per site" stepper adjusts pagination depth.
import { useState, useEffect, useRef, useCallback } from 'react';

const API = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

const DEPTHS = [
  { id: 'low', label: 'Quick' },
  { id: 'med', label: 'Standard' },
  { id: 'high', label: 'Deep' },
];

function sentimentClass(s) {
  const v = (s || '').toLowerCase();
  if (v === 'positive') return 'pos';
  if (v === 'negative') return 'neg';
  return 'neu';
}

export default function SourcesPage() {
  const [query, setQuery] = useState('');
  const [depth, setDepth] = useState('low');
  const [maxPages, setMaxPages] = useState(5);
  const [status, setStatus] = useState('idle');   // idle | running | done | stopped | error
  const [error, setError] = useState(null);
  const [logs, setLogs] = useState([]);
  const [items, setItems] = useState([]);
  const [pageCount, setPageCount] = useState(0);
  const logRef = useRef(null);
  const pollRef = useRef(null);
  const stickRef = useRef(true);

  const running = status === 'running';

  // auto-scroll the log to the bottom while the user is already at the bottom
  useEffect(() => {
    const el = logRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [logs]);

  const poll = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([
        fetch(`${API}/api/webscrape/status`).then((x) => x.json()),
        fetch(`${API}/api/webscrape/result`).then((x) => x.json()),
      ]);
      if (s?.logs) setLogs(s.logs);
      if (s?.error) setError(s.error);
      if (r?.items) setItems(r.items);
      if (typeof r?.page_count === 'number') setPageCount(r.page_count);
      const st = s?.status || 'idle';
      setStatus(st);
      if (st !== 'running' && pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    } catch {
      /* transient — keep polling */
    }
  }, []);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  // RESTORE on mount — navigating to another section unmounts this component, but the scrape keeps
  // running in the backend (it owns the status + log buffer + result file). So on (re)mount we pull
  // that state back and resume polling if it's still live — the logs/results/status are preserved.
  useEffect(() => {
    let alive = true;
    try {                                        // form inputs survive nav + reload
      const f = JSON.parse(localStorage.getItem('atmos_scrape_form') || 'null');
      if (f) { if (f.query) setQuery(f.query); if (f.depth) setDepth(f.depth); if (f.maxPages) setMaxPages(f.maxPages); }
    } catch { /* ignore */ }
    (async () => {
      try {
        const [s, r] = await Promise.all([
          fetch(`${API}/api/webscrape/status`).then((x) => x.json()),
          fetch(`${API}/api/webscrape/result`).then((x) => x.json()),
        ]);
        if (!alive) return;
        const st = s?.status || 'idle';
        if (st !== 'idle') {                      // a scrape is running or just finished → restore it
          if (s?.query) setQuery(s.query);
          if (s?.logs) setLogs(s.logs);
          if (s?.error) setError(s.error);
          if (r?.items) setItems(r.items);
          if (typeof r?.page_count === 'number') setPageCount(r.page_count);
          setStatus(st);
          if (st === 'running') {
            if (pollRef.current) clearInterval(pollRef.current);
            pollRef.current = setInterval(poll, 1800);
          }
        }
      } catch { /* ignore */ }
    })();
    return () => { alive = false; };
  }, [poll]);

  // persist the form inputs so the query / depth / pages survive navigation + reload
  useEffect(() => {
    try { localStorage.setItem('atmos_scrape_form', JSON.stringify({ query, depth, maxPages })); } catch { /* ignore */ }
  }, [query, depth, maxPages]);

  const start = useCallback(async () => {
    const q = query.trim();
    if (!q || running) return;
    setError(null); setLogs([]); setItems([]); setPageCount(0); setStatus('running');
    try {
      const res = await fetch(`${API}/api/webscrape/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, max_pages: maxPages, intensity: depth }),
      }).then((x) => x.json());
      if (!res?.ok) { setStatus('error'); setError(res?.error || 'Could not start the scrape.'); return; }
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(poll, 1800);
      poll();
    } catch (e) {
      setStatus('error'); setError(`Could not reach the backend (${e.message}).`);
    }
  }, [query, maxPages, depth, running, poll]);

  const stop = useCallback(async () => {
    try { await fetch(`${API}/api/webscrape/stop`, { method: 'POST' }); } catch { /* ignore */ }
  }, []);

  const onLogScroll = () => {
    const el = logRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };

  const statusLabel =
    status === 'idle' ? 'Ready' :
    status === 'running' ? 'Scraping — opening each result in Chrome and extracting' :
    status === 'done' ? 'Done' :
    status === 'stopped' ? 'Stopped' :
    status === 'error' ? `Error — ${error || 'see logs'}` : '';

  return (
    <div >
      {/* ── DARK FEATURE BAND — the Cohere hero moment: eyebrow + monumental display title +
            lead, with the boxy query + run control docked right inside the band. ───────────── */}
      <header >
        <div >
          <div >
            <span >Web intelligence</span>
            <h1 >Sources &amp; scrapes</h1>
            <p >
              Give a query — the AI web scraper searches the web, opens each result one-by-one in a
              real browser, and extracts structured data with AI.
            </p>
          </div>

          <div >
            <div >
              <></>
              <input
                
                placeholder="What to research on the web — e.g. “jiffy shirts reviews”, “DTF transfer print quality”…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') start(); }}
                disabled={running}
              />
              {running ? (
                <button  onClick={stop}>Stop</button>
              ) : (
                <button  onClick={start} disabled={!query.trim()}>Start scrape</button>
              )}
            </div>

            <div >
              <div >
                <span >Search depth</span>
                <div >
                  {DEPTHS.map((d) => (
                    <button key={d.id} type="button"
                      
                      onClick={() => !running && setDepth(d.id)} disabled={running}>{d.label}</button>
                  ))}
                </div>
              </div>

              <div >
                <span >Pages per site</span>
                <div >
                  <button type="button" onClick={() => setMaxPages((n) => Math.max(1, n - 1))} disabled={running} aria-label="Fewer pages">−</button>
                  <span >{maxPages}</span>
                  <button type="button" onClick={() => setMaxPages((n) => Math.min(30, n + 1))} disabled={running} aria-label="More pages">+</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── status / counts strip ── */}
      <div >
        <span  />
        <span >{statusLabel}</span>
        {(items.length > 0 || pageCount > 0) && (
          <span >{items.length} item{items.length === 1 ? '' : 's'} · {pageCount} page{pageCount === 1 ? '' : 's'}</span>
        )}
      </div>

      {/* ── editorial body: live log (left) | extracted data (right) ── */}
      <div >
        <div >
          <div >Live log</div>
          <div  ref={logRef} onScroll={onLogScroll}>
            {logs.length === 0 ? (
              <div >{running ? 'Starting…' : 'The scraper log (the same detail you see in the terminal) shows here while it runs.'}</div>
            ) : logs.map((l, i) => <div  key={i}>{l}</div>)}
          </div>
        </div>

        <div >
          <div >Extracted data {items.length > 0 && <span >{items.length}</span>}</div>
          <div >
            {items.length === 0 ? (
              <div >{running ? 'Extracted items will appear here as each page is scraped…' : 'No data yet. Start a scrape above.'}</div>
            ) : items.map((it, i) => {
              let host = '';
              try { host = new URL(it._url).hostname.replace('www.', ''); } catch { host = it._url || ''; }
              return (
                <div  key={i}>
                  <div >
                    {it.type && <span >{it.type}</span>}
                    {it.sentiment && <span >{it.sentiment}</span>}
                    {it.rating != null && <span >★ {it.rating}{it.scale ? ` / ${it.scale}` : ''}</span>}
                    {it.date && <span >{it.date}</span>}
                  </div>
                  {it.title && <div >{it.title}</div>}
                  {it.text && <div >{it.text}</div>}
                  {it._url && <a  href={it._url} target="_blank" rel="noreferrer noopener">{host}</a>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
