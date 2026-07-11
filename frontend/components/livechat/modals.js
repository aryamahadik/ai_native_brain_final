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
  const [categoryId, setCategoryId] = useState(categories[0] ? categories[0].id : '');
  const [members, setMembers] = useState(new Set());
  const toggle = (id) => setMembers((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const submit = () => {
    if (!name.trim()) return;
    onCreate({ name: name.trim(), topic: topic.trim(), photo: (photo || '').trim(), is_private: priv, category_id: categoryId,
      member_ids: priv ? Array.from(members) : [] });
  };
  return (
    <Scrim onClose={onClose}>
      <div className="modal" style={{ width: 'min(480px, calc(100vw - 48px))' }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal__head"><div><h2 style={{ fontSize: 19 }}>Create channel</h2><p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 3 }}>Channels are where your team talks.</p></div></div>
        <div className="modal__body col gap3">
          <div className="col gap1"><label className="faint" style={{ fontSize: 'var(--t-xs)' }}>Channel name</label>
            <div className="field row gap1" style={{ alignItems: 'center' }}>
              <span className="faint">{priv ? <Icon name="lock" size={17} /> : <Icon name="hash" size={17} />}</span>
              <input style={{ flex: 1, border: 0, background: 'transparent' }} autoFocus placeholder="new-channel" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          </div>
          <div className="col gap1"><label className="faint" style={{ fontSize: 'var(--t-xs)' }}>Topic (optional)</label>
            <input className="field" placeholder="What's this channel about?" value={topic} onChange={(e) => setTopic(e.target.value)} />
          </div>
          <div className="col gap1"><label className="faint" style={{ fontSize: 'var(--t-xs)' }}>Channel image (optional)</label>
            <ChannelImagePicker value={photo} onChange={setPhoto} />
          </div>
          {categories.length > 0 && (
            <div className="col gap1"><label className="faint" style={{ fontSize: 'var(--t-xs)' }}>Category</label>
              <Select value={categoryId} onChange={setCategoryId} placeholder="No category"
                options={[{ value: '', label: 'No category' }].concat(categories.map((c) => ({ value: c.id, label: c.name })))} />
            </div>
          )}
          <div className="row between" style={{ padding: '8px 0', borderTop: '1px solid var(--hairline)' }}>
            <div><div className="row gap1" style={{ fontSize: 'var(--t-sm)' }}><Icon name="lock" size={13} /> Private channel</div>
              <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 2 }}>Only selected members and admins can see this channel.</div></div>
            <Switch checked={priv} onChange={setPriv} />
          </div>
          {priv && (
            <div className="col gap1"><label className="faint" style={{ fontSize: 'var(--t-xs)' }}>Who can access</label>
              <div className="lc-picklist">
                {roster.filter((u) => u.id !== me).map((u) => (
                  <div className={`lc-pick-row${members.has(u.id) ? ' is-on' : ''}`} key={u.id} onClick={() => toggle(u.id)}>
                    <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
                    <span className="lc-pick-row__nm">{u.name}</span>
                    {members.has(u.id) ? <span className="lc-pick-row__ck"><Icon name="check" size={14} /></span> : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="modal__foot row gap2" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={!name.trim()} onClick={submit}>Create channel</Button>
        </div>
      </div>
    </Scrim>
  );
}

export function NewConversationModal({ roster = [], me, onClose, onOpenDM, onCreateGroup }) {
  const [picked, setPicked] = useState(new Set());
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const list = roster.filter((u) => u.id !== me && (!q || (u.name || '').toLowerCase().includes(q.toLowerCase())));
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const ids = Array.from(picked);
  const submit = () => {
    if (ids.length === 0) return;
    if (ids.length === 1) onOpenDM(ids[0]);
    else onCreateGroup(ids, name.trim());
  };
  return (
    <Scrim onClose={onClose}>
      <div className="modal" style={{ width: 'min(440px, calc(100vw - 48px))' }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal__head"><div><h2 style={{ fontSize: 19 }}>{ids.length >= 2 ? 'New group' : 'New message'}</h2>
          <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 3 }}>{ids.length >= 2 ? `Start a group with ${ids.length} people` : 'Pick someone to message — add more to make a group.'}</p></div></div>
        <div className="modal__body col gap3">
          {ids.length > 0 && (
            <div className="row gap1 wrap">
              {ids.map((id) => { const u = roster.find((x) => x.id === id) || {}; return (
                <Chip key={id} onClose={() => toggle(id)}>{u.name}</Chip>); })}
            </div>
          )}
          {ids.length >= 2 && (
            <div className="col gap1"><label className="faint" style={{ fontSize: 'var(--t-xs)' }}>Group name (optional)</label>
              <input className="field" placeholder="e.g. Launch crew" value={name} onChange={(e) => setName(e.target.value)} /></div>
          )}
          <div className="field row gap2" style={{ alignItems: 'center' }}>
            <span className="faint" style={{ display: 'inline-flex' }}><Icon name="search" size={15} /></span>
            <input style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent' }} placeholder="Search members" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="lc-picklist" style={{ maxHeight: 260 }}>
            {list.map((u) => (
              <div className={`lc-pick-row${picked.has(u.id) ? ' is-on' : ''}`} key={u.id} onClick={() => toggle(u.id)}>
                <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={30} />
                <span className="lc-pick-row__nm">{u.name}</span>
                {picked.has(u.id) ? <span className="lc-pick-row__ck"><Icon name="check" size={14} /></span> : null}
              </div>
            ))}
            {!list.length && <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '10px 8px' }}>No other members in this workspace yet.</div>}
          </div>
        </div>
        <div className="modal__foot row gap2" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={!ids.length} onClick={submit}>
            {ids.length >= 2 ? 'Create group' : 'Open DM'}
          </Button>
        </div>
      </div>
    </Scrim>
  );
}

export function ForwardModal({ message, roster = [], channels = [], me, onClose, onForward }) {
  const [people, setPeople] = useState(new Set());
  const [chans, setChans] = useState(new Set());
  const tg = (set, setter) => (id) => setter((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const tgP = tg(people, setPeople);
  const tgC = tg(chans, setChans);
  const total = people.size + chans.size;
  const submit = () => { if (!total) return; onForward({ people: Array.from(people), channels: Array.from(chans) }, message); };
  return (
    <Scrim onClose={onClose}>
      <div className="modal" style={{ width: 'min(460px, calc(100vw - 48px))' }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal__head"><div><h2 style={{ fontSize: 19 }}>Forward message</h2>
          <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 3 }}>Forwarding to 2+ people creates a group chat.</p></div></div>
        <div className="modal__body col gap3">
          <div className="card card--pad" style={{ fontSize: 'var(--t-sm)' }}>
            {message?.gif ? <span><Icon name="file" size={13} /> GIF</span>
              : message?.sticker ? <span><Icon name="smiley" size={13} /> Sticker</span>
              : renderMarkdown(message?.content || '(no text)', { emojiByName })}
          </div>
          {channels.length > 0 && <div className="eyebrow">Channels</div>}
          <div className="col" style={{ maxHeight: 140, overflowY: 'auto' }}>
            {channels.map((c) => (
              <div className="row gap2" style={{ padding: '5px 0', cursor: 'pointer' }} key={c.id} onClick={() => tgC(c.id)}>
                <span className="faint">{c.is_private ? <Icon name="lock" size={16} /> : <Icon name="hash" size={16} />}</span>
                <span className="grow" style={{ fontSize: 'var(--t-sm)' }}>{c.name}</span>
                <span className="faint">{chans.has(c.id) ? <Icon name="check" size={13} /> : ''}</span>
              </div>
            ))}
          </div>
          <div className="eyebrow">People</div>
          <div className="col" style={{ maxHeight: 200, overflowY: 'auto' }}>
            {roster.filter((u) => u.id !== me).map((u) => (
              <div className="row gap2" style={{ padding: '5px 0', cursor: 'pointer' }} key={u.id} onClick={() => tgP(u.id)}>
                <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
                <span className="grow" style={{ fontSize: 'var(--t-sm)' }}>{u.name}</span>
                <span className="faint">{people.has(u.id) ? <Icon name="check" size={13} /> : ''}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="modal__foot row gap2" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={!total} onClick={submit}>
            Forward{total ? ` (${total})` : ''}{people.size >= 2 ? ' → group' : ''}
          </Button>
        </div>
      </div>
    </Scrim>
  );
}
