'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import teamApi from '@/lib/teamApi';
import workspaceApi from '@/lib/workspaceApi';
import { confirmDialog } from '@/lib/notify';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { openUserProfile } from '@/lib/userProfile';
import StatusDot from '@/components/StatusDot';
import {
  Button, IconButton, Chip, Select, Switch, Icon, Field, KPIs,
} from '@/components/atmos-ui';

const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'));
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function Avatar({ name, email, avatar, size = 36, userId }) {
  // canonical DiceBear avatar (same as the rest of the app); seed-derived when no id picked yet
  const art = <RealAvatar id={avatar} seed={email || name} size={size} rounded title={name || email}
     />;
  if (!userId) return art;   // an invited (not-yet-joined) email has no user → not clickable
  const open = (e) => { e.stopPropagation(); openUserProfile({ id: userId, name, email, avatar }); };
  return (
    <span  role="button" tabIndex={0} title={name || email}
          onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } }}>
      {art}
      <StatusDot userId={userId} size={Math.max(9, Math.round(size * 0.32))} />
    </span>
  );
}

function RoleBadge({ role, meta }) {
  const m = meta[role] || { label: role, color: 'var(--text-3)' };
  return <span  >{m.label}</span>;
}

// Calm seat-budget meter — segmented pips for small plans, a slim bar for large,
// a chip for unlimited. Never an alarming full-width red strip (the old bug).
function SeatMeter({ used, limit }) {
  if (limit == null) {
    return <Chip mono accent><Icon name="bolt" size={12} /> Unlimited seats</Chip>;
  }
  const over = Math.max(0, used - limit);
  if (limit <= 12) {
    const pips = [];
    for (let i = 0; i < limit; i++) pips.push(<span key={i}  />);
    for (let i = 0; i < over; i++) pips.push(<span key={`o${i}`}  />);
    return <div  aria-hidden="true">{pips}</div>;
  }
  const pct = Math.min(100, Math.round((used / limit) * 100));
  return (
    <div  aria-hidden="true">
      <div   />
    </div>
  );
}

