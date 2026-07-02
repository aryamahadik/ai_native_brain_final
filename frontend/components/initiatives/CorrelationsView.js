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

import { useState, useEffect, useCallback, useRef } from 'react';
import { getEvidence, markEvidence, proceedDecide } from '@/lib/initiativesApi';
import { toast, confirmDialog } from '@/lib/notify';
import './correlations.css';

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

// ── data colours — driven by the .iv-page app2 tokens (strong/accent · moderate/warn · weak/text-3 ·
//    counter/danger), never hardcoded hex, so both themes stay in sync automatically ──
const BAND_COLOR = { high: 'var(--a2-success)', medium: 'var(--a2-warn)', low: 'var(--a2-text3)' };
const BAND_LABEL = { high: 'high', medium: 'medium', low: 'low' };
const VERDICT = {
  strong: { color: 'var(--accent)', text: 'Strong relationship · safe to anchor' },
  moderate: { color: 'var(--a2-warn)', text: 'Moderate relationship · corroborate before anchoring' },
  weak: { color: 'var(--a2-text3)', text: 'Weak signal · directional only' },
};

// tint a token color into a border/background pair via color-mix (replaces hex-alpha-suffix
// concatenation now that colors are CSS var() references, not raw hex — same visual intent)
const tint = (color, borderPct = 45, bgPct = 12) => ({
  color,
  borderColor: `color-mix(in oklab, ${color} ${borderPct}%, transparent)`,
  background: `color-mix(in oklab, ${color} ${bgPct}%, var(--a2-over))`,
});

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
  const items = [['failure', o?.failure, 'var(--a2-danger)'], ['success', o?.success, 'var(--a2-success)'], ['neutral', o?.neutral, 'var(--a2-text3)']]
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
          <span className="iv-cor-band" style={tint(band)}>{BAND_LABEL[p.band]}</span>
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
            <Section label="How they relate">{p.how_they_relate || ''}</Section>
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

          <div className="iv-cor-verdict" style={tint(verdict.color, 40, 10)}>
            <Ic k="check" size={14} /> {verdict.text}
          </div>
        </div>
      )}
    </section>
  );
}

// ── signal correlations (chat / meeting signals mapped to the initiative by GLM) — rendered with the SAME
//    card UI as the metric correlations; the strength bar shows the relationship score R (0-10). ──────────
const scoreBand = (s) => (s >= 8 ? 'high' : s >= 5 ? 'medium' : 'low');
const scoreVerdict = (s) => (s >= 8 ? 'strong' : s >= 5 ? 'moderate' : 'weak');

// app2 att-row TYPE tag — a short uppercase label next to the title (MEETING/TRANSCRIPT/MESSAGE/
// STATEMENT/FILE); mapped from the same `sig.source` values already used for the icon/label below.
const SRC_TYPE_TAG = { page: 'STATEMENT', file: 'FILE', transcript: 'TRANSCRIPT', chat: 'MESSAGE' };

