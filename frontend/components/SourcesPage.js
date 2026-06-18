'use client';

// Sources & scrapes — the AI web scraper UI. You give a query; the backend runs ai_web_scraper.py:
// it fires MULTIPLE DuckDuckGo searches, opens each result URL one-by-one in a stealth Chrome, and
// has Mistral extract structured JSON. The live log (same detail as the terminal) streams on the left
// while the extracted items fill the right. A "Pages per site" stepper adjusts pagination depth.
import { useState, useEffect, useRef, useCallback } from 'react';
import './sources.css';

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
    <div className="src-page">
      {/* ── DARK FEATURE BAND — the Cohere hero moment: eyebrow + monumental display title +
            lead, with the boxy query + run control docked right inside the band. ───────────── */}
      <header className="src-hero">
        <div className="src-hero-grid">
          <div className="src-hero-text">
            <span className="src-eyebrow">Web intelligence</span>
            <h1 className="src-hero-title">Sources &amp; scrapes</h1>
            <p className="src-hero-lead">
              Give a query — the AI web scraper searches the web, opens each result one-by-one in a
              real browser, and extracts structured data with AI.
            </p>
          </div>

          <div className="src-hero-search">
            <div className="src-q-wrap">
              <svg className="src-q-ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" strokeLinecap="round" />
              </svg>
              <input
                className="src-q"
                placeholder="What to research on the web — e.g. “jiffy shirts reviews”, “DTF transfer print quality”…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') start(); }}
                disabled={running}
              />
              {running ? (
                <button className="src-go src-go--stop" onClick={stop}>Stop</button>
              ) : (
                <button className="src-go" onClick={start} disabled={!query.trim()}>Start scrape</button>
              )}
            </div>

            <div className="src-hero-controls">
              <div className="src-field">
                <span className="src-field-l">Search depth</span>
                <div className="src-seg">
                  {DEPTHS.map((d) => (
                    <button key={d.id} type="button"
                      className={`src-seg-b${depth === d.id ? ' on' : ''}`}
                      onClick={() => !running && setDepth(d.id)} disabled={running}>{d.label}</button>
                  ))}
                </div>
              </div>

              <div className="src-field">
                <span className="src-field-l">Pages per site</span>
                <div className="src-step">
                  <button type="button" onClick={() => setMaxPages((n) => Math.max(1, n - 1))} disabled={running} aria-label="Fewer pages">−</button>
                  <span className="src-step-v">{maxPages}</span>
                  <button type="button" onClick={() => setMaxPages((n) => Math.min(30, n + 1))} disabled={running} aria-label="More pages">+</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── status / counts strip ── */}
      <div className="src-statusbar">
        <span className={`src-dot src-dot--${status}`} />
        <span className="src-status-txt">{statusLabel}</span>
        {(items.length > 0 || pageCount > 0) && (
          <span className="src-counts">{items.length} item{items.length === 1 ? '' : 's'} · {pageCount} page{pageCount === 1 ? '' : 's'}</span>
        )}
      </div>

      {/* ── editorial body: live log (left) | extracted data (right) ── */}
      <div className="src-body">
        <div className="src-logcol">
          <div className="src-col-h">Live log</div>
          <div className="src-log" ref={logRef} onScroll={onLogScroll}>
            {logs.length === 0 ? (
              <div className="src-log-empty">{running ? 'Starting…' : 'The scraper log (the same detail you see in the terminal) shows here while it runs.'}</div>
            ) : logs.map((l, i) => <div className="src-log-line" key={i}>{l}</div>)}
          </div>
        </div>

        <div className="src-rescol">
          <div className="src-col-h">Extracted data {items.length > 0 && <span className="src-col-h-n">{items.length}</span>}</div>
          <div className="src-results">
            {items.length === 0 ? (
              <div className="src-res-empty">{running ? 'Extracted items will appear here as each page is scraped…' : 'No data yet. Start a scrape above.'}</div>
            ) : items.map((it, i) => {
              let host = '';
              try { host = new URL(it._url).hostname.replace('www.', ''); } catch { host = it._url || ''; }
              return (
                <div className="src-card" key={i}>
                  <div className="src-card-top">
                    {it.type && <span className="src-type">{it.type}</span>}
                    {it.sentiment && <span className={`src-sent src-sent--${sentimentClass(it.sentiment)}`}>{it.sentiment}</span>}
                    {it.rating != null && <span className="src-rating">★ {it.rating}{it.scale ? ` / ${it.scale}` : ''}</span>}
                    {it.date && <span className="src-date">{it.date}</span>}
                  </div>
                  {it.title && <div className="src-card-title">{it.title}</div>}
                  {it.text && <div className="src-card-text">{it.text}</div>}
                  {it._url && <a className="src-card-src" href={it._url} target="_blank" rel="noreferrer noopener">{host}</a>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
