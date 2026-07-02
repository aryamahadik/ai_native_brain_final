'use client';


import { useState, useEffect, useCallback, useRef } from 'react';
import { getEvidence, markEvidence, proceedDecide } from '@/lib/initiativesApi';
import { toast, confirmDialog } from '@/lib/notify';
import { Button, BrandLogo, Chip, Icon, EmptyState, Spinner, Skeleton } from '@/components/atmos-ui';

const INT_LABEL = (s) => (s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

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
    <></>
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
    <></>
  );
}

function OutcomeChips({ o }) {
  const items = [['failure', o?.failure, 'var(--danger)'], ['success', o?.success, 'var(--success)'], ['neutral', o?.neutral, 'var(--text-3)']]
    .filter(([, v]) => v > 0);
  if (!items.length) return null;
  return (
    <span >
      {items.map(([k, v, c]) => (
        <span key={k} >
          <span   /> <span >{v}</span> {k}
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
    <span  title={title}>
      <span  >{label}</span>
      <span  >{value}</span>
      <span >
        <span  />
      </span>
    </span>
  );
}

// ── one rich-detail section (label + body), for the expanded corr-item body ──
function DetSec({ label, wide = false, children }) {
  return (
    <div >
      <span >{label}</span>
      <p >{children}</p>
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
    <div >
      <div  onClick={onToggle} role="button" aria-expanded={open}>
        <div >
          <div >
            <span ><BrandLogo name={p.a.integration} size={18} /> <span >{p.a.label}</span></span>
            <span ><Ic k="link" size={14} /></span>
            <span ><BrandLogo name={p.b.integration} size={18} /> <span >{p.b.label}</span></span>
          </div>
          <div >{p.summary}</div>
        </div>
        <div >
          <Strength
            label={hasR ? 'r' : 'overlap'} value={hasR ? p.r : `${p.coverage_pct}%`}
            band={band} strength={strength}
            title={hasR ? `Pearson r ${p.r}` : `${p.coverage_pct}% overlap`}
          />
          <span  >{p.lead === 'sync' || !p.lag_days ? 'sync' : `lag ${p.lag_days}d`}</span>
          <span  >{BAND_LABEL[p.band]}</span>
          <span ><Icon name="chevDown" size={15} /></span>
        </div>
      </div>

      <div >
        {(p.series?.a?.length > 1) && (
          <div  >
            <Spark a={p.series.a} b={p.series.b} />
            <div  >
              <span ><span   /> {p.a.label}</span>
              <span ><span   /> {p.b.label}</span>
            </div>
          </div>
        )}

        <div >
          <DetSec label="How they relate">{p.how_they_relate || ''}</DetSec>
          {p.mechanism ? <DetSec label="Mechanism">{p.mechanism}</DetSec> : null}
          <DetSec label="Signal detail" wide>
            <span >
              <span ><Ic k="flow" size={13} /> {leaderText(p)}</span>
              {hasR && <span ><Ic k="spark" size={13} /> Pearson r {p.r} over {p.window_days}-day window · {p.points} active points</span>}
              <span ><OutcomeChips o={p.a.outcomes} /></span>
              <span ><OutcomeChips o={p.b.outcomes} /></span>
            </span>
          </DetSec>
          <DetSec label="Coverage" wide>
            {p.coverage_note}
            {p.shared_entities?.length > 0 && (
              <span  >
                {p.shared_entities.map((e, i) => <span key={i}  title={e.type}>{e.label}</span>)}
              </span>
            )}
          </DetSec>
          <DetSec label="Confounders / caveats" wide>{p.confounders || 'None detected in this window.'}</DetSec>
        </div>

        <div  >
          <span  >
            <span  >Open source tools</span>
            {[p.a, p.b].map((m, i) => (
              <span key={i} ><BrandLogo name={m.integration} size={15} /> {INT_LABEL(m.integration)}{m.stream ? ` · ${m.stream}` : ''}</span>
            ))}
          </span>
          <span >
            <Button size="sm" variant="ghost" icon="upload" onClick={exportCsv}>CSV</Button>
            <Button size="sm" variant="ghost" icon="upload" onClick={exportJson}>JSON</Button>
          </span>
        </div>

        <div  >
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
    <div >
      <div  onClick={onToggle} role="button" aria-expanded={open}>
        <div >
          <div >
            <span >
              <span  aria-hidden="true" >{srcIcon}</span>
              <span >{sig.label}</span>
              <span >{SRC_TYPE_TAG[sig.source] || 'STATEMENT'}</span>
            </span>
            <span ><Ic k="link" size={14} /></span>
            <span >{target}</span>
          </div>
          <div  >
            <span>{sig.why || sig.summary || (pending ? 'Scoring this signal against the initiative…' : 'No correlation detail.')}</span>
            {uncorrelated && !pending && (sig.marked
              ? <Button size="sm" variant="ghost" icon="check" disabled={marking} title="Click to remove from evidence"
                  onClick={(e) => { e.stopPropagation(); onMark(false); }}>{marking ? 'Removing…' : 'Evidence'}</Button>
              : <Button size="sm" variant="accent" icon="check" disabled={marking}
                  onClick={(e) => { e.stopPropagation(); onMark(true); }}>{marking ? 'Marking…' : 'Mark as evidence'}</Button>)}
          </div>
        </div>
        <div >
          {byWhen && <span  >{byWhen}</span>}
          {showSolPill && (
            <span  
              title={sig.is_solution
                ? `Solution cluster — ${n} signal${n === 1 ? '' : 's'} folded in (duplicates + same-meaning)`
                : `${n} duplicate signals folded into this one`}>
              {sig.is_solution ? 'solution ' : ''}×{n}
            </span>
          )}
          {pending ? (
            <span  >scoring…</span>
          ) : uncorrelated ? (
            <span  title="Judged off-topic for this initiative. The relationship score (R) only applies to signals related to the initiative.">off-topic</span>
          ) : (
            <Strength label="R" value={score} band={band} strength={strength} title={`Relationship score ${score}/10`} />
          )}
          <span  >{srcLabel.toLowerCase()}</span>
          {!pending && !uncorrelated && <span  >{BAND_LABEL[scoreBand(score)]}</span>}
          <span ><Icon name="chevDown" size={15} /></span>
        </div>
      </div>

      <div >
        <div >
          <DetSec label={uncorrelated ? 'Why it does not correlate' : 'How they relate'} wide>{sig.why || sig.summary || 'No detail available.'}</DetSec>
          {sig.hypothesis_impact ? <DetSec label="Mechanism">{impactText(sig.hypothesis_impact, sig.target_label)}</DetSec> : null}
          <DetSec label="Signal detail" wide={!sig.hypothesis_impact}>
            <span >
              <span ><Ic k="dot" size={13} fill /> {sig.source === 'page' ? 'Tagged page' : sig.source === 'file' ? 'Uploaded file' : sig.source === 'transcript' ? 'Meeting transcript' : 'Live-chat message'}{sig.by?.name ? ` · ${sig.by.name}` : ''}</span>
              {sig.time && <span ><Ic k="spark" size={13} /> Captured {relTimeShort(sig.time)}</span>}
              {sig.marked && <span ><Ic k="check" size={13} /> Marked as evidence by the PM</span>}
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

        <div  >
          <span  >
            <span  >Source</span>
            <span >
              <span aria-hidden="true" >{srcIcon}</span>
              {sig.source === 'page' ? 'Tagged page' : sig.source === 'file' ? 'File upload' : sig.source === 'transcript' ? 'Meeting' : 'Live chat'}
            </span>
          </span>
          <span >
            {sig.marked
              ? <Button size="sm" variant="ghost" icon="check" disabled={marking} title="Click to remove from evidence" onClick={() => onMark(false)}>{marking ? 'Removing…' : 'Evidence'}</Button>
              : (uncorrelated && <Button size="sm" variant="accent" icon="check" disabled={marking} onClick={() => onMark(true)}>{marking ? 'Marking…' : 'Mark as evidence'}</Button>)}
          </span>
        </div>

        {!pending && (
          <div  >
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
    <section  role="region" aria-label={title}>
      <div >
        <span  >
          <span   />
          <span >{title}</span>
        </span>
        <span  />
        <span >
          {capped ? `showing ${sigs.length} of ${total}` : `${total} LINKED`}
          {!uncorrelated && cluster.avg_score != null ? ` · avg R ${cluster.avg_score}/10` : ''}
        </span>
      </div>
      {sub && <p  >{sub}</p>}
      <div >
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
      <div >
        <Skeleton height={46}  />
        {[...Array(3)].map((_, i) => <Skeleton key={i} height={72}  />)}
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
    <div >
      <p  >
        The <b >solution clusters</b> from this initiative’s <b >live-chat tags</b> &amp; <b >meeting transcripts</b> — each a
        proposed solution scored against the problem &amp; hypotheses (<b >R</b> 0-10), with a count of the duplicate &amp;
        same-meaning signals folded in. <b >Click a row to see how it relates.</b>
        {evi.pending > 0 && <span  > · scoring {evi.pending} new signal{evi.pending !== 1 ? 's' : ''}…</span>}
      </p>

      {/* PROCEED TO DECIDE banner — appears when solution clusters are ready to carry */}
      {proceedInfo.can_proceed && (
        <div  >
          <div  >
            <div  >
              <Ic k="spark" size={15} /> {proceedInfo.done ? 'Solutions carried to Decide' : 'Proceed to Decide'}
            </div>
            <div  >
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
          When a live-chat tag or meeting transcript proposes a <b >solution</b>, it’s clustered here — correlated solutions carry into Decide, and you can mark an off-topic one as evidence.
        </EmptyState>
      ) : (
        <div >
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
