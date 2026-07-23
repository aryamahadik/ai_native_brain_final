'use client';
// Live-chat modals — re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED,
// only presentation swapped). Buttons → atmos Button; the private toggle → atmos Switch;
// the recipient chips → atmos Chip; the category picker → atmos Select (never native).
// The structural modal/scrim/field/memberpick classes are kept (page geometry).
import React, { useState } from 'react';
import { Avatar } from './util';
import renderMarkdown from './markdown';
import { emojiByName } from './emojiData';
import Icon from './icons';
import { CHANNEL_IMAGES, ChannelImage } from '@/lib/channelImages';
import { Button, Switch, Chip, Select } from '@/components/atmos-ui';

// Scrollable grid of channel picture tiles + a "No image" option. Stores the
// selected id ('' = none) into the channel `photo` field.
export function ChannelImagePicker({ value, onChange }) {
  return (
    <div className="lc-chimg-grid">
      <button type="button" className={`lc-chimg-cell lc-chimg-none${!value ? ' lc-chimg-cell--sel' : ''}`}
        title="No image" onClick={() => onChange('')}>
        <Icon name="hash" size={16} />
      </button>
      {CHANNEL_IMAGES.map((id) => (
        <button type="button" key={id} title={id}
          className={`lc-chimg-cell${value === id ? ' lc-chimg-cell--sel' : ''}`}
          onClick={() => onChange(id)}>
          <ChannelImage id={id} size={30} />
        </button>
      ))}
    </div>
  );
}

function Scrim({ children, onClose }) {
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </div>
  );
}