export default function TeamPage({ embedded = false, onUpgrade }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('members');
  const [busyUser, setBusyUser] = useState(null);
  const [copied, setCopied] = useState(false);
  const [savedRole, setSavedRole] = useState('');
  // invite-by-email + seat config
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('engineer');
  const [inviteSeat, setInviteSeat] = useState('chat');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteMsg, setInviteMsg] = useState('');
  const [inviteErr, setInviteErr] = useState(false);
  const [devInviteLink, setDevInviteLink] = useState('');
  const [seatBusy, setSeatBusy] = useState(null);
  // invite-LINK (code) saved config: role + seat for code-joiners
  const [codeRole, setCodeRole] = useState('engineer');
  const [codeSeat, setCodeSeat] = useState('chat');
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeSaved, setCodeSaved] = useState(false);
  const emailRef = useRef(null);

  const load = useCallback(async () => {
    setError('');
    try { setData(await teamApi.get()); }
    catch (e) { setError(e.message || 'Could not load the team.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // Mirror the saved invite-link defaults into the editable form whenever they change (load / save).
  useEffect(() => {
    if (!data) return;
    setCodeRole(data.default_role || 'engineer');
    setCodeSeat(data.default_seat || 'chat');
  }, [data?.default_role, data?.default_seat]);

  const roleMeta = (data?.roles || []).reduce((acc, r) => { acc[r.key] = r; return acc; }, {});
  const isOwner = !!data?.is_owner;

  function focusInvite() {
    setTab('members');
    requestAnimationFrame(() => {
      emailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      emailRef.current?.focus();
    });
  }
  async function changeRole(userId, role) {
    setBusyUser(userId);
    try { setData(await teamApi.setMemberRole(userId, role)); }
    catch (e) { setError(e.message); }
    finally { setBusyUser(null); }
  }
  async function removeMember(userId, name) {
    if (!(await confirmDialog(`${name} will lose access to this workspace until invited again.`, { title: `Remove ${name}?`, confirmLabel: 'Remove', danger: true }))) return;
    setBusyUser(userId);
    try { setData(await teamApi.removeMember(userId)); }
    catch (e) { setError(e.message); }
    finally { setBusyUser(null); }
  }
  async function togglePerm(role, permKey, currentlyOn) {
    const enabled = new Set(data.matrix[role] || []);
    if (currentlyOn) enabled.delete(permKey); else enabled.add(permKey);
    const perms = {};
    (data.permissions || []).forEach((p) => { perms[p.key] = enabled.has(p.key); });
    try {
      setData(await teamApi.setRolePermissions(role, perms));
      setSavedRole(role); setTimeout(() => setSavedRole(''), 1400);
    } catch (e) { setError(e.message); }
  }
  function copyInvite() {
    try { navigator.clipboard.writeText(data.invite_code); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* ignore */ }
  }
  async function sendInvite(e) {
    e?.preventDefault?.();
    const email = inviteEmail.trim();
    if (!email) return;
    setInviteBusy(true); setInviteMsg(''); setInviteErr(false); setDevInviteLink('');
    try {
      const payload = await teamApi.invite(email, inviteRole, inviteSeat);
      setData(payload);
      setInviteMsg(`Invitation sent to ${payload.invited_email || email}.`);
      if (payload.dev_invite_link) setDevInviteLink(payload.dev_invite_link);
      setInviteEmail('');
    } catch (err) { setInviteMsg(err.message || 'Could not send the invitation.'); setInviteErr(true); }
    finally { setInviteBusy(false); }
  }
  async function revokeInvite(id) {
    try { setData(await teamApi.revokeInvite(id)); } catch (err) { setError(err.message); }
  }
  async function saveJoinDefaults() {
    setCodeBusy(true);
    try {
      setData(await teamApi.setJoinDefault(codeSeat, codeRole));
      setCodeSaved(true); setTimeout(() => setCodeSaved(false), 2000);
    } catch (err) { setError(err.message); }
    finally { setCodeBusy(false); }
  }
  async function regenerateCode() {
    if (!data?.workspace?.id) return;
    if (!(await confirmDialog('The current code will stop working for anyone who hasn’t joined yet.', { title: 'Generate a new invite code?', confirmLabel: 'Regenerate', danger: false }))) return;
    setCodeBusy(true);
    try { await workspaceApi.regenerateInvite(data.workspace.id); setData(await teamApi.get()); }
    catch (err) { setError(err.message); }
    finally { setCodeBusy(false); }
  }
  async function toggleOpenInvite(on) {
    setCodeBusy(true);
    try { setData(await teamApi.setOpenInvite(on)); }
    catch (err) { setError(err.message); }
    finally { setCodeBusy(false); }
  }
  async function changeSeat(userId, seat) {
    setSeatBusy(userId);
    try { setData(await teamApi.setSeatType(userId, seat)); }
    catch (err) { setError(err.message); }
    finally { setSeatBusy(null); }
  }
  function upgrade() {
    if (typeof onUpgrade === 'function') onUpgrade();
    else { try { window.dispatchEvent(new CustomEvent('atmos:navigate', { detail: 'billing' })); } catch { /* ignore */ } }
  }
  const seatLabel = (st) => (st === 'power' ? 'Power seat' : 'Max seat');

  const pageCls = `atmos-ui tm-page${embedded ? ' tm-page--embed' : ''}`;
  if (loading) return <div ><div ><div  /></div></div>;
  if (error && !data) return <div ><div ><div >{error}</div></div></div>;
  if (!data) return null;

  const members = data.members || [];
  const memberCount = members.length;
  const countByRole = members.reduce((acc, m) => { acc[m.role] = (acc[m.role] || 0) + 1; return acc; }, {});
  const roleCount = (data.roles || []).length;
  const seatTypes = data.seat_types || [{ key: 'chat', label: 'Max seat' }, { key: 'power', label: 'Power seat' }];
  const wsName = data.workspace?.name || 'This workspace';

  // seat budget
  const seatUsed = data.seats?.used ?? memberCount;
  const seatLimit = data.seats?.limit;
  const atCapacity = seatLimit != null && seatUsed >= seatLimit;
  const canInvite = !!data.can_manage_members;
  const membersLocked = data.plan_allows_members === false; // single-seat plan → invite gated
  const seatStat = seatLimit == null ? '∞' : `${seatUsed}/${seatLimit}`;

  const roleOptions = (data.assignable_roles || []).map((rk) => ({ value: rk, label: roleMeta[rk]?.label || rk, dot: roleMeta[rk]?.color }));
  const seatOptions = seatTypes.map((s) => ({ value: s.key, label: s.label }));

  return (
    <div >
      <div >
      {/* Header (hidden when embedded inside Settings, which provides its own) */}
      {!embedded && (
      <>
      <div >
        <div >
          <div >WORKSPACE</div>
          <h1>Team</h1>
          <div >
            Manage who has access to <b>{wsName}</b> — roles, permissions, and what each person can do.
          </div>
        </div>
        {canInvite && !membersLocked && (
          <Button variant="accent" pill icon="link" onClick={focusInvite}>Invite people</Button>
        )}
      </div>

      {/* Workspace identity band — display-face stats through KPIs (ONE hairline frame) */}
      <KPIs  items={[
        { label: 'Workspace', value: wsName },
        { label: memberCount === 1 ? 'Member' : 'Members', value: memberCount, accent: true },
        { label: 'Seats', value: seatStat },
        { label: 'Roles', value: roleCount },
      ]} />
      </>
      )}

      {/* Tabs — flat accent underline */}
      <div  role="tablist">
        <button role="tab" aria-selected={tab === 'members'}  onClick={() => setTab('members')}>Members</button>
        <button role="tab" aria-selected={tab === 'roles'}  onClick={() => setTab('roles')}>Roles &amp; permissions</button>
      </div>

      {error && <div >{error}</div>}

      {/* Members */}
      {tab === 'members' && (
        <>
          {/* Plan & seats — a calm budget card, not a glaring usage bar */}
          {(data.plan || data.seats) && (
            <div  >
              <div >
                <span >PLAN</span>
                <span  >
                  {data.plan?.name || ''}
                  {membersLocked && <Chip mono>Single seat</Chip>}
                </span>
                <span  >
                  {seatTypes.find((s) => s.key === 'chat')?.desc || 'Full AI chat + investigations'}
                </span>
              </div>
              <div  >
                <div >
                  {seatLimit == null
                    ? <b>{seatUsed}</b>
                    : <><b>{seatUsed} of {seatLimit}</b> <span >{seatLimit === 1 ? 'seat' : 'seats'} used</span></>}
                </div>
                <SeatMeter used={seatUsed} limit={seatLimit} />
                {(membersLocked || atCapacity) && (
                  <Button variant="ghost" size="sm" iconRight="arrowR" onClick={upgrade}>
                    {membersLocked ? 'Upgrade to add teammates' : 'Upgrade to add seats'}
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Invite — gated upgrade panel on single-seat plans, otherwise two balanced surfaces */}
          {canInvite && membersLocked && (
            <div >
              <div ><span >Invite teammates</span></div>
              <div >
                <div ><Icon name="flag" size={20} /></div>
                <div >
                  <div >Inviting teammates is a Growth feature</div>
                  <div >Your <b>{data.plan?.name || 'current'}</b> plan includes a single seat. Upgrade to Growth or higher to invite people into <b>{wsName}</b>.</div>
                </div>
                <Button variant="accent" pill icon="rocket" onClick={upgrade}>Upgrade plan</Button>
              </div>
            </div>
          )}

          {canInvite && !membersLocked && (
            <div >
              <div ><span >Invite teammates</span></div>
              <div >
                {/* Invite by email */}
                <div >
                  <div ><Icon name="mail" size={15} /><span >Invite by email</span></div>
                  <div >
                    <form  onSubmit={sendInvite}>
                      <Field label="Email address">
                        <input ref={emailRef}  type="email" required placeholder="teammate@company.com"
                               value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                      </Field>
                      <div >
                        <Field label="Role" >
                          <Select value={inviteRole} onChange={setInviteRole} aria-label="Role" options={roleOptions} width="100%" />
                        </Field>
                        <Field label="Seat" >
                          <Select value={inviteSeat} onChange={setInviteSeat} aria-label="Seat" options={seatOptions} width="100%" />
                        </Field>
                      </div>
                      <div >
                        {seatTypes.find((s) => s.key === inviteSeat)?.desc || (inviteSeat === 'power' ? 'Data & dashboards, no AI chat.' : 'Full AI chat + investigations.')}
                      </div>
                      <div >
                        <Button type="submit" variant="accent" pill icon="mail" disabled={inviteBusy || !inviteEmail.trim()}>
                          {inviteBusy ? 'Sending…' : 'Send invite'}
                        </Button>
                      </div>
                      {inviteMsg && <div >{inviteMsg}</div>}
                      {devInviteLink && (
                        <div >Dev (no email configured): <a href={devInviteLink}>open invite link</a></div>
                      )}
                    </form>
                  </div>
                </div>

                {/* Share an invite link */}
                {data.invite_code && (() => {
                  const dirty = codeRole !== (data.default_role || 'engineer') || codeSeat !== (data.default_seat || 'chat');
                  return (
                    <div >
                      <div ><Icon name="link" size={15} /><span >Share an invite link</span></div>
                      <div >
                        <Field label="New members join as">
                          <div >
                            <div >
                              <Select value={codeRole} onChange={setCodeRole} aria-label="Default role" options={roleOptions} width="100%" />
                            </div>
                            <div >
                              <Select value={codeSeat} onChange={setCodeSeat} aria-label="Default seat" options={seatOptions} width="100%" />
                            </div>
                            <Button variant="accent" pill size="sm" disabled={!dirty || codeBusy} onClick={saveJoinDefaults}>
                              {codeBusy ? 'Saving…' : codeSaved ? 'Saved ✓' : 'Save'}
                            </Button>
                          </div>
                        </Field>
                        {/* SUPER INVITE — let anyone with any email join via the code (overrides the domain lock) */}
                        <div >
                          <div >
                            <div >Super invite</div>
                            <div >Let anyone with <b>any email</b> join with this code — overrides the domain / email-only restriction.</div>
                          </div>
                          <Switch checked={!!data.open_invite} disabled={codeBusy} onChange={toggleOpenInvite} title="Super invite" />
                        </div>
                        <div >
                          <Icon name={data.open_invite ? 'link' : (data.org_domain ? 'flag' : 'help')} size={14} />
                          <span>
                            {data.open_invite
                              ? <>Super invite is <b>on</b> — anyone with any email address can join with this code.</>
                              : data.org_domain
                                ? <>Only people with an <b>@{data.org_domain}</b> email can join with this code.</>
                                : 'This code is restricted — invite teammates by email, or turn on Super invite to let anyone join.'}
                          </span>
                        </div>
                        <div >
                          <span >Invite code</span>
                          <code >{data.invite_code}</code>
                          <Button variant="ghost" size="sm" icon={copied ? 'check' : 'copy'} onClick={copyInvite}>
                            {copied ? 'Copied' : 'Copy'}
                          </Button>
                          <Button variant="ghost" size="sm" icon="refresh" disabled={codeBusy} onClick={regenerateCode}>
                            Regenerate
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Pending invitations */}
          {canInvite && (data.invitations || []).length > 0 && (
            <div >
              <div >
                <span >Pending invitations</span>
                <span >{data.invitations.length}</span>
              </div>
              <div >
                {data.invitations.map((inv) => (
                  <div key={inv.id} >
                    <div >
                      <Avatar email={inv.email} size={30} />
                      <span >{inv.email}</span>
                    </div>
                    <div >
                      <span >Pending</span>
                      <span >{roleMeta[inv.role]?.label || inv.role} · {seatLabel(inv.seat_type)}</span>
                      <Button variant="ghost" size="sm" onClick={() => revokeInvite(inv.id)}>Revoke</Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Members roster — merged hairline table */}
          <div >
            <div >
              <span >Members</span>
              <span >{memberCount}</span>
            </div>
            <div >
              <div >
                <div >
                  <div >Member</div>
                  <div >Role</div>
                  <div >Seat</div>
                  <div >Joined</div>
                  <div  />
                </div>
                {members.map((m) => (
                  <div  key={m.user_id}>
                    <div >
                      <Avatar name={m.name} email={m.email} avatar={m.avatar} userId={m.user_id} />
                      <div >
                        <div >{m.name || m.email}{m.is_me && <Chip mono accent>You</Chip>}</div>
                        <div >{m.email}</div>
                      </div>
                    </div>
                    <div >
                      {isOwner && !m.is_owner ? (
                        <Select value={m.role} onChange={(v) => changeRole(m.user_id, v)} disabled={busyUser === m.user_id}
                          aria-label="Role" options={roleOptions} sm width="100%" />
                      ) : (
                        <RoleBadge role={m.role} meta={roleMeta} />
                      )}
                    </div>
                    <div >
                      {canInvite && !m.is_owner ? (
                        <Select value={m.seat_type || 'chat'} onChange={(v) => changeSeat(m.user_id, v)} disabled={seatBusy === m.user_id}
                          aria-label="Seat" options={seatOptions} sm width="100%" />
                      ) : (
                        <span >{seatLabel(m.seat_type)}</span>
                      )}
                    </div>
                    <div >
                      <span >{m.tag === 'created' ? 'Creator' : 'Joined'}</span>
                      <span >{fmtDate(m.joined_at)}</span>
                    </div>
                    <div >
                      {isOwner && !m.is_owner && (
                        <IconButton variant="danger" size="sm" icon="trash" title="Remove from workspace"
                                disabled={busyUser === m.user_id} onClick={() => removeMember(m.user_id, m.name || m.email)} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {memberCount === 1 && (data.invitations || []).length === 0 && (
                <div >You’re the only one here yet{canInvite && !membersLocked ? ' — invite teammates by email above.' : '.'}</div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Roles & permissions */}
      {tab === 'roles' && (
        <>
          <div >
            <div ><span >The {roleCount === 5 ? 'five' : roleCount} roles</span></div>
            <div >
              {(data.roles || []).map((r) => (
                <div  key={r.key}>
                  <div >
                    <span   />
                    <span >{r.label}</span>
                    <span >{countByRole[r.key] || 0}</span>
                  </div>
                  <p >{r.desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div >
            <div >
              {isOwner ? 'Toggle what each role can do. Changes apply to everyone with that role.' : 'What each role can do in this workspace. Only the owner can change these.'}
            </div>
            <div  >
              <div >
                <div >Permission</div>
                {(data.roles || []).map((r) => (
                  <div  key={r.key}>
                    <span   />
                    <span>{r.label}</span>
                    {savedRole === r.key && <span >Saved</span>}
                  </div>
                ))}
              </div>
              {groupPermissions(data.permissions).map((grp) => (
                <div key={grp.group}>
                  <div >{grp.group}</div>
                  {grp.items.map((perm) => (
                    <div  key={perm.key}>
                      <div >{perm.label}</div>
                      {(data.roles || []).map((r) => {
                        const on = (data.matrix[r.key] || []).includes(perm.key);
                        const locked = r.key === 'owner' || !isOwner;
                        return (
                          <div  key={r.key}>
                            <button
                              
                              disabled={locked}
                              aria-pressed={on}
                              title={locked ? (r.key === 'owner' ? 'Owner always has full access' : 'Only the owner can change this') : (on ? 'Allowed — click to revoke' : 'Click to allow')}
                              onClick={() => !locked && togglePerm(r.key, perm.key, on)}
                            >
                              {on
                                ? <></>
                                : <span  />}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      </div>
    </div>
  );
}

function groupPermissions(perms) {
  const order = ['Administration', 'Work', 'Data'];
  const by = {};
  (perms || []).forEach((p) => { (by[p.group] = by[p.group] || []).push(p); });
  return order.filter((g) => by[g]).map((g) => ({ group: g, items: by[g] }))
    .concat(Object.keys(by).filter((g) => !order.includes(g)).map((g) => ({ group: g, items: by[g] })));
}
