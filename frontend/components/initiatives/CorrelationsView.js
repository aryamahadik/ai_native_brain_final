'use client';

/*
  Validate → Correlations sub-tab. Renders the METRIC-level correlations the backend computes from the
  investigation's OWN knowledge graph: pairs of (integration·stream) activity series that MOVE TOGETHER
  — a real Pearson r + lead/lag on daily signal counts — GROUNDED by the KG entities the two sides share
  (the cross-relation between nodes), with one small AI call writing the how/mechanism/confounders prose.

  Re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only presentation swapped). Adopts
  app3's correlation-item design language: `.block--box` boxed sections (eyebrow + N LINKED chip), the
  `.corr-item` expandable row (pair → strength/band → chevron), the `.corr-det` rich-detail grid, and
  BrandLogo / Avatar / Chip / Button / EmptyState. Scoped under `.atmos-ui`; the existing correlations.css
  import is kept for any structural leftovers.
*/

import { useState, useEffect, useCallback, useRef } from 'react';
import { getEvidence, markEvidence, proceedDecide } from '@/lib/initiativesApi';
import { toast, confirmDialog } from '@/lib/notify';
import { Button, BrandLogo, Chip, Icon, EmptyState, Spinner, Skeleton } from '@/components/atmos-ui';
import './correlations.css';

const INT_LABEL = (s) => (s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// ── inline icons (stroke, currentColor) for the detail rows / verdict / link glyph ──
const G = {
  chev: <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  link: <path d="M9 15l6-6M10.5 7l1.2-1.2a3.5 3.5 0 015 5L16.5 12M13.5 17l-1.2 1.2a3.5 3.5 0 01-5-5L8.5 12" strokeLinecap="round" strokeLinejoin="round" />,
  dot: <circle cx="12" cy="12" r="3.2" />,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  flow: <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  spark: <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z" strokeLinejoin="round" />,
};
function Ic({ k, size = 14, fill = false }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" aria-hidden="true">{G[k] || G.dot}</svg>
  );
}

// ── data colours — token-driven (strong=accent · moderate=warn · weak=text-3 · counter=danger) ──
const BAND_COLOR = { high: 'var(--accent)', medium: 'var(--warn)', low: 'var(--text-3)' };
const BAND_LABEL = { high: 'high', medium: 'medium', low: 'low' };
const VERDICT = {
  strong: { color: 'var(--accent)', text: 'Strong relationship · safe to anchor' },
  moderate: { color: 'var(--warn)', text: 'Moderate relationship · corroborate before anchoring' },
  weak: { color: 'var(--text-3)', text: 'Weak signal · directional only' },
};

// tint a token color into a border/background pair via color-mix (band chip + verdict box)
const tint = (color, borderPct = 45, bgPct = 12) => ({
  color,
  borderColor: `color-mix(in oklab, ${color} ${borderPct}%, transparent)`,
  background: `color-mix(in oklab, ${color} ${bgPct}%, var(--over))`,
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
      <line x1="2" y1={h - 2.5} x2={w - 2} y2={h - 2.5} stroke="var(--hairline)" />
      <path d={path(b, maxB)} fill="none" stroke="var(--text-3)" strokeWidth="1.4" />
      <path d={path(a, maxA)} fill="none" stroke="var(--accent)" strokeWidth="1.6" />
    </svg>
  );
}

function OutcomeChips({ o }) {
  const items = [['failure', o?.failure, 'var(--danger)'], ['success', o?.success, 'var(--success)'], ['neutral', o?.neutral, 'var(--text-3)']]
    .filter(([, v]) => v > 0);
  if (!items.length) return null;
  return (
    <span className="row gap3 wrap">
      {items.map(([k, v, c]) => (
        <span key={k} className="status">
          <span className="dot" style={{ background: c }} /> <span className="num">{v}</span> {k}
        </span>
      ))}
    </span>
  );
}

function leaderText(p) {
  if (p.lead === 'sync' || !p.lag_days) return 'Move synchronously (no lead)';
  const leader = p.lead === 'a' ? p.a.label : p.b.label;
  const follower = p.lead === 'a' ? p.b.label : p.a.label;
  return `${leader} leads ${follower} by ~${p.lag_days} day${p.lag_days === 1 ? '' : 's'}`;
}