function relTimeShort(ts) {
  if (!ts) return '';
  const d = new Date((ts || '').replace(' ', 'T'));
  if (isNaN(d)) return '';
  const s = Math.max(1, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  const dd = Math.floor(h / 24); if (dd < 30) return `${dd}d ago`;
  return d.toLocaleDateString();
}

// impact string contract from the backend: "strengthened H2" | "weakened H1" | "new hypothesis H5" | ""
function impactText(impact, label) {
  if (!impact) return '';
  const cap = impact.charAt(0).toUpperCase() + impact.slice(1);
  return label ? `${cap} — ${label}` : cap;
}

function SignalCard({ sig, open, onToggle, onMark, marking, uncorrelated }) {
  const score = typeof sig.relation_score === 'number' ? sig.relation_score : null;
  const pending = !sig.correlation_done;
  const band = BAND_COLOR[scoreBand(score ?? 0)];
  const verdict = VERDICT[scoreVerdict(score ?? 0)] || VERDICT.weak;
  const srcIcon = sig.source === 'page' ? '📃' : sig.source === 'file' ? '📄' : sig.source === 'transcript' ? '🎙️' : '💬';
  const srcLabel = sig.source === 'page' ? 'Page' : sig.source === 'file' ? 'File' : sig.source === 'transcript' ? 'Meeting' : 'Chat';
  const target = sig.target_label || (sig.target_hid ? `Hypothesis ${sig.target_hid}` : 'This initiative’s problem');
  const strength = score != null ? Math.min(1, score / 10) : 0;
  const byWhen = [sig.by?.name, sig.time ? relTimeShort(sig.time) : null].filter(Boolean).join(' · ');

  return (
    <section className={`iv-cor-card${open ? ' open' : ''}`}>
      <button type="button" className="iv-cor-head" onClick={onToggle} aria-expanded={open}>
        <span className="iv-cor-pair">
          <span className="iv-cor-metric">
            <span className="iv-cor-logo iv-cor-logo--init" aria-hidden="true">{srcIcon}</span>
            <span className="iv-cor-metric-lbl">{sig.label}</span>
            <span className="iv-cor-typetag">{SRC_TYPE_TAG[sig.source] || 'STATEMENT'}</span>
          </span>
          <span className="iv-cor-link"><Ic k="link" size={14} /></span>
          <span className="iv-cor-metric"><span className="iv-cor-metric-lbl">{target}</span></span>
        </span>
        <span className="iv-cor-head-r">
          {byWhen && <span className="iv-cor-bywhen">{byWhen}</span>}
          {(() => {
            const n = sig.solution_count || sig.dupe_count || 1;     // duped + same-meaning folded into this solution
            if (!sig.is_solution && n <= 1) return null;             // only show where it's meaningful
            return (
              <span className={`iv-cor-solpill${sig.is_solution ? ' is-sol' : ''}`}
                title={sig.is_solution
                  ? `Solution cluster — ${n} signal${n === 1 ? '' : 's'} folded in (duplicates + same-meaning)`
                  : `${n} duplicate signals folded into this one`}>
                {sig.is_solution ? 'solution ' : ''}×{n}
              </span>
            );
          })()}
          {pending ? (
            <span className="iv-cor-pending">scoring…</span>
          ) : uncorrelated ? (
            <span className="iv-cor-offtopic" title="Judged off-topic for this initiative. The relationship score (R) only applies to signals related to the initiative.">off-topic</span>
          ) : (
            <span className="iv-cor-strength" title={`Relationship score ${score}/10`}>
              <span className="iv-cor-strength-lbl">R</span>
              <span className="iv-cor-strength-val" style={{ color: band }}>{score}</span>
              <span className="iv-cor-strength-track"><span className="iv-cor-strength-fill" style={{ width: `${strength * 100}%`, background: band }} /></span>
            </span>
          )}
          <span className="iv-cor-src-pill">{srcLabel.toLowerCase()}</span>
          {!pending && !uncorrelated && <span className="iv-cor-band" style={tint(band)}>{BAND_LABEL[scoreBand(score)]}</span>}
          <span className="iv-cor-chev"><Ic k="chev" size={15} /></span>
        </span>
      </button>

      <div className="iv-cor-sum">
        <span>{sig.why || sig.summary || (pending ? 'Scoring this signal against the initiative…' : 'No correlation detail.')}</span>
        {uncorrelated && !pending && (sig.marked
          ? <button className="iv-cor-marked iv-cor-marked--inline iv-cor-unmark" onClick={(e) => { e.stopPropagation(); onMark(false); }} disabled={marking} title="Click to remove from evidence">{marking ? 'Removing…' : <><Ic k="check" size={12} /> Evidence</>}</button>
          : <button className="iv-cor-mark iv-cor-mark--inline" onClick={(e) => { e.stopPropagation(); onMark(true); }} disabled={marking}>{marking ? 'Marking…' : <><Ic k="check" size={12} /> Mark as evidence</>}</button>)}
      </div>

      {open && (
        <div className="iv-cor-body">
          <div className="iv-cor-grid">
            <Section label={uncorrelated ? 'Why it does not correlate' : 'How they relate'}>{sig.why || sig.summary || '—'}</Section>
            {sig.hypothesis_impact ? <Section label="Mechanism">{impactText(sig.hypothesis_impact, sig.target_label)}</Section> : null}
            <Section label="Signal detail">
              <div className="iv-cor-detail">
                <div className="iv-cor-detail-row"><Ic k="dot" size={13} fill /> {sig.source === 'page' ? 'Tagged page' : sig.source === 'file' ? 'Uploaded file' : sig.source === 'transcript' ? 'Meeting transcript' : 'Live-chat message'}{sig.by?.name ? ` · ${sig.by.name}` : ''}</div>
                {sig.time && <div className="iv-cor-detail-row"><Ic k="spark" size={13} /> Captured {relTimeShort(sig.time)}</div>}
                {sig.marked && <div className="iv-cor-detail-row"><Ic k="check" size={13} /> Marked as evidence by the PM</div>}
              </div>
            </Section>
            <Section label="Coverage">
              <div className="iv-cor-cov">{uncorrelated
                ? 'Off-topic for this initiative — the relationship score (R) applies only to related signals, so none is shown here.'
                : score != null
                  ? `GLM relationship score ${score}/10 — grounded in the signal text vs the initiative’s problem and hypotheses.`
                  : 'Scoring in progress — refreshes automatically.'}</div>
            </Section>
            <Section label="Confounders / caveats">{uncorrelated
              ? 'GLM judged this signal off-topic for the initiative. You can still mark it as evidence to fold it into the hypotheses.'
              : 'None — grounded directly in the signal text.'}</Section>
          </div>

          <div className="iv-cor-foot">
            <div className="iv-cor-tools">
              <span className="iv-cor-tools-lbl">Source</span>
              <span className="iv-cor-tool"><span className="iv-cor-logo iv-cor-logo--init" aria-hidden="true">{srcIcon}</span> {sig.source === 'page' ? 'Tagged page' : sig.source === 'file' ? 'File upload' : sig.source === 'transcript' ? 'Meeting' : 'Live chat'}</span>
            </div>
            <div className="iv-cor-foot-r">
              {sig.marked
                ? <button className="iv-cor-marked iv-cor-unmark" onClick={() => onMark(false)} disabled={marking} title="Click to remove from evidence">{marking ? 'Removing…' : <><Ic k="check" size={13} /> Evidence</>}</button>
                : (uncorrelated && <button className="iv-cor-mark" onClick={() => onMark(true)} disabled={marking}>{marking ? 'Marking…' : <><Ic k="check" size={13} /> Mark as evidence</>}</button>)}
            </div>
          </div>

          {!pending && (
            <div className="iv-cor-verdict" style={tint(verdict.color, 40, 10)}>
              <Ic k="check" size={14} /> {verdict.text}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function SignalSection({ title, sub, cluster, open, onToggle, onMark, marking, uncorrelated }) {
  const sigs = (cluster && (cluster.signals || cluster.sample)) || [];
  if (sigs.length === 0) return null;
  const total = (cluster && cluster.count != null) ? cluster.count : sigs.length;
  const capped = cluster && cluster.ids_capped;
  return (
    <section className="iv-cor-sigsec" role="region" aria-label={title}>
      <div className="iv-cor-sigsec-head">
        <span className="iv-cor-sigsec-title"><i className={`iv-cor-sigbullet ${uncorrelated ? 'un' : 'rel'}`} /> {title}</span>
        <span className="iv-cor-sigsec-meta">
          {capped ? `showing ${sigs.length} of ${total}` : `${total} LINKED`}
          {!uncorrelated && cluster.avg_score != null ? ` · avg R ${cluster.avg_score}/10` : ''}
        </span>
      </div>
      {sub && <p className="iv-cor-sigsec-sub">{sub}</p>}
      <div className="iv-cor-list">
        {sigs.map((s) => (
          <SignalCard key={s.id} sig={s} uncorrelated={uncorrelated}
            open={open === s.id} onToggle={() => onToggle(open === s.id ? null : s.id)}
            onMark={(marked) => onMark(s, marked)} marking={marking === s.id} />
        ))}
      </div>
    </section>
  );
}

export default function CorrelationsView({ iid }) {
  // FAST, READ-ONLY: shows how the chat/meeting SIGNALS relate to this initiative, straight from the
  // already-computed verdicts (each signal is scored ONCE at ingest — never a full recompute here). The
  // only async work is the background backfill of any genuinely-unscored signal (intro.pending → poll).
  const [ev, setEv] = useState(null);       // { correlated, uncorrelated, intro }
  const [openSig, setOpenSig] = useState(null);
  const [marking, setMarking] = useState(null);
  const mounted = useRef(true);
  const pollRef = useRef(null);
  const pollCount = useRef(0);
  // Set mounted=true in the effect SETUP (not just useRef init): React Strict Mode (Next dev) mounts→unmounts
  // →re-mounts, and the first cleanup sets mounted=false. Without re-setting it true here, the re-mount's fetch
  // sees mounted=false and never calls setEv → the page is stuck on the skeleton ("not loading"). This was the bug.
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (pollRef.current) clearTimeout(pollRef.current); };
  }, []);

  const loadEvidence = useCallback((reset) => {
    if (reset) { setEv(null); pollCount.current = 0; }
    getEvidence(iid).then((d) => {
      if (!mounted.current) return;
      setEv(d || {});
      if (pollRef.current) clearTimeout(pollRef.current);
      // a just-tagged signal may be mid-ingest-scoring (~seconds) → poll a BOUNDED number of times, never forever.
      if ((d?.intro?.pending || 0) > 0 && pollCount.current < 8) {
        pollCount.current += 1;
        pollRef.current = setTimeout(() => loadEvidence(false), 5000);
      }
    }).catch(() => { /* non-blocking */ });
  }, [iid]);

  useEffect(() => { loadEvidence(true); }, [loadEvidence]);

  const mark = async (sig, marked = true) => {
    if (marking) return;
    setMarking(sig.id);
    try { const res = await markEvidence(iid, sig.id, marked); if (mounted.current && res?.ok) setEv(res); }
    catch { /* non-blocking */ }
    finally { if (mounted.current) setMarking(null); }
  };

  if (ev === null) {
    return (
      <div className="iv-cor">
        <div className="iv-cor-intro iv-cor-intro--skel" />
        {[...Array(3)].map((_, i) => <div key={i} className="iv-cor-skel" />)}
      </div>
    );
  }

  const evi = ev.intro || {};
  const cor = ev.correlated;
  const un = ev.uncorrelated;
  const corSigs = (cor && (cor.signals || cor.sample)) || [];
  const unSigs = (un && (un.signals || un.sample)) || [];
  const proceedInfo = ev.proceed || {};   // { can_proceed, confidence, threshold, solution_count }
  const [proceedBusy, setProceedBusy] = useState(false);

  const handleProceed = async () => {
    if (proceedBusy) return;
    setProceedBusy(true);
    try {
      const res = await proceedDecide(iid, { proceed: true });
      if (res?.ok) {
        toast('Proceeding to Decide — solutions are being carried over.', { kind: 'success' });
        setEv(res);
      } else if (res?.error === 'low_confidence') {
        const ok = await confirmDialog(
          `Confidence is ${res.confidence} (threshold ${res.threshold}). Proceed anyway?`,
          { title: 'Low confidence — proceed?', confirmLabel: 'Proceed', cancelLabel: 'Wait' }
        );
        if (ok) {
          const r2 = await proceedDecide(iid, { proceed: true, force: true });
          if (r2?.ok) {
            toast('Proceeding to Decide (forced).', { kind: 'success' });
            setEv(r2);
          }
        }
      } else {
        toast(res?.error || 'Could not proceed to Decide.');
      }
    } catch (e) {
      toast(e.message || 'Could not proceed to Decide.');
    } finally {
      setProceedBusy(false);
    }
  };

  return (
    <div className="iv-cor">
      <p className="iv-cor-intro">
        The <b>solution clusters</b> from this initiative’s <b>live-chat tags</b> &amp; <b>meeting transcripts</b> — each a
        proposed solution scored against the problem &amp; hypotheses (<b>R</b> 0-10), with a count of the duplicate &amp;
        same-meaning signals folded in. <b>Click a row to see how it relates.</b>
        {evi.pending > 0 && <span className="iv-cor-intro-meta"> · scoring {evi.pending} new signal{evi.pending !== 1 ? 's' : ''}…</span>}
      </p>

      {/* PROCEED TO DECIDE banner — appears when solution clusters are ready to carry */}
      {proceedInfo.can_proceed && (
        <div className={`iv-cor-proceed${proceedInfo.done ? ' done' : ''}`}>
          <div className="iv-cor-proceed-l">
            <div className="iv-cor-proceed-title">
              <Ic k="spark" size={15} /> {proceedInfo.done ? 'Solutions carried to Decide' : 'Proceed to Decide'}
            </div>
            <div className="iv-cor-proceed-sub">
              {proceedInfo.done
                ? `${proceedInfo.solution_count || 0} solution${(proceedInfo.solution_count || 0) !== 1 ? 's' : ''} now in Decide. Pick one as current to start Act.`
                : `${proceedInfo.solution_count || 0} solution${(proceedInfo.solution_count || 0) !== 1 ? 's' : ''} ready to carry. Confidence: ${proceedInfo.confidence || 0} (threshold ${proceedInfo.threshold || 0}).`}
            </div>
          </div>
          {!proceedInfo.done && (
            <button className="iv-cor-proceed-btn" onClick={handleProceed} disabled={proceedBusy}>
              {proceedBusy ? 'Proceeding…' : 'Proceed to Decide'}
            </button>
          )}
        </div>
      )}

      {(corSigs.length === 0 && unSigs.length === 0) ? (
        <div className="iv-cor-empty">
          <div className="iv-cor-empty-ic"><Ic k="link" size={20} /></div>
          <div className="iv-cor-empty-title">No solution signals yet</div>
          <p>When a live-chat tag or meeting transcript proposes a <b>solution</b>, it’s clustered here — correlated solutions carry into Decide, and you can mark an off-topic one as evidence.</p>
        </div>
      ) : (
        <>
          <SignalSection title="Correlated solutions" cluster={cor}
            sub="Proposed solutions tied to this initiative — each scored R/10, with the count of duplicate &amp; same-meaning signals folded in. These carry into Decide."
            open={openSig} onToggle={setOpenSig} onMark={mark} marking={marking} uncorrelated={false} />

          <SignalSection title="No-correlation solutions" cluster={un}
            sub="Proposed solutions judged off-topic — with why they don’t fit. Mark one as evidence to carry it into Decide."
            open={openSig} onToggle={setOpenSig} onMark={mark} marking={marking} uncorrelated={true} />
        </>
      )}
    </div>
  );
}
