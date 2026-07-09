'use client';

// PermissionEditor — the owner's PER-USER permission control center (no roles).
// Left: a rail of workspace members. Right: a section-grouped permission grid for the SELECTED member,
// with AI (⚡ Max-seat) badges + the seat-ceiling explainer. The owner turns each permission on/off for
// that specific person and saves. The owner (workspace creator) is immutable (all, locked). The backend
// applies the seat ceiling — an AI permission is inert for a Power-seat member (shown with the ⚡ badge).

import { useState, useEffect, useMemo, useCallback } from 'react';
import { iamApi } from '@/lib/iamApi';

export default function PermissionEditor() {
  const [data, setData] = useState(null);       // { members, sections, seats, total_perms, my_user_id }
  const [sel, setSel] = useState(null);         // selected member user_id
  const [detail, setDetail] = useState(null);   // { permissions, effective, catalog, seat, is_owner, ... }
  const [draft, setDraft] = useState(null);     // Set of perm keys for the selected member (editable)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await iamApi.members();
      setData(d);
      // keep the current selection if still present, else pick the first NON-owner member (or the first)
      setSel((cur) => {
        const ids = (d.members || []).map((m) => m.user_id);
        if (cur && ids.includes(cur)) return cur;
        const firstEditable = (d.members || []).find((m) => !m.is_owner);
        return (firstEditable || d.members?.[0])?.user_id || null;
      });
      return d;
    } catch (e) { setErr(String(e.message || e)); return null; }
  }, []);

  useEffect(() => { load(); }, [load]);

  // load the selected member's assigned permission set into the editable draft
  useEffect(() => {
    if (!sel) { setDetail(null); setDraft(null); return; }
    let live = true;
    setSaved(false);
    iamApi.member(sel).then((d) => {
      if (!live) return;
      setDetail(d);
      setDraft(new Set(d.permissions || []));
    }).catch((e) => setErr(String(e.message || e)));
    return () => { live = false; };
  }, [sel]);

  const members = data?.members || [];
  const selMeta = members.find((m) => m.user_id === sel);
  const isOwner = !!detail?.is_owner;
  const seat = detail?.seat || 'chat';
  const catalog = detail?.catalog || data?.sections || [];

  const dirty = useMemo(() => {
    if (!detail || !draft) return false;
    const orig = new Set(detail.permissions || []);
    if (orig.size !== draft.size) return true;
    for (const k of draft) if (!orig.has(k)) return true;
    return false;
  }, [detail, draft]);

  const aiBlocked = (p) => p.tier === 'ai' && seat !== 'chat';   // AI can't be granted on a Power seat
  const toggle = (p) => {
    if (isOwner || aiBlocked(p)) return;
    setDraft((d) => { const n = new Set(d); n.has(p.key) ? n.delete(p.key) : n.add(p.key); return n; });
    setSaved(false);
  };
  const toggleSection = (perms, on) => {
    if (isOwner) return;
    setDraft((d) => { const n = new Set(d); perms.forEach((p) => { if (!aiBlocked(p)) (on ? n.add(p.key) : n.delete(p.key)); }); return n; });
    setSaved(false);
  };

  const save = async () => {
    if (isOwner || !dirty || !sel) return;
    setBusy(true); setErr('');
    try {
      await iamApi.setMemberPerms(sel, [...draft]);
      const d = await iamApi.member(sel);   // refresh assigned/effective for the grid
      setDetail(d); setDraft(new Set(d.permissions || []));
      load();                               // refresh the left-rail perm counts
      // if the edited member is the caller, refresh their own nav/controls live
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('atmos:iam-changed'));
      setSaved(true); setTimeout(() => setSaved(false), 2200);
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };

  if (!data) return <div className="pe-loading">{err ? `Couldn't load permissions — ${err}` : 'Loading members & permissions…'}</div>;

  const initials = (m) => ((m.name || m.email || '?').trim()[0] || '?').toUpperCase();

  return (
    <div className="pe2">
      {/* member selector bar + save */}
      <div className="pe2-bar">
        <div className="pe2-roles">
          {members.map((m) => (
            <button key={m.user_id} className={`pe2-tab${sel === m.user_id ? ' is-sel' : ''}`} onClick={() => setSel(m.user_id)}>
              <span className="pe-avatar" aria-hidden>{initials(m)}</span>
              <span>{m.name || m.email}{m.user_id === data.my_user_id ? ' (you)' : ''}</span>
              {m.is_owner && <span className="pe2-mini">owner</span>}
              <span className="pe2-mini">{m.seat === 'power' ? 'Power' : 'Max'}</span>
            </button>
          ))}
        </div>
        <div className="pe2-actions">
          {!isOwner && <button className="pe-btn" disabled={!dirty || busy} onClick={save}>{saved ? '✓ Saved' : busy ? 'Saving…' : 'Save changes'}</button>}
        </div>
      </div>

      {!sel ? (
        <div className="pe2-creating"><div className="pe2-creating-t">No member selected</div></div>
      ) : (<>
        <p className="pe2-desc">
          {isOwner
            ? 'The workspace owner (creator) — always a Max seat with every permission. Nothing to change here.'
            : <>Grant exactly what <b>{selMeta?.name || selMeta?.email}</b> can do. Every permission is a toggle.</>}
        </p>

        {isOwner && <div className="pe-note pe-note--lock">The Owner is the workspace creator — always a Max seat with every permission, including billing. This can't be changed.</div>}
        {!isOwner && (
          <div className="pe-baseline">
            The <span className="pe-base">default</span> (basic) rights are <b>ON by default</b> — turn any <b>off</b> to hide
            that section from this person. <span className="pe-ai">⚡ AI</span> works only on a <b>Max seat</b>
            {seat === 'chat' ? '.' : ' — the AI toggles are inert on this Power seat.'} You have full control.
          </div>
        )}
        {err && <div className="pe-err">{err}</div>}

        {/* full-width permission grid for the selected member */}
        <div className="pe2-grid">
          {catalog.map((grp) => {
            const perms = grp.permissions;
            const on = perms.filter((p) => (isOwner || draft?.has(p.key))).length;
            return (
              <div key={grp.section} className="pe-sec">
                <div className="pe-sec-head">
                  <span className="pe-sec-name">{grp.section}</span>
                  {!isOwner && (
                    <button className="pe-sec-all" onClick={() => toggleSection(perms, on < perms.length)}>
                      {on < perms.length ? 'Enable all' : 'Disable all'}
                    </button>
                  )}
                  <span className="pe-sec-count">{on}/{perms.length}</span>
                </div>
                {perms.map((p) => {
                  const checked = isOwner || draft?.has(p.key);
                  const lock = isOwner || aiBlocked(p);
                  return (
                    <label key={p.key} className={`pe-perm${checked ? ' is-on' : ''}${lock ? ' is-lock' : ''}`}>
                      <input type="checkbox" checked={!!checked} disabled={lock} onChange={() => toggle(p)} />
                      <span className="pe-check" />
                      <span className="pe-perm-label">{p.label}
                        {p.tier === 'ai' && <span className="pe-ai">⚡ Max seat</span>}
                        {p.tier === 'baseline' && <span className="pe-base">default</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            );
          })}
        </div>
      </>)}
    </div>
  );
}
