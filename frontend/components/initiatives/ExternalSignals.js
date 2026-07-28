'use client';

/* "What people are saying online" — the voice-of-customer / external-web-signal section.
   Renders an investigation's `external_signals` (produced by brain/read/external_signals.py):
   a net-sentiment header + volume, the top sources, recurring themes, and verbatim quotes with
   links to their source. Used in the initiative detail (the whole-product-picture the PM wants)
   and reusable anywhere a result carries external_signals.

   Grounded + honest: every number is a real scraped-mention count; counts are labelled
   "mentions" (NOT unique customers — scrape dedup is intentionally skipped). Renders nothing
   when there is no external signal. Pure presentational; token-driven, dark + light. */

import { Icon } from '@/components/atmos-ui';

function host(u) {
  if (!u) return '';
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return String(u).replace(/^https?:\/\/(www\.)?/, '').split('/')[0]; }
}

/* Exported: the cluster legend and Validate need the same site marks, and a second copy of the
   relay call is how two surfaces end up disagreeing about fallbacks. */
export function Favicon({ domain, size = 16 }) {
  const d = (domain || '').replace(/^www\./, '');
  if (!d) return <span className="exs-fav exs-fav--none" style={{ width: size, height: size }} aria-hidden />;
  // same-origin relay (app/api/favicon) — body-less 404 on failure so the tile can fall back
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="exs-fav" src={`/api/favicon?domain=${encodeURIComponent(d)}`} alt=""
         width={size} height={size} loading="lazy" referrerPolicy="no-referrer"
         onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
  );
}

function SentimentPill({ s }) {
  const k = (s || 'neutral').toLowerCase();
  const label = k === 'negative' ? 'Negative' : k === 'positive' ? 'Positive' : 'Neutral';
  return <span className={`exs-pill exs-pill--${k}`}>{label}</span>;
}

export default function ExternalSignals({ data, compact = false }) {
  const ext = data || {};
  if (!ext || !ext.present || !ext.total) return null;

  const net = ext.net_sentiment || null;
  const sources = (ext.top_sources || []).filter((s) => s && s.host);
  const themes = ext.themes || [];
  const quotes = ext.quotes || [];

  return (
    <section className="exs">
      <header className="exs-head">
        <span className="exs-head__ic"><Icon name="globe" size={16} /></span>
        <div className="exs-head__t">
          <h3 className="exs-title">What people are saying online</h3>
          <p className="exs-sub">
            {ext.total} external mention{ext.total === 1 ? '' : 's'}
            {sources.length ? <> across {sources.length} site{sources.length === 1 ? '' : 's'}</> : null}
          </p>
        </div>
        {net && (
          <div className={`exs-net exs-net--${net.net_pct < 0 ? 'neg' : net.net_pct > 0 ? 'pos' : 'flat'}`}>
            <span className="exs-net__v">{net.net_pct > 0 ? '+' : ''}{net.net_pct}%</span>
            <span className="exs-net__l">net sentiment</span>
          </div>
        )}
      </header>

      {net && (
        <div className="exs-bar" title={`${net.negative} negative · ${net.positive} positive · ${net.neutral} neutral`}>
          {net.negative > 0 && <span className="exs-bar__seg exs-bar__seg--neg" style={{ flex: net.negative }} />}
          {net.neutral > 0 && <span className="exs-bar__seg exs-bar__seg--neu" style={{ flex: net.neutral }} />}
          {net.positive > 0 && <span className="exs-bar__seg exs-bar__seg--pos" style={{ flex: net.positive }} />}
        </div>
      )}

      {sources.length > 0 && (
        <div className="exs-sources">
          {sources.slice(0, 8).map((s) => (
            <span className="exs-source" key={s.host}>
              <Favicon domain={s.host} size={14} />
              <span className="exs-source__h">{s.host}</span>
              <span className="exs-source__c">{s.count}</span>
            </span>
          ))}
        </div>
      )}

      {themes.length > 0 && (
        <div className="exs-themes">
          {themes.map((t) => (
            <div className="exs-theme" key={t.label}>
              <div className="exs-theme__top">
                <span className="exs-theme__label">{t.label}</span>
                <SentimentPill s={t.sentiment} />
                <span className="exs-theme__vol">{t.volume} mention{t.volume === 1 ? '' : 's'}</span>
              </div>
              {!compact && (t.quotes || []).slice(0, 2).map((q, i) => (
                <blockquote className="exs-quote" key={i}>
                  <span className="exs-quote__t">“{q.quote}”</span>
                  {q.url ? (
                    <a className="exs-quote__src" href={q.url} target="_blank" rel="noopener noreferrer">
                      <Favicon domain={q.domain || host(q.url)} size={12} />
                      {q.domain || host(q.url)}
                      <Icon name="link" size={11} />
                    </a>
                  ) : (
                    <span className="exs-quote__src">{q.domain || host(q.url)}</span>
                  )}
                </blockquote>
              ))}
            </div>
          ))}
        </div>
      )}

      {themes.length === 0 && quotes.length > 0 && (
        <div className="exs-themes">
          {quotes.slice(0, 5).map((q, i) => (
            <blockquote className="exs-quote exs-quote--flat" key={i}>
              <SentimentPill s={q.sentiment} />
              <span className="exs-quote__t">“{q.quote}”</span>
              {q.url && (
                <a className="exs-quote__src" href={q.url} target="_blank" rel="noopener noreferrer">
                  <Favicon domain={q.domain || host(q.url)} size={12} /> {q.domain || host(q.url)}
                </a>
              )}
            </blockquote>
          ))}
        </div>
      )}

      <p className="exs-foot">Scraped from public web sources · counts are mentions, not unique people</p>
    </section>
  );
}