export function CreateChannelModal({ roster = [], categories = [], me, onCreate, onClose }) {
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [photo, setPhoto] = useState('');
  const [priv, setPriv] = useState(false);
  const [showImg, setShowImg] = useState(false);
  const [categoryId, setCategoryId] = useState(categories[0] ? categories[0].id : '');
  const [members, setMembers] = useState(new Set());
  const toggle = (id) => setMembers((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  // channel names are lowercase-dashed everywhere they are DISPLAYED, so normalise as you type
  // rather than accepting "New Channel" and silently showing "#new-channel" later.
  const slug = (v) => v.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '').slice(0, 60);
  const submit = () => {
    if (!name.trim()) return;
    onCreate({ name: name.trim(), topic: topic.trim(), photo: (photo || '').trim(), is_private: priv, category_id: categoryId,
      member_ids: priv ? Array.from(members) : [] });
  };
  return (
    <Scrim onClose={onClose}>
      <div className="modal lc-md" style={{ width: 'min(460px, calc(100vw - 48px))' }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="lc-md__head">
          <span className="lc-md__icon"><Icon name={priv ? 'lock' : 'hash'} size={17} /></span>
          <div className="lc-md__headmain">
            <h2 className="lc-md__title">Create a channel</h2>
            <p className="lc-md__sub">Channels are where your team talks about one thing.</p>
          </div>
          <button type="button" className="lc-md__x" onClick={onClose} aria-label="Close"><Icon name="x" size={15} /></button>
        </div>

        <div className="lc-md__body">
          {/* NAME — the primary field, with the '#' inline so what you type is what you'll see */}
          <label className="lc-md__field">
            <span className="lc-md__lbl">Name</span>
            <span className="lc-md__input">
              <span className="lc-md__prefix">{priv ? <Icon name="lock" size={15} /> : <Icon name="hash" size={15} />}</span>
              <input autoFocus placeholder="marketing-launch" value={name}
                onChange={(e) => setName(slug(e.target.value))}
                onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) submit(); }} />
            </span>
          </label>

          <label className="lc-md__field">
            <span className="lc-md__lbl">Topic <span className="lc-md__opt">optional</span></span>
            <span className="lc-md__input">
              <input placeholder="What's this channel about?" value={topic} onChange={(e) => setTopic(e.target.value)} />
            </span>
          </label>

          {categories.length > 0 && (
            <div className="lc-md__field">
              <span className="lc-md__lbl">Category</span>
              <Select value={categoryId} onChange={setCategoryId} placeholder="No category"
                options={[{ value: '', label: 'No category' }].concat(categories.map((c) => ({ value: c.id, label: c.name })))} />
            </div>
          )}

          {/* IMAGE — collapsed by default. It is optional, and its grid was taking up more of the
              dialog than the name, topic and category put together. */}
          <div className="lc-md__field">
            <button type="button" className="lc-md__disc" aria-expanded={showImg} onClick={() => setShowImg((v) => !v)}>
              <Icon name="chevron" size={13} style={{ transform: showImg ? 'none' : 'rotate(-90deg)' }} />
              <span>Channel image</span>
              <span className="lc-md__opt">{photo ? 'selected' : 'optional'}</span>
            </button>
            {showImg && <div className="lc-md__disc-body"><ChannelImagePicker value={photo} onChange={setPhoto} /></div>}
          </div>

          {/* PRIVACY — a real row with its own affordance, not a rule-separated afterthought */}
          <div className="lc-md__toggle">
            <span className="lc-md__toggle-ic"><Icon name="lock" size={15} /></span>
            <span className="lc-md__toggle-main">
              <span className="lc-md__toggle-t">Private channel</span>
              <span className="lc-md__sub">Only the people you pick (and admins) can see it.</span>
            </span>
            <Switch checked={priv} onChange={setPriv} />
          </div>

          {priv && (
            <div className="lc-md__field">
              <span className="lc-md__lbl">Who can access <span className="lc-md__opt">{members.size} selected</span></span>
              <div className="lc-picklist">
                {roster.filter((u) => u.id !== me).map((u) => (
                  <div className={`lc-pick-row${members.has(u.id) ? ' is-on' : ''}`} key={u.id}
                    role="button" tabIndex={0} onClick={() => toggle(u.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(u.id); } }}>
                    <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
                    <span className="lc-pick-row__nm">{u.name}</span>
                    {members.has(u.id) ? <span className="lc-pick-row__ck"><Icon name="check" size={14} /></span> : null}
                  </div>
                ))}
                {roster.filter((u) => u.id !== me).length === 0 && (
                  <div className="lc-pop__empty">No one else in this workspace yet.</div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="lc-md__foot">
          <span className="lc-md__preview">{name ? <>{priv ? '🔒' : '#'}{name}</> : ''}</span>
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={!name.trim()} onClick={submit}>Create</Button>
        </div>
      </div>
    </Scrim>
  );
}

/* NEW MESSAGE — a search box and a list of people. That's it.
   It used to be a multi-select form: tick a checkbox, watch a chip appear, then find and press
   "Open DM" in the footer — three deliberate steps to do the one thing this dialog is for.
   Now typing filters and a single click opens that conversation (Enter opens the top match).
   Group creation is still here, but behind an explicit toggle, so it costs the common path
   nothing. Same head/body/foot anatomy as Create-channel so the two read as one family. */
export function NewConversationModal({ roster = [], me, onClose, onOpenDM, onCreateGroup }) {
  const [picked, setPicked] = useState(new Set());
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [groupMode, setGroupMode] = useState(false);
  const ql = q.trim().toLowerCase();
  const list = roster.filter((u) => u.id !== me
    && (!ql || (u.name || '').toLowerCase().includes(ql) || (u.email || '').toLowerCase().includes(ql)));
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const ids = Array.from(picked);
  const pick = (u) => { if (groupMode) toggle(u.id); else onOpenDM(u.id); };
  const submit = () => {
    if (ids.length === 0) return;
    if (ids.length === 1) onOpenDM(ids[0]);
    else onCreateGroup(ids, name.trim());
  };
  return (
    <Scrim onClose={onClose}>
      <div className="modal lc-md" style={{ width: 'min(440px, calc(100vw - 48px))' }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="lc-md__head">
          <span className="lc-md__icon"><Icon name={groupMode ? 'members' : 'compose'} size={16} /></span>
          <div className="lc-md__headmain">
            <h2 className="lc-md__title">{groupMode ? 'New group' : 'New message'}</h2>
            <p className="lc-md__sub">
              {groupMode ? 'Pick everyone who should be in the group.' : 'Search for someone — click to open the conversation.'}
            </p>
          </div>
          <button type="button" className={`lc-md__ghost${groupMode ? ' is-on' : ''}`}
            onClick={() => { setGroupMode((g) => !g); setPicked(new Set()); }}>
            <Icon name="members" size={13} />{groupMode ? 'Cancel' : 'Group'}
          </button>
          <button type="button" className="lc-md__x" onClick={onClose} aria-label="Close"><Icon name="x" size={15} /></button>
        </div>

        {/* the search row is part of the dialog's CHROME, not a field in a form — it sits directly
            under the header, full-bleed, exactly like the capture-signal dropdown */}
        <div className="lc-pop__search lc-md__search">
          <Icon name="search" size={14} />
          <input
            autoFocus placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && list[0]) { e.preventDefault(); pick(list[0]); }
              if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            }}
          />
          {q ? <button type="button" className="lc-pop__clear" aria-label="Clear" onClick={() => setQ('')}><Icon name="x" size={11} /></button> : null}
        </div>

        <div className="lc-md__body lc-md__body--flush">
          {groupMode && ids.length > 0 && (
            <div className="lc-md__chips">
              {ids.map((id) => { const u = roster.find((x) => x.id === id) || {}; return (
                <Chip key={id} onClose={() => toggle(id)}>{u.name}</Chip>); })}
            </div>
          )}
          {groupMode && ids.length >= 2 && (
            <label className="lc-md__field">
              <span className="lc-md__lbl">Group name <span className="lc-md__opt">optional</span></span>
              <span className="lc-md__input">
                <input placeholder="e.g. Launch crew" value={name} onChange={(e) => setName(e.target.value)} />
              </span>
            </label>
          )}

          <div className="lc-picklist lc-picklist--tall">
            {list.map((u) => (
              <div className={`lc-pick-row${picked.has(u.id) ? ' is-on' : ''}`} key={u.id}
                role="button" tabIndex={0}
                onClick={() => pick(u)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(u); } }}>
                <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={32} />
                <span className="lc-pick-row__nm">
                  <span className="lc-pick-row__n1">{u.name}</span>
                  {u.email ? <span className="lc-pick-row__n2">{u.email}</span> : null}
                </span>
                {groupMode
                  ? (picked.has(u.id) ? <span className="lc-pick-row__ck"><Icon name="check" size={14} /></span> : null)
                  : <span className="lc-pick-row__go"><Icon name="arrowr" size={13} /></span>}
              </div>
            ))}
            {!list.length && (
              <div className="lc-pop__empty">
                {q ? `No one matches "${q}".` : 'No other members in this workspace yet.'}
              </div>
            )}
          </div>
        </div>

        {groupMode && (
          <div className="lc-md__foot">
            <span className="lc-md__preview">{ids.length ? `${ids.length} selected` : ''}</span>
            <span className="grow" />
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="accent" pill disabled={!ids.length} onClick={submit}>
              {ids.length >= 2 ? 'Create group' : 'Open DM'}
            </Button>
          </div>
        )}
      </div>
    </Scrim>
  );
}

