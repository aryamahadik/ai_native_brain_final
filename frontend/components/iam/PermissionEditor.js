'use client';

// Members & permissions — the ONE place to manage who's in the workspace and exactly what each person
// can do. Master-detail (no roles): a member list on the left; select someone to see + edit their
// permissions on the right, grouped by section, with per-section toggles, their seat (Max/Power), and
// remove. The workspace owner (creator) always has full access and is read-only. The seat is the AI
// ceiling — an AI permission is inert on a Power seat (shown with the ⚡ tag).

import { useState, useEffect, useMemo, useCallback } from 'react';
import { iamApi } from '@/lib/iamApi';
import teamApi from '@/lib/teamApi';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { confirmDialog, toast } from '@/lib/notify';

// One-click permission PRESETS for common team roles (these just fill the toggles — permissions are
// still stored per-user; there is no role layer). Each preset = the ELEVATED keys to add on top of all
// baseline + AI (AI is seat-stripped, protected rights always stay). 'admin' = everything but billing;
// 'viewer' = baseline only. The seat ceiling + protected rights are applied in quickSet().
const PRESET_ELEVATED = {
  admin:    'ALL_EXCEPT_BILLING',
  manager:  ['products.edit', 'initiative.edit_any', 'initiative.measure_act', 'launch.take_reading',
             'reports.update', 'data.add_node', 'livechat.manage_channels'],
  engineer: ['products.edit', 'initiative.measure_act', 'reports.update', 'data.add_node'],
  viewer:   [],   // baseline only (no elevated, no AI)
};

