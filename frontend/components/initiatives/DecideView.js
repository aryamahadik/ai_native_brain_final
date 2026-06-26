'use client';

/*
  Decide → Solutions tab. Shows the initiative's SOLUTIONS: the DEFAULT set generated from the investigation
  at create (the PM picks the starting / current one), plus solutions that new signals attached to, branched
  to, or seeded. Each attached signal carries a 4-level WORTH verdict (green/yellow/grey/red) + a grounded
  "how it helps" note. Built + cached server-side (no LLM re-run on view) — this is a pure read + a select.

  Self-contained like HypothesesView/CorrelationsView, OUR theme (design-system tokens, iv-dec-*).
*/

import { useState, useEffect, useCallback, useRef } from 'react';
import { getSolutions, selectSolution, removeSolution, removeSolutionSignal, moveSolutionSignal } from '@/lib/initiativesApi';
import { addSolutionTask, moveToAct, listTasks } from '@/lib/actApi';
import { toast, confirmDialog } from '@/lib/notify';

// ── data colours (kept hardcoded per the theme rule — the worth scale + relation) ──
const WORTH = {
  green:  { color: '#2f9e6b', label: 'worth it' },
  yellow: { color: '#b8862f', label: 'a little worth it' },
  grey:   { color: '#8a8478', label: 'neutral' },
  red:    { color: '#c0492b', label: 'not worth it' },
};
const RELATION = {
  aligns:      { label: 'aligns',      color: '#2f9e6b' },
  contradicts: { label: 'contradicts', color: '#c0492b' },
  neither:     { label: 'related',     color: '#8a8478' },
};
const SRC = {
  chat:       { icon: '💬', label: 'Live chat' },
  transcript: { icon: '🎙️', label: 'Meeting' },
  meeting:    { icon: '🎙️', label: 'Meeting' },
  file:       { icon: '📄', label: 'File' },
  page:       { icon: '📃', label: 'Page' },
};

// ── inline icons (stroke, currentColor) ──
const G = {
  chev: <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  pin: <g><circle cx="12" cy="5" r="2.3" /><path d="M12 7.3V21M5.5 12.5a6.5 6.5 0 0013 0M5.5 12.5H3M18.5 12.5H21" strokeLinecap="round" strokeLinejoin="round" /></g>,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  spark: <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z" strokeLinejoin="round" />,
  bulb: <g><path d="M9 18h6M10 21h4" strokeLinecap="round" /><path d="M12 3a6 6 0 00-4 10.5c.8.8 1.3 1.5 1.5 2.5h5c.2-1 .7-1.7 1.5-2.5A6 6 0 0012 3z" strokeLinejoin="round" /></g>,
  link: <path d="M9 15l6-6M10.5 7l1.2-1.2a3.5 3.5 0 015 5L16.5 12M13.5 17l-1.2 1.2a3.5 3.5 0 01-5-5L8.5 12" strokeLinecap="round" strokeLinejoin="round" />,
  trash: <path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-9 0l1 13a1 1 0 001 1h6a1 1 0 001-1l1-13" strokeLinecap="round" strokeLinejoin="round" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  dot: <circle cx="12" cy="12" r="3.2" />,
};
function Ic({ k, size = 14, fill = false }) {
  return (
    <svg className="iv-dec-ic" viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" aria-hidden="true">{G[k] || G.dot}</svg>
  );
}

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