export function ForwardModal({ message, roster = [], channels = [], me, onClose, onForward }) {
  const [people, setPeople] = useState(new Set());
  const [chans, setChans] = useState(new Set());
  const [q, setQ] = useState('');
  const tg = (set, setter) => (id) => setter((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const tgP = tg(people, setPeople);
  const tgC = tg(chans, setChans);
  const total = people.size + chans.size;
  const submit = () => { if (!total) return; onForward({ people: Array.from(people), channels: Array.from(chans) }, message); };
  const ql = q.trim().toLowerCase();
  const peopleList = roster.filter((u) => u.id !== me
    && (!ql || (u.name || '').toLowerCase().includes(ql) || (u.email || '').toLowerCase().includes(ql)));
  const chanList = channels.filter((c) => !ql || (c.name || '').toLowerCase().includes(ql));
  return (
    <Scrim onClose={onClose}>
      <div className="modal lc-md" style={{ width: 'min(460px, calc(100vw - 48px))' }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="lc-md__head">
          <span className="lc-md__icon"><Icon name="forward" size={16} /></span>
          <div className="lc-md__headmain">
            <h2 className="lc-md__title">Forward message</h2>
            <p className="lc-md__sub">Pick people or channels. Forwarding to several people lands in your existing
              group with them — a new group is only created if none exists.</p>
          </div>
          <button type="button" className="lc-md__x" onClick={onClose} aria-label="Close"><Icon name="x" size={15} /></button>
        </div>

        <div className="lc-pop__search lc-md__search">
          <Icon name="search" size={14} />
          <input autoFocus placeholder="Search people or channels…" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }} />
          {q ? <button type="button" className="lc-pop__clear" aria-label="Clear" onClick={() => setQ('')}><Icon name="x" size={11} /></button> : null}
        </div>

        <div className="lc-md__body lc-md__body--flush">
          <div className="card card--pad" style={{ fontSize: 'var(--t-sm)' }}>
            {message?.gif ? <span><Icon name="file" size={13} /> GIF</span>
              : message?.sticker ? <span><Icon name="smiley" size={13} /> Sticker</span>
              : renderMarkdown(message?.content || '(no text)', { emojiByName })}
          </div>
          <div className="eyebrow">People</div>
          <div className="lc-picklist" style={{ maxHeight: 230 }}>
            {peopleList.map((u) => (
              <div className={`lc-pick-row${people.has(u.id) ? ' is-on' : ''}`} key={u.id}
                role="button" tabIndex={0} onClick={() => tgP(u.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tgP(u.id); } }}>
                <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
                <span className="lc-pick-row__nm">{u.name}</span>
                {people.has(u.id) ? <span className="lc-pick-row__ck"><Icon name="check" size={14} /></span> : null}
              </div>
            ))}
            {!peopleList.length && <div className="lc-pop__empty">{ql ? `No one matches "${q.trim()}".` : 'No other members yet.'}</div>}
          </div>
          {chanList.length > 0 && <div className="eyebrow">Channels</div>}
          <div className="lc-picklist" style={{ maxHeight: 150 }}>
            {chanList.map((c) => (
              <div className={`lc-pick-row${chans.has(c.id) ? ' is-on' : ''}`} key={c.id}
                role="button" tabIndex={0} onClick={() => tgC(c.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tgC(c.id); } }}>
                <span className="faint">{c.is_private ? <Icon name="lock" size={16} /> : <Icon name="hash" size={16} />}</span>
                <span className="lc-pick-row__nm">{c.name}</span>
                {chans.has(c.id) ? <span className="lc-pick-row__ck"><Icon name="check" size={14} /></span> : null}
              </div>
            ))}
          </div>
        </div>
        <div className="lc-md__foot">
          <span className="lc-md__preview">{total ? `${total} selected` : ''}</span>
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={!total} onClick={submit}>
            Forward{total ? ` (${total})` : ''}{people.size >= 2 ? ' → group' : ''}
          </Button>
        </div>
      </div>
    </Scrim>
  );
}
