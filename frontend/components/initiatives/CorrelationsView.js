'use client';

/*
  Validate → Correlations sub-tab. Renders the METRIC-level correlations the backend computes from the
  investigation's OWN knowledge graph: pairs of (integration·stream) activity series that MOVE TOGETHER
  — a real Pearson r + lead/lag on daily signal counts — GROUNDED by the KG entities the two sides share
  (the cross-relation between nodes), with one small AI call writing the how/mechanism/confounders prose.

  Plugged into the other ValidateTab's Correlations slot; OUR theme (design-system tokens, iv-cor-* — the
  reference screenshot was a data/layout guide only, not a style to copy). Self-contained on purpose so it
  doesn't touch the shared graph code.
*/

import { useState, useEffect, useCallback } from 'react';
import { getCorrelations } from '@/lib/initiativesApi';

// ── brand logos (same Iconify `logos:` map the rest of Initiatives uses) ──
const BRAND_ICON = {
  amplitude: 'amplitude-icon', stripe: 'stripe', github: 'github-icon', gitlab: 'gitlab',
  notion: 'notion-icon', linear: 'linear-icon', sentry: 'sentry-icon', jira: 'jira',
  confluence: 'confluence', zendesk: 'zendesk-icon', posthog: 'posthog-icon', mixpanel: 'mixpanel',
  datadog: 'datadog', slack: 'slack-icon', figma: 'figma', intercom: 'intercom-icon',
  gdrive: 'google-drive', teams: 'microsoft-teams', pagerduty: 'pagerduty', twilio: 'twilio',
  salesforce: 'salesforce', google: 'google-icon',
};
const INT_LABEL = (s) => (s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function Logo({ slug, name, size = 18 }) {
  const [bad, setBad] = useState(false);
  const icon = BRAND_ICON[slug];
  if (!icon || bad) {
    return <span className="iv-cor-logo iv-cor-logo--init" style={{ width: size, height: size }}>{(name || slug || '?')[0]?.toUpperCase()}</span>;
  }
  return (
    <span className="iv-cor-logo" style={{ width: size, height: size }}>
      <img src={`https://api.iconify.design/logos:${icon}.svg`} alt="" loading="lazy" onError={() => setBad(true)} />
    </span>
  );
}

// ── inline icons (stroke, currentColor) ──
const G = {
  chev: <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  link: <path d="M9 15l6-6M10.5 7l1.2-1.2a3.5 3.5 0 015 5L16.5 12M13.5 17l-1.2 1.2a3.5 3.5 0 01-5-5L8.5 12" strokeLinecap="round" strokeLinejoin="round" />,
  download: <path d="M12 4v11M7 11l5 5 5-5M5 20h14" strokeLinecap="round" strokeLinejoin="round" />,
  dot: <circle cx="12" cy="12" r="3.2" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  flow: <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  spark: <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z" strokeLinejoin="round" />,
};
function Ic({ k, size = 14, fill = false }) {
  return (
    <svg className="iv-cor-ic" viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" aria-hidden="true">{G[k] || G.dot}</svg>
  );
}

// ── data colours (kept hardcoded per the theme rule — band / verdict / direction) ──
const BAND_COLOR = { high: '#2f9e6b', medium: '#b8862f', low: '#8a8478' };
const BAND_LABEL = { high: 'high', medium: 'medium', low: 'low' };
const VERDICT = {
  strong: { color: '#2f9e6b', text: 'Strong relationship · safe to anchor' },
  moderate: { color: '#b8862f', text: 'Moderate relationship · corroborate before anchoring' },
  weak: { color: '#8a8478', text: 'Weak signal · directional only' },
};

const csvEsc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
const slugify = (s) => (s || 'pair').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

function download(name, text, mime) {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// dual sparkline — each series normalised to its own peak so both stay visible
function Spark({ a = [], b = [], w = 168, h = 38 }) {
  const n = Math.max(a.length, b.length);
  if (n < 2) return null;
  const maxA = Math.max(1, ...a), maxB = Math.max(1, ...b);
  const px = (i) => (i / (n - 1)) * (w - 4) + 2;
  const py = (v, mx) => h - 3 - (v / mx) * (h - 8);
  const path = (arr, mx) => arr.map((v, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(v, mx).toFixed(1)}`).join(' ');
  return (
    <svg className="iv-cor-spark" viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none" aria-hidden="true">
      <line x1="2" y1={h - 2.5} x2={w - 2} y2={h - 2.5} className="iv-cor-spark-base" />
      <path d={path(b, maxB)} className="iv-cor-spark-b" fill="none" />
      <path d={path(a, maxA)} className="iv-cor-spark-a" fill="none" />
    </svg>
  );
}

function OutcomeChips({ o }) {
  const items = [['failure', o?.failure, '#c0492b'], ['success', o?.success, '#2f9e6b'], ['neutral', o?.neutral, '#8a8478']]
    .filter(([, v]) => v > 0);
  if (!items.length) return null;
  return (
    <span className="iv-cor-oc">
      {items.map(([k, v, c]) => <span key={k} className="iv-cor-oc-item"><span className="iv-cor-oc-dot" style={{ background: c }} /> {v} {k}</span>)}
    </span>
  );
}

function leaderText(p) {
  if (p.lead === 'sync' || !p.lag_days) return 'Move synchronously (no lead)';
  const leader = p.lead === 'a' ? p.a.label : p.b.label;
  const follower = p.lead === 'a' ? p.b.label : p.a.label;
  return `${leader} leads ${follower} by ~${p.lag_days} day${p.lag_days === 1 ? '' : 's'}`;
}

function Section({ label, children }) {
  return (
    <div className="iv-cor-sec">
      <div className="iv-cor-sec-lbl">{label}</div>
      <div className="iv-cor-sec-body">{children}</div>
    </div>
  );
}

function Card({ p, days, open, onToggle }) {
  const band = BAND_COLOR[p.band] || BAND_COLOR.low;
  const verdict = VERDICT[p.verdict] || VERDICT.weak;
  const hasR = p.r != null;
  const strength = hasR ? Math.min(1, p.abs_r) : Math.min(1, (p.coverage_pct || 0) / 100);

  const exportCsv = () => {
    const a = p.series?.a || [], b = p.series?.b || [];
    const head = ['date', p.a.label, p.b.label].map(csvEsc).join(',');
    const lines = [head];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      lines.push([days?.[i] || `day ${i + 1}`, a[i] ?? 0, b[i] ?? 0].map(csvEsc).join(','));
    }
    download(`${slugify(p.a.label)}__${slugify(p.b.label)}.csv`, lines.join('\n'), 'text/csv');
  };
  const exportJson = () => {
    const { _score, ...clean } = p;
    download(`${slugify(p.a.label)}__${slugify(p.b.label)}.json`, JSON.stringify(clean, null, 2), 'application/json');
  };

  return (
    <section className={`iv-cor-card${open ? ' open' : ''}`}>
      <button type="button" className="iv-cor-head" onClick={onToggle} aria-expanded={open}>
        <span className="iv-cor-pair">
          <span className="iv-cor-metric"><Logo slug={p.a.integration} name={p.a.label} size={18} /> <span className="iv-cor-metric-lbl">{p.a.label}</span></span>
          <span className="iv-cor-link"><Ic k="link" size={14} /></span>
          <span className="iv-cor-metric"><Logo slug={p.b.integration} name={p.b.label} size={18} /> <span className="iv-cor-metric-lbl">{p.b.label}</span></span>
        </span>
        <span className="iv-cor-head-r">
          <span className="iv-cor-strength" title={hasR ? `Pearson r ${p.r}` : `${p.coverage_pct}% overlap`}>
            <span className="iv-cor-strength-lbl">{hasR ? 'r' : 'overlap'}</span>
            <span className="iv-cor-strength-val" style={{ color: band }}>{hasR ? p.r : `${p.coverage_pct}%`}</span>
            <span className="iv-cor-strength-track"><span className="iv-cor-strength-fill" style={{ width: `${strength * 100}%`, background: band }} /></span>
          </span>
          <span className="iv-cor-lag">{p.lead === 'sync' || !p.lag_days ? 'sync' : `lag ${p.lag_days}d`}</span>
          <span className="iv-cor-band" style={{ color: band, borderColor: `${band}55`, background: `${band}14` }}>{BAND_LABEL[p.band]}</span>
          <span className="iv-cor-chev"><Ic k="chev" size={15} /></span>
        </span>
      </button>

      <div className="iv-cor-sum">{p.summary}</div>

      {open && (
        <div className="iv-cor-body">
          {(p.series?.a?.length > 1) && (
            <div className="iv-cor-spark-wrap">
              <Spark a={p.series.a} b={p.series.b} />
              <div className="iv-cor-spark-leg">
                <span><i className="iv-cor-swatch iv-cor-swatch--a" /> {p.a.label}</span>
                <span><i className="iv-cor-swatch iv-cor-swatch--b" /> {p.b.label}</span>
              </div>
            </div>
          )}

          <div className="iv-cor-grid">
            <Section label="How they relate">{p.how_they_relate || '—'}</Section>
            {p.mechanism ? <Section label="Mechanism">{p.mechanism}</Section> : null}
            <Section label="Signal detail">
              <div className="iv-cor-detail">
                <div className="iv-cor-detail-row"><Ic k="flow" size={13} /> {leaderText(p)}</div>
                {hasR && <div className="iv-cor-detail-row"><Ic k="spark" size={13} /> Pearson r {p.r} over {p.window_days}-day window · {p.points} active points</div>}
                <div className="iv-cor-detail-row"><OutcomeChips o={p.a.outcomes} /></div>
                <div className="iv-cor-detail-row"><OutcomeChips o={p.b.outcomes} /></div>
              </div>
            </Section>
            <Section label="Coverage">
              <div className="iv-cor-cov">{p.coverage_note}</div>
              {p.shared_entities?.length > 0 && (
                <div className="iv-cor-ents">
                  {p.shared_entities.map((e, i) => <span key={i} className="iv-cor-ent" title={e.type}>{e.label}</span>)}
                </div>
              )}
            </Section>
            <Section label="Confounders / caveats">{p.confounders || 'None detected in this window.'}</Section>
          </div>

          <div className="iv-cor-foot">
            <div className="iv-cor-tools">
              <span className="iv-cor-tools-lbl">Open source tools</span>
              {[p.a, p.b].map((m, i) => (
                <span key={i} className="iv-cor-tool"><Logo slug={m.integration} name={m.label} size={15} /> {INT_LABEL(m.integration)}{m.stream ? ` · ${m.stream}` : ''}</span>
              ))}
            </div>
            <div className="iv-cor-foot-r">
              <button className="iv-cor-dl" onClick={exportCsv}><Ic k="download" size={13} /> CSV</button>
              <button className="iv-cor-dl" onClick={exportJson}><Ic k="download" size={13} /> JSON</button>
            </div>
          </div>

          <div className="iv-cor-verdict" style={{ color: verdict.color, borderColor: `${verdict.color}40`, background: `${verdict.color}10` }}>
            <Ic k="check" size={14} /> {verdict.text}
          </div>
        </div>
      )}
    </section>
  );
}

export default function CorrelationsView({ iid }) {
  const [data, setData] = useState(null);   // null = loading
  const [err, setErr] = useState(null);
  const [openIdx, setOpenIdx] = useState(0);

  const load = useCallback(() => {
    let live = true;
    setData(null); setErr(null);
    getCorrelations(iid)
      .then((d) => { if (live) { setData(d || {}); setOpenIdx(0); } })
      .catch((e) => { if (live) setErr(e.message || 'Could not compute correlations'); });
    return () => { live = false; };
  }, [iid]);

  useEffect(() => load(), [load]);

  if (err) return <div className="iv-cor"><div className="iv-cor-error" role="alert">{err}</div></div>;
  if (!data) {
    return (
      <div className="iv-cor">
        <div className="iv-cor-intro iv-cor-intro--skel" />
        {[...Array(3)].map((_, i) => <div key={i} className="iv-cor-skel" />)}
      </div>
    );
  }

  const intro = data.intro || {};
  const corrs = data.correlations || [];
  const NOUN = { entity: 'knowledge-graph nodes', cluster: 'issue clusters', signal: 'cross-linked signals', stream: 'streams', outcome: 'outcomes' };
  const noun = NOUN[intro.dimension] || 'metrics';

  return (
    <div className="iv-cor">
      <p className="iv-cor-intro">
        Pairs of {noun} that move together — {intro.method || 'measured over the investigation window'}
        {intro.window_days ? ` on ${intro.window_days}-day windows` : ''}. Each pair is grounded in the cross-relation
        the two sides share in the knowledge graph — a shared entity, or signals that involve both. <b>Click a row to see how they relate.</b>
        {intro.pairs != null && <span className="iv-cor-intro-meta"> · {intro.pairs} of {intro.metrics} {noun} paired</span>}
      </p>

      {corrs.length === 0 ? (
        <div className="iv-cor-empty">
          <div className="iv-cor-empty-ic"><Ic k="link" size={20} /></div>
          <div className="iv-cor-empty-title">No correlations to show</div>
          <p>{data.note || 'This investigation’s signals don’t form metric pairs that move together or share knowledge-graph entities.'}</p>
        </div>
      ) : (
        <div className="iv-cor-list">
          {corrs.map((p, i) => (
            <Card key={i} p={p} days={intro.days} open={openIdx === i} onToggle={() => setOpenIdx(openIdx === i ? -1 : i)} />
          ))}
        </div>
      )}
    </div>
  );
}