function Attachment({ a, onDelete, busy, onAddToAct, addBusy, canAdd, onDragStartSig, onDragEndSig }) {
  const w = WORTH[a.worth] || WORTH.grey;
  const rel = RELATION[a.relation] || RELATION.neither;
  const src = SRC[a.source] || SRC.chat;
  const members = a.members || [];
  const [open, setOpen] = useState(false);
  const canExpand = members.length > 1;   // a cluster of several distinct signals → expand to see them
  return (
    <div className="iv-dec-att" draggable
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', a.signal_id || ''); e.dataTransfer.effectAllowed = 'move'; onDragStartSig && onDragStartSig(a.signal_id); }}
      onDragEnd={() => onDragEndSig && onDragEndSig()}
      title="Drag onto another solution card to move this signal there"
      style={{ borderLeftColor: w.color, cursor: 'grab' }}>
      <span className="iv-dec-att-dot" title={w.label} style={{ background: w.color }} aria-hidden="true" />
      <span className="iv-dec-att-src" aria-hidden="true">{src.icon}</span>
      <div className="iv-dec-att-main">
        <div className="iv-dec-att-top">
          <span className="iv-dec-att-label">{a.label || 'Signal'}</span>
          {a.count > 1 && <span className="iv-dec-att-count" title={`${a.count} signals folded into this solution cluster`}>×{a.count}</span>}
          <span className="iv-dec-att-rel" style={{ color: rel.color, borderColor: `${rel.color}55` }}>{rel.label}</span>
          <span className="iv-dec-worth" title={w.label} style={{ color: w.color }}>{w.label}</span>
          {onAddToAct && (
            <button type="button" className="iv-dec-att-toact" onClick={canAdd ? onAddToAct : undefined} disabled={addBusy || !canAdd}
              title={canAdd ? 'Add this signal as a task in the Act phase' : 'Make this solution current first to add its signals to Act'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 'auto',
                background: canAdd ? 'var(--accent)' : 'var(--sunken)', color: canAdd ? '#fff' : 'var(--ink-4)',
                border: 0, borderRadius: 6, padding: '3px 9px', fontSize: 11.5, fontWeight: 600,
                cursor: canAdd ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap', opacity: canAdd ? 1 : 0.7 }}>
              <Ic k="arrow" size={12} /> {addBusy ? 'Adding…' : 'Add to Act'}
            </button>
          )}
        </div>
        {a.how && <div className="iv-dec-att-how">{a.how}</div>}
        {canExpand && (
          <button type="button" className="iv-dec-att-expand" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide signals' : `${members.length} signals in this cluster`} <Ic k="chev" size={12} />
          </button>
        )}
        {open && canExpand && (
          <div className="iv-dec-att-members">
            {members.map((m, i) => (
              <div key={m.signal_id || i} className="iv-dec-att-member">
                <span className="iv-dec-att-member-ic" aria-hidden="true">💬</span>
                <span className="iv-dec-att-member-label">{m.label || 'Signal'}</span>
                {m.count > 1 && <span className="iv-dec-att-count">×{m.count}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      {onDelete && (
        <button type="button" className="iv-dec-att-del" onClick={onDelete} disabled={busy}
          title="Remove this solution cluster from the solution (won't be re-added)" aria-label="Remove attached cluster">
          <Ic k="trash" size={13} />
        </button>
      )}
    </div>
  );
}

function SolutionCard({ sol, open, onToggle, onSelect, onRemove, onDeleteAtt, onAddSignal, addBusySig, attBusy, busy,
  onMoveSignal, dragActive, onDragStartSig, onDragEndSig, onMoveToAct, moveBusy }) {
  const atts = sol.attachments || [];
  // signal-born solutions stay EXPANDABLE even when empty (after their cluster is dragged away) so you can see
  // the drop-zone and DRAG THE CLUSTER BACK — the source solution is kept, never deleted.
  const hasDetail = !!(sol.detail || atts.length || sol.origin === 'signal');
  const removable = sol.origin === 'signal';   // carried signal-clusters can be dismissed; defaults can't
  const [over, setOver] = useState(false);
  const dropHandlers = onMoveSignal ? {
    onDragOver: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (!over) setOver(true); },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => {
      e.preventDefault(); setOver(false);
      const sig = e.dataTransfer.getData('text/plain');
      if (sig && !atts.some((a) => a.signal_id === sig)) onMoveSignal(sol.id, sig);   // ignore self-drop
    },
  } : {};
  return (
    <section className={`iv-dec-card${open ? ' open' : ''}${sol.is_current ? ' current' : ''}`} {...dropHandlers}
      style={over ? { outline: '2px dashed var(--accent)', outlineOffset: 2, background: 'color-mix(in oklab, var(--accent), transparent 92%)' }
        : (dragActive ? { outline: '1px dashed var(--ink-4)', outlineOffset: 2 } : undefined)}>
      <div className="iv-dec-main">
        <div className="iv-dec-l">
          <div className="iv-dec-badges">
            {sol.is_current && <span className="iv-dec-badge iv-dec-badge--cur"><Ic k="pin" size={11} /> CURRENT</span>}
            {sol.origin === 'signal' && <span className="iv-dec-badge iv-dec-badge--sig"><Ic k="spark" size={11} /> FROM SIGNAL</span>}
          </div>
          <div className="iv-dec-headline">
            <span className="iv-dec-id" title="Solution ID">{sol.human_id || sol.id}</span>
            <p className="iv-dec-stmt">{sol.statement}</p>
          </div>
          <div className="iv-dec-meta">
            <span className="iv-dec-mi"><Ic k="link" size={12} /> {atts.length} signal{atts.length !== 1 ? 's' : ''}</span>
            {sol.support > 0 && <span className="iv-dec-mi iv-dec-mi--sup">{sol.support} support</span>}
            <span className="iv-dec-mi iv-dec-mi--origin">{sol.origin === 'signal' ? 'signal-born' : 'default'}</span>
          </div>
          {hasDetail && (
            <button type="button" className="iv-dec-expand" onClick={onToggle} aria-expanded={open}>
              {open ? 'Hide detail' : 'Detail & attached signals'} <Ic k="chev" size={13} />
            </button>
          )}
        </div>
        <div className="iv-dec-r">
          {sol.is_current
            ? <>
                <span className="iv-dec-cur-pill"><Ic k="check" size={13} /> Current</span>
                {onMoveToAct && (
                  <button type="button" className="iv-dec-select" onClick={() => onMoveToAct(sol)} disabled={moveBusy}
                    title="Turn this solution into a task in the Act phase (technical → analyzes the codebase first)"
                    style={{ background: 'var(--accent)', color: '#fff', border: 0 }}>
                    <Ic k="arrow" size={13} /> {moveBusy ? 'Working…' : 'Move to Act'}
                  </button>
                )}
              </>
            : <button type="button" className="iv-dec-select" onClick={onSelect} disabled={busy}>
                <Ic k="pin" size={13} /> {busy ? '…' : 'Make current'}
              </button>}
          {removable && (
            <button type="button" className="iv-dec-remove" onClick={onRemove} disabled={busy}
              title="Remove this carried solution from Decide (it won't be re-added)" aria-label="Remove solution">
              <Ic k="trash" size={13} />
            </button>
          )}
        </div>
      </div>

      {open && hasDetail && (
        <div className="iv-dec-body">
          {sol.detail && (
            <div className="iv-dec-sec">
              <div className="iv-dec-sec-lbl">The solution</div>
              <div className="iv-dec-sec-body">{sol.detail}</div>
            </div>
          )}
          <div className="iv-dec-sec">
            <div className="iv-dec-sec-lbl">Attached signals · {atts.length}</div>
            {atts.length > 0 ? (
              <div className="iv-dec-atts">
                {atts.map((a, i) => (
                  <Attachment key={a.signal_id || i} a={a}
                    onDelete={onDeleteAtt ? () => onDeleteAtt(a) : null} busy={attBusy === a.signal_id}
                    onAddToAct={onAddSignal ? () => onAddSignal(a) : null} addBusy={addBusySig === a.signal_id}
                    canAdd={!!sol.is_current} onDragStartSig={onDragStartSig} onDragEndSig={onDragEndSig} />
                ))}
              </div>
            ) : (
              <div className="iv-dec-dropzone" style={{
                border: `1.5px dashed ${over ? 'var(--accent)' : 'var(--hairline)'}`, borderRadius: 9,
                padding: '14px 16px', textAlign: 'center', fontSize: 12.5, color: 'var(--ink-3)',
                background: over ? 'color-mix(in oklab, var(--accent), transparent 92%)' : 'transparent' }}>
                No signals here — <b>drag a signal cluster onto this card</b> to add one. Nothing was lost; the
                cluster you moved can be dragged right back.
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default function DecideView({ iid, onGoToAct }) {
  const [data, setData] = useState(null);   // null = loading
  const [err, setErr] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [addBusyId, setAddBusyId] = useState(null);
  const [moveBusyId, setMoveBusyId] = useState(null);   // the current solution being moved to Act
  const [dragSig, setDragSig] = useState(null);   // the attached signal being dragged (drop-to-another-solution)
  const mounted = useRef(true);
  // set true in the effect SETUP (React Strict Mode mounts→unmounts→remounts; the first cleanup sets false,
  // which would otherwise drop the select's setData on the re-mount).
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const load = useCallback(() => {
    let live = true;
    setData(null); setErr(null);
    getSolutions(iid)
      .then((d) => { if (live && mounted.current) setData(d || {}); })
      .catch((e) => { if (live && mounted.current) setErr(e.message || 'Could not load the solutions'); });
    return () => { live = false; };
  }, [iid]);

  useEffect(() => load(), [load]);

  // push ONE attached signal/cluster into the Act phase as its own task (the per-attachment "Add to Act" button)
  const addSignalToAct = async (sol, a) => {
    if (addBusyId) return;
    setAddBusyId(a.signal_id);
    try {
      const res = await addSolutionTask(iid, { solution_id: sol.id, signal_id: a.signal_id, statement: a.label, detail: a.how });
      if (!mounted.current) return;
      if (res && res.ok) toast(res.already ? `Already in Act as ${res.task?.task_ref || 'a task'}.`
        : res.analyzing ? `Technical task — analyzing the codebase. It'll appear in Act when ready.`
        : `Added to Act as ${res.task?.task_ref || 'a new task'}.`);
      else toast(res?.error === 'not_found' ? 'Open the Act tab once to start it, then try again.' : 'Could not add to Act.');
    } catch (e) {
      if (mounted.current) toast(e.message || 'Could not add to Act.');
    } finally {
      if (mounted.current) setAddBusyId(null);
    }
  };

  // "Move to Act": turn the CURRENT/selected solution into ONE Act task (technical → code analysis runs first).
  const handleMoveToAct = async (sol) => {
    if (moveBusyId) return;
    setMoveBusyId(sol.id);
    try {
      const res = await moveToAct(iid, { solution_id: sol.id, statement: sol.statement, detail: sol.detail });
      if (!mounted.current) return;
      if (res && res.ok) {
        toast('Moved to Act — the AI is planning the tasks for your solution.');
        onGoToAct && onGoToAct();   // jump to the Act tab where the task-plan review appears
      } else toast(res?.error === 'not_found' ? 'Could not load this initiative.' : 'Could not move to Act.');
    } catch (e) {
      if (mounted.current) toast(e.message || 'Could not move to Act.');
    } finally {
      if (mounted.current) setMoveBusyId(null);
    }
  };

  // drag-and-drop: move an attached signal/cluster onto another solution card (forcefully reassign it)
  const moveSignal = async (targetSid, signalId) => {
    setDragSig(null);
    try {
      const res = await moveSolutionSignal(iid, targetSid, signalId);
      if (!mounted.current) return;
      if (res && res.ok) { setData(res); toast('Signal moved to the solution.'); }
      else toast('Could not move the signal.');
    } catch (e) {
      if (mounted.current) toast(e.message || 'Could not move the signal.');
    }
  };

  const makeCurrent = async (sol) => {
    if (busyId || sol.is_current) return;
    // CHANGING an existing current solution wipes the Act work built from the previous one — confirm first,
    // but only when there's actually Act work to lose (don't nag on the first pick or when Act is empty).
    if (data?.intro?.has_current) {
      let actN = 0;
      try { const r = await listTasks(iid); actN = (r?.tasks || []).length; } catch { /* best-effort */ }
      if (actN > 0) {
        const ok = await confirmDialog(
          `Switching to a different solution will delete the ${actN} Act task${actN === 1 ? '' : 's'} built from the current solution. The Act board starts fresh for the new solution — this can't be undone.`,
          { title: 'Change the main solution?', confirmLabel: 'Change & clear Act', cancelLabel: 'Keep current' });
        if (!ok) return;
      }
    }
    setBusyId(sol.id);
    // optimistic — flip is_current on the picked one, clear it on the rest
    setData((d) => ({ ...d, solutions: (d.solutions || []).map((x) => ({ ...x, is_current: x.id === sol.id })),
      intro: { ...(d.intro || {}), current_id: sol.id, has_current: true } }));
    try {
      const res = await selectSolution(iid, sol.id, true);
      if (mounted.current && res && res.ok) {
        setData(res);
        if (res.wiped_act) toast(`Cleared ${res.wiped_act} Act task${res.wiped_act === 1 ? '' : 's'} from the previous solution.`);
      }
    } catch {
      if (mounted.current) load();   // revert by reloading the truth
    } finally {
      if (mounted.current) setBusyId(null);
    }
  };

  const [attBusy, setAttBusy] = useState(null);
  const deleteAtt = async (sol, a) => {
    if (attBusy) return;
    const ok = await confirmDialog(
      `Remove “${(a.label || 'this signal').slice(0, 90)}” from this solution? It won't be re-attached.`,
      { title: 'Remove attached signal?', confirmLabel: 'Remove', cancelLabel: 'Keep' });
    if (!ok) return;
    setAttBusy(a.signal_id);
    try {
      const res = await removeSolutionSignal(iid, sol.id, a.signal_id);
      if (mounted.current && res && res.ok) { setData(res); toast('Signal removed from the solution.'); }
    } catch (e) { if (mounted.current) toast(e.message || 'Could not remove the signal.'); }
    finally { if (mounted.current) setAttBusy(null); }
  };

  const remove = async (sol) => {
    if (busyId) return;
    const ok = await confirmDialog(
      `“${(sol.statement || '').slice(0, 120)}” will be removed from Decide and won't be carried back in.`,
      { title: 'Remove this solution?', confirmLabel: 'Remove', cancelLabel: 'Keep' });
    if (!ok) return;
    setBusyId(sol.id);
    try {
      const res = await removeSolution(iid, sol.id);
      if (mounted.current && res && res.ok) { setData(res); toast('Solution removed from Decide.'); }
    } catch (e) { if (mounted.current) toast(e.message || 'Could not remove the solution.'); }
    finally { if (mounted.current) setBusyId(null); }
  };

  if (err) return <div className="iv-dec"><div className="iv-dec-error" role="alert">{err}</div></div>;
  if (!data) {
    return (
      <div className="iv-dec">
        <div className="iv-dec-intro iv-dec-intro--skel" />
        {[...Array(3)].map((_, i) => <div key={i} className="iv-dec-skel" />)}
      </div>
    );
  }

  const sols = data.solutions || [];
  const intro = data.intro || {};

  return (
    <div className="iv-dec">
      <p className="iv-dec-intro">
        The strongest <b>solutions</b> for this initiative — the default set generated from the investigation at
        create, plus the validated solution clusters that <b>auto-map in</b> from Correlations as signals arrive.
        <b> Pick the one you'll pursue</b> as your current solution; each attached signal carries a <b>worth verdict</b>.
        {intro.count != null && (
          <span className="iv-dec-intro-meta"> · {intro.count} solution{intro.count === 1 ? '' : 's'}{intro.attached ? ` · ${intro.attached} attached signal${intro.attached === 1 ? '' : 's'}` : ''}</span>
        )}
      </p>

      {sols.length > 0 && !intro.has_current && (
        <div className="iv-dec-pick">
          <Ic k="bulb" size={15} /> Pick your starting solution — choose the one you'll pursue with <b>Make current</b>.
        </div>
      )}

      {sols.length > 0 && (
        <div className="iv-dec-legend">
          {['green', 'yellow', 'grey', 'red'].map((k) => (
            <span key={k} className="iv-dec-leg"><span className="iv-dec-worth-dot" style={{ background: WORTH[k].color }} /> {WORTH[k].label}</span>
          ))}
        </div>
      )}

      {sols.length === 0 ? (
        <div className="iv-dec-empty">
          <div className="iv-dec-empty-ic"><Ic k="bulb" size={20} /></div>
          <div className="iv-dec-empty-title">No solutions yet</div>
          <p>{data.note || 'This initiative didn’t generate default solutions — run a deeper investigation, or mark chat/meeting signals as evidence in Validate → Correlations and proceed to Decide.'}</p>
        </div>
      ) : (
        <div className="iv-dec-list">
          {sols.map((s) => (
            <SolutionCard key={s.id} sol={s} open={openId === s.id} busy={busyId === s.id} attBusy={attBusy}
              onAddSignal={(a) => addSignalToAct(s, a)} addBusySig={addBusyId}
              onMoveToAct={handleMoveToAct} moveBusy={moveBusyId === s.id}
              onMoveSignal={moveSignal} dragActive={!!dragSig}
              onDragStartSig={setDragSig} onDragEndSig={() => setDragSig(null)}
              onToggle={() => setOpenId(openId === s.id ? null : s.id)}
              onSelect={() => makeCurrent(s)} onRemove={() => remove(s)} onDeleteAtt={(a) => deleteAtt(s, a)} />
          ))}
        </div>
      )}
    </div>
  );
}