// ── strength pill (r / overlap / R score) — mono value colored by band + a thin track bar ──
function Strength({ label, value, band, strength, title }) {
  return (
    <span className="row gap2" title={title}>
      <span className="mono faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</span>
      <span className="num" style={{ fontSize: 'var(--t-sm)', fontWeight: 500, color: band }}>{value}</span>
      <span style={{ width: 44, height: 4, borderRadius: 'var(--r-pill)', background: 'var(--fill-2)', overflow: 'hidden', flex: 'none' }}>
        <span style={{ display: 'block', height: '100%', width: `${strength * 100}%`, background: band }} />
      </span>
    </span>
  );
}

// ── one rich-detail section (label + body), for the expanded corr-item body ──
function DetSec({ label, wide = false, children }) {
  return (
    <div className={wide ? 'corr-det__sec--wide' : undefined}>
      <span className="corr-det__k">{label}</span>
      <p className="corr-det__v">{children}</p>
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
    <div className={`corr-item${open ? ' open' : ''}`}>
      <div className="corr-item__head" onClick={onToggle} role="button" aria-expanded={open}>
        <div className="corr-item__l">
          <div className="corr-item__pair">
            <span className="row gap2"><BrandLogo name={p.a.integration} size={18} /> <span className="strong">{p.a.label}</span></span>
            <span className="corr-item__link"><Ic k="link" size={14} /></span>
            <span className="row gap2"><BrandLogo name={p.b.integration} size={18} /> <span className="strong">{p.b.label}</span></span>
          </div>
          <div className="corr-item__meta">{p.summary}</div>
        </div>
        <div className="corr-item__r">
          <Strength
            label={hasR ? 'r' : 'overlap'} value={hasR ? p.r : `${p.coverage_pct}%`}
            band={band} strength={strength}
            title={hasR ? `Pearson r ${p.r}` : `${p.coverage_pct}% overlap`}
          />
          <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{p.lead === 'sync' || !p.lag_days ? 'sync' : `lag ${p.lag_days}d`}</span>
          <span className="chip chip--mono" style={tint(band)}>{BAND_LABEL[p.band]}</span>
          <span className="corr-item__exp"><Icon name="chevDown" size={15} /></span>
        </div>
      </div>

      <div className="corr-item__att">
        {(p.series?.a?.length > 1) && (
          <div className="iv-cor-spark-wrap" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', margin: '4px 0 10px', border: '1px solid var(--hairline)', borderRadius: 'var(--r-sm)', background: 'var(--fill)' }}>
            <Spark a={p.series.a} b={p.series.b} />
            <div className="row gap4 faint" style={{ fontSize: 'var(--t-xs)' }}>
              <span className="status"><span className="dot" style={{ background: 'var(--accent)' }} /> {p.a.label}</span>
              <span className="status"><span className="dot" style={{ background: 'var(--text-3)' }} /> {p.b.label}</span>
            </div>
          </div>
        )}

        <div className="corr-det">
          <DetSec label="How they relate">{p.how_they_relate || ''}</DetSec>
          {p.mechanism ? <DetSec label="Mechanism">{p.mechanism}</DetSec> : null}
          <DetSec label="Signal detail" wide>
            <span className="corr-det__rows">
              <span className="corr-det__row"><Ic k="flow" size={13} /> {leaderText(p)}</span>
              {hasR && <span className="corr-det__row"><Ic k="spark" size={13} /> Pearson r {p.r} over {p.window_days}-day window · {p.points} active points</span>}
              <span className="corr-det__row"><OutcomeChips o={p.a.outcomes} /></span>
              <span className="corr-det__row"><OutcomeChips o={p.b.outcomes} /></span>
            </span>
          </DetSec>
          <DetSec label="Coverage" wide>
            {p.coverage_note}
            {p.shared_entities?.length > 0 && (
              <span className="row gap2 wrap" style={{ marginTop: 7 }}>
                {p.shared_entities.map((e, i) => <span key={i} className="chip chip--accent" title={e.type}>{e.label}</span>)}
              </span>
            )}
          </DetSec>
          <DetSec label="Confounders / caveats" wide>{p.confounders || 'None detected in this window.'}</DetSec>
        </div>

        <div className="corr-item__atth" style={{ borderTop: '1px solid var(--hairline)', marginTop: 4, paddingTop: 11 }}>
          <span className="row gap2 wrap faint" style={{ fontSize: 'var(--t-xs)' }}>
            <span className="mono" style={{ textTransform: 'uppercase', letterSpacing: '.06em' }}>Open source tools</span>
            {[p.a, p.b].map((m, i) => (
              <span key={i} className="row gap2"><BrandLogo name={m.integration} size={15} /> {INT_LABEL(m.integration)}{m.stream ? ` · ${m.stream}` : ''}</span>
            ))}
          </span>
          <span className="row gap2">
            <Button size="sm" variant="ghost" icon="upload" onClick={exportCsv}>CSV</Button>
            <Button size="sm" variant="ghost" icon="upload" onClick={exportJson}>JSON</Button>
          </span>
        </div>

        <div className="corr-det__verdict" style={tint(verdict.color, 40, 10)}>
          <Ic k="check" size={14} /> {verdict.text}
        </div>
      </div>
    </div>
  );
}