export default function PermissionEditor() {
  const [data, setData] = useState(null);       // { members, sections, seats, total_perms, my_user_id }
  const [sel, setSel] = useState(null);         // selected member user_id
  const [detail, setDetail] = useState(null);   // { permissions, effective, catalog, seat, is_owner, ... }
  const [draft, setDraft] = useState(null);     // Set of perm keys for the selected member (editable)
  const [busy, setBusy] = useState(false);
  const [seatBusy, setSeatBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await iamApi.members();
      setData(d);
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

  const loadDetail = useCallback((uid) => {
    if (!uid) { setDetail(null); setDraft(null); return; }
    setSaved(false);
    iamApi.member(uid).then((d) => { setDetail(d); setDraft(new Set(d.permissions || [])); })
      .catch((e) => setErr(String(e.message || e)));
  }, []);
  useEffect(() => { loadDetail(sel); }, [sel, loadDetail]);

  const members = data?.members || [];
  const callerIsOwner = !!members.find((m) => m.user_id === data?.my_user_id && m.is_owner);
  const isOwnerMember = !!detail?.is_owner;
  const seat = detail?.seat || 'chat';
  const catalog = detail?.catalog || data?.sections || [];

  const dirty = useMemo(() => {
    if (!detail || !draft) return false;
    const orig = new Set(detail.permissions || []);
    if (orig.size !== draft.size) return true;
    for (const k of draft) if (!orig.has(k)) return true;
    return false;
  }, [detail, draft]);

  const aiBlocked = (p) => p.tier === 'ai' && seat !== 'chat';
  const locked = (p) => aiBlocked(p) || p.protected;   // AI on a Power seat, or an own-account right
  const toggle = (p) => {
    if (isOwnerMember || locked(p)) return;
    setDraft((d) => { const n = new Set(d); n.has(p.key) ? n.delete(p.key) : n.add(p.key); return n; });
    setSaved(false);
  };
  const setSection = (perms, on) => {
    if (isOwnerMember) return;
    setDraft((d) => { const n = new Set(d); perms.forEach((p) => { if (!locked(p)) (on ? n.add(p.key) : n.delete(p.key)); }); return n; });
    setSaved(false);
  };
  // one-click presets — full/none plus common role templates. Protected rights always stay; AI is only
  // set on a Max seat (aiBlocked filters it out on a Power seat).
  const quickSet = (mode) => {
    if (isOwnerMember) return;
    const all = catalog.flatMap((g) => g.permissions);
    const pick = (fn) => new Set(all.filter(fn).filter((p) => !aiBlocked(p)).map((p) => p.key));
    let keys;
    if (mode === 'full') keys = pick(() => true);                                  // everything (incl. billing)
    else if (mode === 'none') keys = pick((p) => p.protected);                     // only the protected own-account rights
    else if (mode === 'admin') keys = pick((p) => p.key !== 'billing.manage');     // full workspace admin (owner keeps billing)
    else {
      const elev = new Set(PRESET_ELEVATED[mode] || []);                           // manager / engineer / viewer
      keys = pick((p) => p.tier !== 'elevated' || elev.has(p.key));                // all baseline + AI + this role's elevated
    }
    setDraft(keys);
    setSaved(false);
  };
  const totalPerms = useMemo(() => catalog.reduce((n, g) => n + g.permissions.length, 0), [catalog]);
  const onCount = draft ? draft.size : 0;

  const save = async () => {
    if (isOwnerMember || !dirty || !sel) return;
    setBusy(true); setErr('');
    try {
      await iamApi.setMemberPerms(sel, [...draft]);
      const d = await iamApi.member(sel);
      setDetail(d); setDraft(new Set(d.permissions || []));
      load();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('atmos:iam-changed'));
      setSaved(true); setTimeout(() => setSaved(false), 2200);
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };

  const changeSeat = async (s) => {
    if (!callerIsOwner || s === seat) return;
    setSeatBusy(true); setErr('');
    try {
      await teamApi.setSeatType(sel, s);
      const d = await iamApi.member(sel);
      setDetail(d);
      load();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('atmos:iam-changed'));
    } catch (e) { setErr(String(e.message || e)); }
    setSeatBusy(false);
  };

  const removeMember = async () => {
    if (!callerIsOwner || isOwnerMember || !detail) return;
    const nm = detail.name || detail.email || 'this member';
    if (!(await confirmDialog(`${nm} will lose access to this workspace until invited again.`,
      { title: `Remove ${nm}?`, confirmLabel: 'Remove', danger: true }))) return;
    try { await teamApi.removeMember(sel); toast(`${nm} removed`, { type: 'success' }); setSel(null); load(); }
    catch (e) { toast(e.message || 'Could not remove', { type: 'error' }); }
  };

  if (!data) return <div className="pe-loading">{err ? `Couldn't load — ${err}` : 'Loading members…'}</div>;

  return (
    <div className="pex">
      {/* ── left: member list ── */}
      <aside className="pex-rail">
        <div className="pex-rail-head">Members<span className="pex-rail-count">{members.length}</span></div>
        <div className="pex-rail-list">
          {members.map((m) => (
            <button key={m.user_id} className={`pex-m${sel === m.user_id ? ' is-sel' : ''}`} onClick={() => setSel(m.user_id)}>
              <RealAvatar id={m.avatar} seed={m.email || m.name} size={30} rounded style={{ borderRadius: '50%', flex: 'none' }} />
              <span className="pex-m-info">
                <span className="pex-m-name">{m.name || m.email}{m.user_id === data.my_user_id && <span className="pex-you">you</span>}</span>
                <span className="pex-m-sub">
                  {m.is_owner ? 'Owner · full access'
                    : `${m.seat === 'power' ? 'Power' : 'Max'} seat · ${m.perm_count}/${m.total_perms} access`}
                </span>
              </span>
              {m.is_owner && <span className="pex-crown" title="Workspace owner">★</span>}
            </button>
          ))}
        </div>
      </aside>

      {/* ── right: the selected member's access ── */}
      <section className="pex-detail">
        {!detail ? (
          <div className="pex-empty">Select a member to manage their access.</div>
        ) : (
          <>
            <header className="pex-head">
              <RealAvatar id={detail.avatar} seed={detail.email || detail.name} size={46} rounded style={{ borderRadius: '50%', flex: 'none' }} />
              <div className="pex-head-info">
                <div className="pex-head-name">{detail.name || detail.email}
                  {detail.user_id === data.my_user_id && <span className="pex-you">you</span>}</div>
                <div className="pex-head-email">{detail.email}</div>
              </div>
              {!isOwnerMember && callerIsOwner && (
                <div className="pex-head-actions">
                  <div className="pex-seat" role="group" aria-label="Seat">
                    <button className={seat === 'chat' ? 'is-on' : ''} disabled={seatBusy} onClick={() => changeSeat('chat')}>Max</button>
                    <button className={seat === 'power' ? 'is-on' : ''} disabled={seatBusy} onClick={() => changeSeat('power')}>Power</button>
                  </div>
                  <button className="pex-remove" onClick={removeMember} title="Remove from workspace">Remove</button>
                </div>
              )}
            </header>

            {isOwnerMember ? (
              <div className="pex-lock">The workspace owner (creator) always has every permission and can’t be changed.</div>
            ) : (
              <>
                <div className="pex-hint">
                  <b>{detail.name || 'This member'}</b> can do exactly what’s switched on below. The
                  <span className="pe-base">default</span> basics are on — turn any <b>off</b> to hide that
                  section from them. <span className="pe-ai">⚡</span> AI works only on a <b>Max seat</b>
                  {seat === 'chat' ? '.' : ' — inert on this Power seat.'}
                </div>
                {err && <div className="pe-err">{err}</div>}

                <div className="pex-quick">
                  <span className="pex-quick-lbl">Quick set</span>
                  <button type="button" onClick={() => quickSet('full')}>Full access</button>
                  <button type="button" className="pex-quick--role" onClick={() => quickSet('admin')}>Admin</button>
                  <button type="button" className="pex-quick--role" onClick={() => quickSet('manager')}>Manager</button>
                  <button type="button" className="pex-quick--role" onClick={() => quickSet('engineer')}>Engineer</button>
                  <button type="button" className="pex-quick--role" onClick={() => quickSet('viewer')}>Viewer</button>
                  <button type="button" onClick={() => quickSet('none')}>No access</button>
                  <span className="pex-quick-count">{onCount}/{totalPerms} on</span>
                </div>

                <div className="pe-grid">
                  {catalog.map((grp) => {
                    const perms = grp.permissions;
                    const on = perms.filter((p) => draft?.has(p.key)).length;
                    return (
                      <div key={grp.section} className="pe-sec">
                        <div className="pe-sec-head">
                          <span className="pe-sec-name">{grp.section}</span>
                          <button className="pe-sec-all" onClick={() => setSection(perms, on < perms.length)}>
                            {on < perms.length ? 'Enable all' : 'Disable all'}
                          </button>
                          <span className="pe-sec-count">{on}/{perms.length}</span>
                        </div>
                        {perms.map((p) => {
                          const checked = draft?.has(p.key) || p.protected;
                          const lock = locked(p);
                          return (
                            <label key={p.key} className={`pe-perm${checked ? ' is-on' : ''}${lock ? ' is-lock' : ''}`}
                              title={p.protected ? 'Always available — a member can always reach their own account & sign out' : undefined}>
                              <input type="checkbox" checked={!!checked} disabled={lock} onChange={() => toggle(p)} />
                              <span className="pe-check" />
                              <span className="pe-perm-label">{p.label}
                                {p.tier === 'ai' && <span className="pe-ai">⚡ Max seat</span>}
                                {p.protected && <span className="pe-base">always on</span>}
                                {p.tier === 'baseline' && !p.protected && <span className="pe-base">default</span>}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>

                <div className={`pex-savebar${dirty ? ' is-dirty' : ''}`}>
                  <span className="pex-savebar-txt">{saved ? '✓ Saved' : dirty ? 'Unsaved changes' : 'All changes saved'}</span>
                  <button className="pe-btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
                </div>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