// ── signal correlations (chat / meeting signals mapped to the initiative by GLM) — rendered with the SAME
//    corr-item UI as the metric correlations; the strength bar shows the relationship score R (0-10). ────
const scoreBand = (s) => (s >= 8 ? 'high' : s >= 5 ? 'medium' : 'low');
const scoreVerdict = (s) => (s >= 8 ? 'strong' : s >= 5 ? 'moderate' : 'weak');

// TYPE tag — MEETING / TRANSCRIPT / MESSAGE / STATEMENT / FILE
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

  const n = sig.solution_count || sig.dupe_count || 1;    // duped + same-meaning folded into this solution
  const showSolPill = sig.is_solution || n > 1;

  return (
    <div className={`corr-item${open ? ' open' : ''}`}>
      <div className="corr-item__head" onClick={onToggle} role="button" aria-expanded={open}>
        <div className="corr-item__l">
          <div className="corr-item__pair">
            <span className="row gap2">
              <span className="iv-cor-srcglyph" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, fontSize: 13, background: 'var(--fill)', border: '1px solid var(--hairline)', borderRadius: 'var(--r-sm)' }}>{srcIcon}</span>
              <span className="strong">{sig.label}</span>
              <span className="att-row__tag">{SRC_TYPE_TAG[sig.source] || 'STATEMENT'}</span>
            </span>
            <span className="corr-item__link"><Ic k="link" size={14} /></span>
            <span className="strong">{target}</span>
          </div>
          <div className="corr-item__meta" style={{ fontFamily: 'var(--font-sans)', color: open ? 'var(--text)' : 'var(--text-2)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>{sig.why || sig.summary || (pending ? 'Scoring this signal against the initiative…' : 'No correlation detail.')}</span>
            {uncorrelated && !pending && (sig.marked
              ? <Button size="sm" variant="ghost" icon="check" disabled={marking} title="Click to remove from evidence"
                  onClick={(e) => { e.stopPropagation(); onMark(false); }}>{marking ? 'Removing…' : 'Evidence'}</Button>
              : <Button size="sm" variant="accent" icon="check" disabled={marking}
                  onClick={(e) => { e.stopPropagation(); onMark(true); }}>{marking ? 'Marking…' : 'Mark as evidence'}</Button>)}
          </div>
        </div>
        <div className="corr-item__r">
          {byWhen && <span className="faint" style={{ fontSize: 'var(--t-xs)', whiteSpace: 'nowrap' }}>{byWhen}</span>}
          {showSolPill && (
            <span className={sig.is_solution ? 'chip chip--mono' : 'chip chip--mono'} style={sig.is_solution ? tint('var(--success)', 45, 12) : undefined}
              title={sig.is_solution
                ? `Solution cluster — ${n} signal${n === 1 ? '' : 's'} folded in (duplicates + same-meaning)`
                : `${n} duplicate signals folded into this one`}>
              {sig.is_solution ? 'solution ' : ''}×{n}
            </span>
          )}
          {pending ? (
            <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>scoring…</span>
          ) : uncorrelated ? (
            <span className="chip chip--mono" title="Judged off-topic for this initiative. The relationship score (R) only applies to signals related to the initiative.">off-topic</span>
          ) : (
            <Strength label="R" value={score} band={band} strength={strength} title={`Relationship score ${score}/10`} />
          )}
          <span className="chip chip--mono" style={{ textTransform: 'lowercase' }}>{srcLabel.toLowerCase()}</span>
          {!pending && !uncorrelated && <span className="chip chip--mono" style={tint(band)}>{BAND_LABEL[scoreBand(score)]}</span>}
          <span className="corr-item__exp"><Icon name="chevDown" size={15} /></span>
        </div>
      </div>

      <div className="corr-item__att">
        <div className="corr-det">
          <DetSec label={uncorrelated ? 'Why it does not correlate' : 'How they relate'} wide>{sig.why || sig.summary || 'No detail available.'}</DetSec>
          {sig.hypothesis_impact ? <DetSec label="Mechanism">{impactText(sig.hypothesis_impact, sig.target_label)}</DetSec> : null}
          <DetSec label="Signal detail" wide={!sig.hypothesis_impact}>
            <span className="corr-det__rows">
              <span className="corr-det__row"><Ic k="dot" size={13} fill /> {sig.source === 'page' ? 'Tagged page' : sig.source === 'file' ? 'Uploaded file' : sig.source === 'transcript' ? 'Meeting transcript' : 'Live-chat message'}{sig.by?.name ? ` · ${sig.by.name}` : ''}</span>
              {sig.time && <span className="corr-det__row"><Ic k="spark" size={13} /> Captured {relTimeShort(sig.time)}</span>}
              {sig.marked && <span className="corr-det__row"><Ic k="check" size={13} /> Marked as evidence by the PM</span>}
            </span>
          </DetSec>
          <DetSec label="Coverage" wide>{uncorrelated
            ? 'Off-topic for this initiative — the relationship score (R) applies only to related signals, so none is shown here.'
            : score != null
              ? `GLM relationship score ${score}/10 — grounded in the signal text vs the initiative’s problem and hypotheses.`
              : 'Scoring in progress — refreshes automatically.'}</DetSec>
          <DetSec label="Confounders / caveats" wide>{uncorrelated
            ? 'GLM judged this signal off-topic for the initiative. You can still mark it as evidence to fold it into the hypotheses.'
            : 'None — grounded directly in the signal text.'}</DetSec>
        </div>

        <div className="corr-item__atth" style={{ borderTop: '1px solid var(--hairline)', marginTop: 4, paddingTop: 11 }}>
          <span className="row gap2 faint" style={{ fontSize: 'var(--t-xs)' }}>
            <span className="mono" style={{ textTransform: 'uppercase', letterSpacing: '.06em' }}>Source</span>
            <span className="row gap2">
              <span aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 18, fontSize: 12, background: 'var(--fill)', border: '1px solid var(--hairline)', borderRadius: 'var(--r-sm)' }}>{srcIcon}</span>
              {sig.source === 'page' ? 'Tagged page' : sig.source === 'file' ? 'File upload' : sig.source === 'transcript' ? 'Meeting' : 'Live chat'}
            </span>
          </span>
          <span className="row gap2">
            {sig.marked
              ? <Button size="sm" variant="ghost" icon="check" disabled={marking} title="Click to remove from evidence" onClick={() => onMark(false)}>{marking ? 'Removing…' : 'Evidence'}</Button>
              : (uncorrelated && <Button size="sm" variant="accent" icon="check" disabled={marking} onClick={() => onMark(true)}>{marking ? 'Marking…' : 'Mark as evidence'}</Button>)}
          </span>
        </div>

        {!pending && (
          <div className="corr-det__verdict" style={tint(verdict.color, 40, 10)}>
            <Ic k="check" size={14} /> {verdict.text}
          </div>
        )}
      </div>
    </div>
  );
}

function SignalSection({ title, sub, cluster, open, onToggle, onMark, marking, uncorrelated }) {
  const sigs = (cluster && (cluster.signals || cluster.sample)) || [];
  if (sigs.length === 0) return null;
  const total = (cluster && cluster.count != null) ? cluster.count : sigs.length;
  const capped = cluster && cluster.ids_capped;
  return (
    <section className="block block--box" role="region" aria-label={title}>
      <div className="block__head">
        <span className="status" style={{ gap: 8, fontSize: 'var(--t-sm)' }}>
          <span className="dot" style={{ width: 8, height: 8, background: uncorrelated ? 'var(--text-3)' : 'var(--success)' }} />
          <span className="strong">{title}</span>
        </span>
        <span className="grow" />
        <span className="chip chip--mono">
          {capped ? `showing ${sigs.length} of ${total}` : `${total} LINKED`}
          {!uncorrelated && cluster.avg_score != null ? ` · avg R ${cluster.avg_score}/10` : ''}
        </span>
      </div>
      {sub && <p className="faint" style={{ fontSize: 'var(--t-xs)', margin: '0 0 12px', lineHeight: 1.5 }}>{sub}</p>}
      <div className="col gap2">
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
  const [proceedBusy, setProceedBusy] = useState(false);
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

  if (ev === null) {
    return (
      <div className="atmos-ui iv-cor">
        <Skeleton height={46} style={{ borderRadius: 'var(--r)', marginBottom: 16 }} />
        {[...Array(3)].map((_, i) => <Skeleton key={i} height={72} style={{ borderRadius: 'var(--r)', marginBottom: 10 }} />)}
      </div>
    );
  }

  const evi = ev.intro || {};
  const cor = ev.correlated;
  const un = ev.uncorrelated;
  const corSigs = (cor && (cor.signals || cor.sample)) || [];
  const unSigs = (un && (un.signals || un.sample)) || [];
  const proceedInfo = ev.proceed || {};   // { can_proceed, confidence, threshold, solution_count }

  return (
    <div className="atmos-ui iv-cor">
      <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6, margin: '0 0 18px' }}>
        The <b className="strong">solution clusters</b> from this initiative’s <b className="strong">live-chat tags</b> &amp; <b className="strong">meeting transcripts</b> — each a
        proposed solution scored against the problem &amp; hypotheses (<b className="strong">R</b> 0-10), with a count of the duplicate &amp;
        same-meaning signals folded in. <b className="strong">Click a row to see how it relates.</b>
        {evi.pending > 0 && <span className="mono" style={{ marginLeft: 4 }}> · scoring {evi.pending} new signal{evi.pending !== 1 ? 's' : ''}…</span>}
      </p>

      {/* PROCEED TO DECIDE banner — appears when solution clusters are ready to carry */}
      {proceedInfo.can_proceed && (
        <div className="row gap4 wrap" style={{
          justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, padding: '13px 16px',
          border: '1px solid', borderLeftWidth: 3, borderRadius: 'var(--r-sm)',
          borderColor: proceedInfo.done ? 'color-mix(in oklab, var(--success) 35%, transparent)' : 'var(--accent-line)',
          borderLeftColor: proceedInfo.done ? 'var(--success)' : 'var(--accent)',
          background: proceedInfo.done ? 'var(--success-weak)' : 'var(--accent-weak)',
        }}>
          <div className="col gap1" style={{ minWidth: 0 }}>
            <div className="row gap2 strong" style={{ color: proceedInfo.done ? 'var(--success)' : 'var(--text-strong)' }}>
              <Ic k="spark" size={15} /> {proceedInfo.done ? 'Solutions carried to Decide' : 'Proceed to Decide'}
            </div>
            <div className="muted" style={{ fontSize: 'var(--t-xs)', lineHeight: 1.5 }}>
              {proceedInfo.done
                ? `${proceedInfo.solution_count || 0} solution${(proceedInfo.solution_count || 0) !== 1 ? 's' : ''} now in Decide. Pick one as current to start Act.`
                : `${proceedInfo.solution_count || 0} solution${(proceedInfo.solution_count || 0) !== 1 ? 's' : ''} ready to carry. Confidence: ${proceedInfo.confidence || 0} (threshold ${proceedInfo.threshold || 0}).`}
            </div>
          </div>
          {!proceedInfo.done && (
            <Button variant="accent" pill onClick={handleProceed} disabled={proceedBusy}>
              {proceedBusy ? 'Proceeding…' : 'Proceed to Decide'}
            </Button>
          )}
        </div>
      )}

      {(corSigs.length === 0 && unSigs.length === 0) ? (
        <EmptyState icon="link" title="No solution signals yet">
          When a live-chat tag or meeting transcript proposes a <b className="strong">solution</b>, it’s clustered here — correlated solutions carry into Decide, and you can mark an off-topic one as evidence.
        </EmptyState>
      ) : (
        <div className="col gap4">
          <SignalSection title="Correlated solutions" cluster={cor}
            sub="Proposed solutions tied to this initiative — each scored R/10, with the count of duplicate & same-meaning signals folded in. These carry into Decide."
            open={openSig} onToggle={setOpenSig} onMark={mark} marking={marking} uncorrelated={false} />

          <SignalSection title="No-correlation solutions" cluster={un}
            sub="Proposed solutions judged off-topic — with why they don’t fit. Mark one as evidence to carry it into Decide."
            open={openSig} onToggle={setOpenSig} onMark={mark} marking={marking} uncorrelated={true} />
        </div>
      )}
    </div>
  );
}
