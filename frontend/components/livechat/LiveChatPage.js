'use client';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import './livechat.css';
// The inbox rail reuses inbox.css's `.nxl-search` / `.nxl-seg` controls (Sidebars.js) so the two
// inboxes match by construction. That dependency used to be IMPLICIT — it only worked because
// AppShell happens to import InboxPage statically into the same bundle, so anywhere live chat
// mounted without it (a preview route, or a future code-split) the search box fell back to a raw
// unstyled browser input. Declare what we use.
import '@/components/inbox/inbox.css';
import api from '@/lib/livechatApi';
import { EXIT_MS, reducedMotion } from '@/lib/motion';
import { createLiveChatSocket } from '@/lib/livechatSocket';
import ChatNav from './Sidebars';
import ChatArea from './ChatArea';
import ComposeView from './ComposeView';
import DetailsRail from './DetailsRail';
import { CreateChannelModal, ForwardModal } from './modals';
import { roomTitle, roomPeerId } from './util';
import { setAgent } from './agentBrand';
import { toast } from '@/lib/notify';
import * as e2ee from '@/lib/e2ee';
import { getPresence, onPresence, coarsePresence, applyRealtimeStatus } from '@/lib/presence';
import { notify } from '@/lib/notifications';
import { openUserProfile } from '@/lib/userProfile';
import { listInitiatives, onInitiativesChanged } from '@/lib/initiativesApi';
import { Button, Spinner, EmptyState } from '@/components/atmos-ui';
import { clearShellNav, setShellNav } from '@/lib/shellNav';

const SEND_LIMIT = 80;

// one-line snippet for the nav rows (mirrors the server's last_previews text rules)
function previewText(msg) {
  if (msg.e2ee) return 'Encrypted message';
  if (msg.gif) return 'GIF';
  if (msg.sticker) return 'Sticker';
  const body = (msg.content || '').replace(/\s+/g, ' ').trim();
  if (!body && (msg.attachments || []).length) return msg.attachments[0].filename || 'Attachment';
  return body.slice(0, 140);
}

export default function LiveChatPage({ user, workspaceName, openTarget, onConsumeOpen, openConversationId, onConsumeConversation, onOpenChange }) {
  const wsName = workspaceName || user?.name || 'Workspace';
  const [boot, setBoot] = useState(null);          // {me, is_admin, roster, categories, channels, rooms, presence, previews}
  const [view, setView] = useState(null);          // {kind, id, channel?, room?, title, topic}
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [unread, setUnread] = useState({});
  const [previews, setPreviews] = useState({});
  const [presence, setPresence] = useState({});
  const [typing, setTyping] = useState({});        // viewId -> {uid -> {name, ts}}
  const [agentSteps, setAgentSteps] = useState({}); // agent message_id -> live tool steps (ephemeral)
  const [myStatus, setMyStatus] = useState(() => (typeof window !== 'undefined' ? getPresence() : 'online'));
  const [railOpen, setRailOpen] = useState(() => {
    if (typeof window === 'undefined') return true;
    return localStorage.getItem('lc_rail_open') !== '0';
  });
  const [railTick, setRailTick] = useState(0);     // bump → the rail refetches pins/files
  const [e2eeMap, setE2eeMap] = useState({});
  const [modal, setModal] = useState(null);        // {kind, ...}
  const [lightbox, setLightbox] = useState(null);
  const [error, setError] = useState('');
  const [initiatives, setInitiatives] = useState([]);   // for the composer's "Capture as signal" picker

  const sockRef = useRef(null);
  const viewRef = useRef(null);
  // `boot` mirrored into a ref so a callback can read the CURRENT channel/room lists without
  // taking `boot` as a dependency (which would re-create every handler on each realtime patch).
  const bootRef = useRef(null);
  const unreadRef = useRef({});
  const peerKeysRef = useRef({});                  // roomId -> [pubJwk]
  /* Channels I hid this session. The server already filters them out of bootstrap/list, but a
     `channel_update` (an admin editing the topic/photo/name) is broadcast to EVERYONE and would
     otherwise upsert a hidden channel straight back into my sidebar. `channel_new` — which the
     server sends on the un-hide/resurrect paths — is the signal to forget the id again. */
  const hiddenChanRef = useRef(new Set());
  /* Same guard for ROOMS. `room_update` (a group rename from the details rail, an add_member) is
     broadcast to every member and would otherwise upsert a conversation I just deleted straight
     back into my sidebar. `room_new` — the server's resurrect/un-hide signal — forgets the id. */
  const hiddenRoomRef = useRef(new Set());
  const e2eePlainRef = useRef({});                 // local cache of my own outgoing plaintext (mid -> text)

  const me = boot?.me?.id;
  const isAdmin = !!boot?.is_admin;
  const rosterMap = useMemo(() => {
    const m = {};
    (boot?.roster || []).forEach((u) => { m[u.id] = u; });
    if (boot?.me) m[boot.me.id] = { ...(m[boot.me.id] || {}), id: boot.me.id, name: boot.me.name, avatar: boot.me.avatar };
    return m;
  }, [boot]);

  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { unreadRef.current = unread; }, [unread]);
  // Broadcast the summed unread total to the shell so the sidebar "Live chat" badge stays live
  // from ANY section (Discord/Slack-style). This page is kept mounted with a live WebSocket, so
  // the count updates in real time; AppShell mirrors it onto the MasterPanel nav item.
  useEffect(() => {
    const total = Object.values(unread || {}).reduce((s, v) => s + (Number(v && v.unread) || 0), 0);
    try { window.dispatchEvent(new CustomEvent('atmos-livechat-unread', { detail: { total } })); } catch { /* noop */ }
  }, [unread]);
  useEffect(() => { try { localStorage.setItem('lc_rail_open', railOpen ? '1' : '0'); } catch { /* */ } }, [railOpen]);
  // rail EXIT: it slid in from the right edge and then vanished in a single paint on close.
  // Hold it mounted, flagged, for one beat so `rail-out-right` can play it back out to that same
  // edge (flag → animate → unmount, the NotifyHost idiom). `railFirstRef` skips the very first
  // run so a session that starts with the rail CLOSED doesn't flash a phantom rail on mount.
  const [railLeaving, setRailLeaving] = useState(false);
  const railFirstRef = useRef(true);
  useEffect(() => {
    if (railFirstRef.current) { railFirstRef.current = false; return undefined; }
    if (railOpen) { setRailLeaving(false); return undefined; }   // reopened mid-exit → cancel it
    if (reducedMotion()) return undefined;
    setRailLeaving(true);
    const t = setTimeout(() => setRailLeaving(false), EXIT_MS);
    return () => clearTimeout(t);
  }, [railOpen]);
  // rail WIDTH is user-set (drag the rail's left edge) and remembered, like railOpen
  const [railW, setRailW] = useState(() => {
    try { const v = parseInt(localStorage.getItem('lc_rail_w') || '', 10); return v >= 240 && v <= 620 ? v : 300; }
    catch { return 300; }
  });
  useEffect(() => { try { localStorage.setItem('lc_rail_w', String(railW)); } catch { /* */ } }, [railW]);
  useEffect(() => {
    if (!view) {
      clearShellNav('livechat');
      return undefined;
    }
    setShellNav({
      section: 'livechat',
      trail: [{ label: view.kind === 'channel' ? `# ${view.title || 'Channel'}` : (view.title || 'Conversation') }],
      onRoot: () => setView(null),
      back: { label: 'Conversations', onClick: () => setView(null) },
    });
    return () => clearShellNav('livechat');
  }, [view]);

  // Initiatives for the composer tag-picker. Fetched on mount AND refreshed whenever one is
  // created or deleted anywhere in the app. Mount-only was the bug: this page is deliberately
  // KEPT ALIVE across section switches (so a live chat stream survives), so its picker went on
  // offering a deleted initiative until a full remount — which is why switching threads "fixed" it.
  useEffect(() => {
    let alive = true;
    const load = () => listInitiatives()
      .then((res) => { if (alive) setInitiatives((res && res.items) || (Array.isArray(res) ? res : [])); })
      .catch(() => {});
    load();
    const off = onInitiativesChanged(load);
    return () => { alive = false; off(); };
  }, []);

  // ── bootstrap ──
  useEffect(() => {
    let dead = false;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      try {
        // retry a few times — the very first bootstrap on a brand-new workspace provisions 9 DB
        // types (a rare transient), and the dev server reloads on file save (§0d race).
        let b = null, lastErr = null;
        for (let attempt = 0; attempt < 4 && !dead; attempt++) {
          try { b = await api.bootstrap(); lastErr = null; break; }
          catch (err) { lastErr = err; await sleep(500 * (attempt + 1)); }
        }
        if (dead) return;
        if (!b) throw (lastErr || new Error('Could not load chat'));
        setBoot(b);
        // @Vernais's user id is per-deployment (a real auth row), so it is recorded from the bootstrap
        // payload rather than hardcoded. Doing it HERE means the shared Avatar can brand every surface
        // — message rows, member list, mention autocomplete, mention chips, DM rows — with no
        // per-call-site change.
        try { setAgent(b.agent); } catch { /* non-fatal: falls back to human rendering */ }
        setPresence(presenceMapFrom(b.presence));
        setPreviews(b.previews || {});
        // pick a default view: first channel (a workspace may have none — stay on the empty state)
        const first = (b.channels || [])[0];
        if (first) openChannel(first, b);
        // E2EE device registration (best-effort)
        if (e2ee.e2eeSupported()) {
          try { const dev = await e2ee.getOrCreateDevice(); await api.registerDevice(dev.deviceId, dev.publicJwk); }
          catch (err) { /* e2ee just won't be available */ }
        }
      } catch (e) {
        setError(e.message || 'Could not load chat');
      }
    })();
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── socket ──
  useEffect(() => {
    if (!boot) return;
    const s = createLiveChatSocket();
    sockRef.current = s;
    const offs = [];
    const feedStore = (mp) => { for (const [id, st] of Object.entries(mp)) applyRealtimeStatus(id, st); };
    offs.push(s.on('ready', (m) => { const mp = presenceMapFrom(m.presence); setPresence(mp); feedStore(mp); }));
    offs.push(s.on('presence', (m) => { const mp = presenceMapFrom(m.users); setPresence(mp); feedStore(mp); }));
    offs.push(s.on('message', (m) => onIncomingMessage(m.message, m.nonce)));
    offs.push(s.on('message_update', (m) => updateMsg(m.message)));
    offs.push(s.on('message_delete', (m) => {
      if (sameView(m)) setMessages((ms) => ms.map((x) => x.id === m.id ? { ...x, deleted: true, content: '' } : x));
      refreshPreviews();   // the deleted message may have been a conversation's nav snippet
    }));
    offs.push(s.on('reaction', (m) => { if (sameView(m)) setMessages((ms) => ms.map((x) => x.id === m.message_id ? { ...x, reactions: m.reactions } : x)); }));
    offs.push(s.on('typing', (m) => onTypingEvent(m)));
    // @Vernais live tool steps. EPHEMERAL by design — coalesced server-side and never persisted per
    // step, because a 12-tool run would otherwise write 12 rows and re-broadcast a whole message body
    // each time. The authoritative copy lands on the message row in the final `message_update`, so
    // losing these frames costs nothing but the live animation. An unregistered event type is a silent
    // no-op in the socket's dispatcher, so an older client simply ignores this.
    offs.push(s.on('agent_step', (m) => {
      if (!m || !m.message_id) return;
      setAgentSteps((prev) => (
        (m.state && m.state !== 'running')
          // terminal: drop the live override so the row's own persisted agent_steps take over
          ? (() => { const n = { ...prev }; delete n[m.message_id]; return n; })()
          : { ...prev, [m.message_id]: m.steps || [] }
      ));
    }));
    offs.push(s.on('read', (m) => { setUnread((u) => ({ ...u, [`${m.scope}:${m.parent_id}`]: { ...(u[`${m.scope}:${m.parent_id}`] || {}), unread: 0, mentions: 0 } })); }));
    // channel_new is also the RESURRECT signal (a post in a channel I hid, or an explicit
    // un-hide) — so it clears the local hide flag before re-adding the row.
    offs.push(s.on('channel_new', (m) => {
      if (m.channel && m.channel.id) hiddenChanRef.current.delete(m.channel.id);
      setBoot((b) => b ? { ...b, channels: upsert(b.channels, m.channel) } : b);
    }));
    offs.push(s.on('channel_update', (m) => {
      // an admin's edit is broadcast to everyone — it must not drag a channel I hid back in
      if (m.channel && hiddenChanRef.current.has(m.channel.id)) return;
      setBoot((b) => b ? { ...b, channels: upsert(b.channels, m.channel) } : b); syncViewChannel(m.channel);
    }));
    // I removed this channel from my sidebar on another device — drop it here too.
    offs.push(s.on('channel_hidden', (m) => {
      hiddenChanRef.current.add(m.id);
      setBoot((b) => b ? { ...b, channels: (b.channels || []).filter((c) => c.id !== m.id) } : b);
      setUnread((u) => { const n = { ...u }; delete n[`channel:${m.id}`]; return n; });
      setPreviews((p) => { const n = { ...p }; delete n[`channel:${m.id}`]; return n; });
      const v = viewRef.current;
      if (v && v.kind === 'channel' && v.id === m.id) setView(null);
    }));
    offs.push(s.on('channel_delete', (m) => {
      setBoot((b) => b ? { ...b, channels: (b.channels || []).filter((c) => c.id !== m.id) } : b);
      // another admin deleted the channel I'm viewing — drop to the empty state, not a dead view
      const v = viewRef.current;
      if (v && v.kind === 'channel' && v.id === m.id) setView(null);
    }));
    offs.push(s.on('category_new', (m) => setBoot((b) => b ? { ...b, categories: upsert(b.categories, m.category) } : b)));
    offs.push(s.on('category_update', (m) => setBoot((b) => b ? { ...b, categories: upsert(b.categories, m.category) } : b)));
    offs.push(s.on('category_delete', (m) => setBoot((b) => b ? { ...b, categories: (b.categories || []).filter((c) => c.id !== m.id) } : b)));
    offs.push(s.on('room_new', (m) => {
      if (m.room && m.room.id) hiddenRoomRef.current.delete(m.room.id);
      setBoot((b) => b ? { ...b, rooms: upsert(b.rooms, m.room) } : b);
    }));
    offs.push(s.on('room_update', (m) => {
      // a rename / member change is broadcast to everyone — it must not drag a conversation I
      // deleted back in
      if (m.room && hiddenRoomRef.current.has(m.room.id)) return;
      setBoot((b) => b ? { ...b, rooms: upsert(b.rooms, m.room) } : b); syncViewRoom(m.room);
    }));
    // I deleted this conversation on another device — drop it here too (and its stale unread,
    // which the shell's nav badge sums). room_new (above) is the matching un-hide.
    offs.push(s.on('room_hidden', (m) => {
      hiddenRoomRef.current.add(m.id);
      setBoot((b) => b ? { ...b, rooms: (b.rooms || []).filter((r) => r.id !== m.id) } : b);
      setUnread((u) => { const n = { ...u }; delete n[`room:${m.id}`]; return n; });
      setPreviews((p) => { const n = { ...p }; delete n[`room:${m.id}`]; return n; });
      const v = viewRef.current;
      if (v && v.kind === 'room' && v.id === m.id) setView(null);
    }));
    /* SOMEBODY ADDED ME TO A MEETING THAT IS RUNNING RIGHT NOW.
       This rides the live-chat socket rather than getting one of its own because this page is kept
       ALIVE app-wide (AppShell renders it hidden when another section is active), so its connection
       is the only always-on realtime channel in the product — a meeting invite has to arrive while
       the user is looking at the Calendar, an initiative, or nothing at all.
       It goes through the SAME `notify` the chat uses, so it inherits the whole policy: the sound,
       the desktop notification, the presence gate (Do Not Disturb suppresses it, Away allows it —
       an invite is treated as a DM, because it is addressed to you personally), and the per-type
       settings. Clicking it opens the pre-join popup for that meeting, exactly like the calendar
       tile and the inbox row do.
       This is the FAST path only. The durable record is the inbox row the server writes, which is
       what the user sees if they were offline — so a dropped socket costs immediacy, never the
       invitation. */
    offs.push(s.on('meeting_invite', (m) => {
      if (!m || !m.meeting_id) return;
      const who = (m.by && m.by.name) || 'Someone';
      notify({
        kind: 'dm',
        title: `${who} added you to a meeting`,
        body: `${m.title || 'Meeting'} — it's running now. Tap to join.`,
        tag: `mtg:${m.meeting_id}`,
        onClick: () => window.dispatchEvent(new CustomEvent('atmos-join-meeting', { detail: { eid: m.meeting_id } })),
      });
    }));
    offs.push(s.on('reconnect', () => { refreshUnread(); refreshPreviews(); s.presence(coarsePresence(getPresence())); const v = viewRef.current; if (v) reloadView(v); }));
    offs.push(s.on('open', () => s.presence(coarsePresence(getPresence()))));
    s.connect();
    return () => { offs.forEach((f) => f()); s.close(); sockRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boot ? boot.me?.id : null]);

  // presence is controlled from the MasterPanel account button; mirror it here + broadcast it
  useEffect(() => onPresence((s) => { setMyStatus(s); if (sockRef.current) sockRef.current.presence(coarsePresence(s)); }), []);

  // prune stale typing every 2s
  useEffect(() => {
    const t = setInterval(() => {
      setTyping((tp) => {
        const now = Date.now(); let changed = false; const next = {};
        for (const vid of Object.keys(tp)) {
          const users = {};
          for (const uid of Object.keys(tp[vid])) {
            if (now - tp[vid][uid].ts < 8000) users[uid] = tp[vid][uid]; else changed = true;
          }
          if (Object.keys(users).length) next[vid] = users;
        }
        return changed ? next : tp;
      });
    }, 2000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => { if (boot) refreshUnread(); /* eslint-disable-next-line */ }, [boot ? (boot.channels || []).length + (boot.rooms || []).length : 0]);

  const refreshUnread = useCallback(async () => {
    try { setUnread(await api.getUnread()); } catch { /* ignore */ }
  }, []);
  const refreshPreviews = useCallback(async () => {
    try { setPreviews(await api.getPreviews()); } catch { /* ignore */ }
  }, []);

  function sameView(m) { const v = viewRef.current; return v && m.scope === (v.kind === 'room' ? 'room' : 'channel') && m.parent_id === v.id; }

  function bumpPreview(msg) {
    const key = `${msg.scope}:${msg.parent_id}`;
    setPreviews((p) => {
      const cur = p[key];
      if (cur && (cur.seq || 0) > (msg.seq || 0)) return p;
      return {
        ...p,
        [key]: { scope: msg.scope, parent_id: msg.parent_id, author_id: msg.author_id, author_name: msg.author_name,
                 kind: msg.kind, created_at: msg.created_at, seq: msg.seq || 0, text: previewText(msg) },
      };
    });
  }

  // keep the open view in sync when a channel/room is edited (topic, photo, members)
  function syncViewChannel(ch) {
    if (!ch) return;
    setView((v) => (v && v.kind === 'channel' && v.id === ch.id ? { ...v, channel: ch, title: ch.name, topic: ch.topic } : v));
  }
  function syncViewRoom(room) {
    if (!room) return;
    setView((v) => (v && v.kind === 'room' && v.id === room.id ? { ...v, room } : v));
  }

  // ── decrypt helper for e2ee ──
  const decryptInto = useCallback(async (msg) => {
    if (!msg.e2ee) return;
    if (msg.author_id === me && e2eePlainRef.current[msg.id] != null) {
      setE2eeMap((mp) => ({ ...mp, [msg.id]: e2eePlainRef.current[msg.id] })); return;
    }
    try { const txt = await e2ee.decryptEnvelope(msg.content); setE2eeMap((mp) => ({ ...mp, [msg.id]: txt })); }
    catch { /* leave undefined → shows lock placeholder */ }
  }, [me]);

  function onIncomingMessage(msg, nonce) {
    bumpPreview(msg);
    if (!sameView(msg)) {
      // bump unread for the other parent (never for the echo of your own send from another device)
      const key = `${msg.scope}:${msg.parent_id}`;
      const mention = (msg.mentions || []).includes(me) || msg.mention_everyone;
      if (msg.author_id !== me) setUnread((u) => {
        const cur = u[key] || { unread: 0, mentions: 0 };
        return { ...u, [key]: { unread: (cur.unread || 0) + 1, mentions: (cur.mentions || 0) + (mention ? 1 : 0), last_seq: msg.seq } };
      });
      // notification (respects presence status + per-type settings; DND suppresses)
      if (msg.author_id && msg.author_id !== me) {
        const isRoom = msg.scope === 'room';
        const kind = isRoom ? 'dm' : (mention ? 'mention' : 'message');
        const snippet = msg.e2ee ? '🔒 Encrypted message' : msg.gif ? 'Sent a GIF'
          : msg.sticker ? 'Sent a sticker' : (msg.content || 'Sent a message').slice(0, 140);
        const title = kind === 'mention' ? `${msg.author_name} mentioned you` : (msg.author_name || 'New message');
        notify({ kind, title, body: snippet, tag: key,
          onClick: () => window.dispatchEvent(new CustomEvent('atmos-open-livechat', { detail: { scope: msg.scope, parent_id: msg.parent_id } })) });
      }
      return;
    }
    setMessages((ms) => mergeMessage(ms, msg, nonce));
    if (msg.e2ee) decryptInto(msg);
    if ((msg.attachments || []).length) setRailTick((t) => t + 1);   // the rail's Shared files just grew
    // I'm viewing it → mark read
    markReadDebounced(msg.seq);
  }

  function updateMsg(msg) {
    // refresh the nav snippet when the conversation's LATEST message was edited (seq-guarded in bumpPreview)
    bumpPreview(msg);
    if (!sameView(msg)) return;
    setMessages((ms) => ms.map((x) => x.id === msg.id ? { ...x, ...msg } : x));
    setRailTick((t) => t + 1);   // pin toggles from other members land here — refetch the rail
  }

  function onTypingEvent(m) {
    if (m.user && m.user.id === me) return;
    const vid = m.parent_id;
    setTyping((tp) => ({ ...tp, [vid]: { ...(tp[vid] || {}), [m.user.id]: { name: m.user.name, ts: Date.now() } } }));
  }

  // ── open views ──
  const openChannel = useCallback(async (channel, b) => {
    const v = { kind: 'channel', id: channel.id, channel, title: channel.name, topic: channel.topic };
    setView(v); viewRef.current = v;
    await loadMessages(v);
  }, []);

  const openRoom = useCallback(async (room) => {
    const title = roomTitle(room, rosterMap, me);
    const v = { kind: 'room', id: room.id, room, title, topic: '' };
    setView(v); viewRef.current = v;
    // load peer keys for e2ee dm
    if (room.kind === 'dm' && room.e2ee) {
      const peer = roomPeerId(room, me);
      if (peer) { try { const devs = await api.getDevices(peer); peerKeysRef.current[room.id] = devs.map((d) => d.pub_jwk); } catch { /* */ } }
    }
    await loadMessages(v);
  }, [rosterMap, me]);

  // deep-link: open a specific channel/room (a clicked chat notification) OR a 1:1 DM with a user
  // (a profile card's "Send message" → { userId }). The DM is opened/created idempotently.
  useEffect(() => {
    if (!boot || !openTarget) return;
    if (openTarget.userId) {
      if (openTarget.userId !== me) onOpenDM(openTarget.userId);   // never DM yourself
    } else if (openTarget.parent_id) {
      const { scope, parent_id } = openTarget;
      if (scope === 'room') { const r = (boot.rooms || []).find((x) => x.id === parent_id); if (r) openRoom(r); }
      else { const c = (boot.channels || []).find((x) => x.id === parent_id); if (c) openChannel(c); }
    } else { return; }
    onConsumeOpen && onConsumeOpen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTarget, boot]);

  // deep-link: open a conversation directly by id from /livechat/:conversationId (channel OR room)
  useEffect(() => {
    if (!boot || !openConversationId) return;
    const c = (boot.channels || []).find((x) => x.id === openConversationId);
    if (c) openChannel(c);
    else { const r = (boot.rooms || []).find((x) => x.id === openConversationId); if (r) openRoom(r); }
    onConsumeConversation && onConsumeConversation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openConversationId, boot]);
  // Report the open conversation UP so the shell keeps /livechat/:id in the URL.
  useEffect(() => { onOpenChange?.((view && view.id) || null); }, [view, onOpenChange]);

  async function loadMessages(v) {
    setMessages([]); setHasMore(false); setE2eeMap({});
    // freeze the unread boundary BEFORE marking read, so the "New" divider survives the visit
    const key = `${v.kind === 'room' ? 'room' : 'channel'}:${v.id}`;
    const unreadCount = (unreadRef.current[key] || {}).unread || 0;
    try {
      const msgs = await api.listMessages({ scope: v.kind === 'room' ? 'room' : 'channel', parent_id: v.id, limit: SEND_LIMIT });
      // a slower response for a conversation the user already left must never clobber the open one
      const cur = viewRef.current;
      if (!cur || cur.id !== v.id || cur.kind !== v.kind) return;
      if (unreadCount > 0) {
        const others = msgs.filter((m) => m.author_id !== me);
        const firstNew = others[Math.max(0, others.length - unreadCount)];
        if (firstNew) setView((vv) => (vv && vv.id === v.id ? { ...vv, newFromSeq: firstNew.seq } : vv));
      }
      setMessages(msgs);
      setHasMore(msgs.length >= SEND_LIMIT);
      msgs.forEach((m) => { if (m.e2ee) decryptInto(m); });
      const maxSeq = msgs.length ? msgs[msgs.length - 1].seq : 0;
      doMarkRead(v, maxSeq);
    } catch (e) { toast(e.message || 'Could not load messages', { type: 'error' }); }
  }

  async function reloadView(v) {
    try {
      const msgs = await api.listMessages({ scope: v.kind === 'room' ? 'room' : 'channel', parent_id: v.id, limit: SEND_LIMIT });
      const cur = viewRef.current;
      if (!cur || cur.id !== v.id || cur.kind !== v.kind) return;
      setMessages(msgs); setHasMore(msgs.length >= SEND_LIMIT);
      msgs.forEach((m) => { if (m.e2ee) decryptInto(m); });
    } catch { /* ignore */ }
  }

  const onLoadMore = useCallback(async () => {
    const v = viewRef.current;
    if (!v || !messages.length) return;
    setLoadingMore(true);
    try {
      const older = await api.listMessages({ scope: v.kind === 'room' ? 'room' : 'channel', parent_id: v.id, before: messages[0].seq, limit: SEND_LIMIT });
      if (older.length) { setMessages((ms) => [...older, ...ms]); older.forEach((m) => { if (m.e2ee) decryptInto(m); }); }
      setHasMore(older.length >= SEND_LIMIT);
    } catch { /* ignore */ }
    setLoadingMore(false);
  }, [messages, decryptInto]);

  // ── read state ──
  function doMarkRead(v, seq) {
    if (!v || !seq) return;
    const key = `${v.kind === 'room' ? 'room' : 'channel'}:${v.id}`;
    setUnread((u) => ({ ...u, [key]: { unread: 0, mentions: 0, last_seq: seq } }));
    api.markRead(v.kind === 'room' ? 'room' : 'channel', v.id, seq).catch(() => {});
  }
  const markReadTimer = useRef(null);
  function markReadDebounced(seq) {
    if (markReadTimer.current) clearTimeout(markReadTimer.current);
    markReadTimer.current = setTimeout(() => { const v = viewRef.current; if (v) doMarkRead(v, seq); }, 400);
  }

  // ── send ──
  const onSend = useCallback(async (payload) => {
    const v = viewRef.current;
    if (!v) return;
    const scope = v.kind === 'room' ? 'room' : 'channel';
    const nonce = `n_${Math.random().toString(36).slice(2)}_${Date.now()}`;
    let body = { ...payload, scope, parent_id: v.id, nonce };

    // E2EE for a secret DM. SECURITY (SEC-031): encryptForPeers uses only the FIRST
    // peer key, so it MUST only be used on a single-recipient 1:1 DM. Gate on
    // room.kind==='dm' — never invoke e2ee on a group room (which has ≥2 members and
    // would be silently encrypted to just one recipient, dropping it for the rest).
    if (v.room && v.room.kind === 'dm' && v.room.e2ee && payload.kind === 'text' && payload.content) {
      const keys = peerKeysRef.current[v.id];
      if (keys && keys.length) {
        try {
          const ct = await e2ee.encryptForPeers(keys, payload.content);
          body = { ...body, content: ct, e2ee: true };
        } catch (e) { toast('Could not encrypt — sending may fail', { type: 'warning' }); }
      } else {
        toast('The other person hasn’t enabled secure messaging yet.', { type: 'warning' });
      }
    }

    // optimistic
    const temp = {
      id: nonce, _temp: true, nonce, scope, parent_id: v.id, thread_id: '',
      author_id: me, author_name: boot.me.name, author_avatar: boot.me.avatar,
      kind: payload.kind || 'text', content: payload.content || '', e2ee: !!body.e2ee,
      mentions: payload.mentions || [], reply_to: payload.reply_to || '',
      tagged_initiatives: payload.tagged_initiatives || [],
      attachments: payload.attachments || [], gif: payload.gif || null, sticker: payload.sticker || null,
      reactions: [], created_at: new Date().toISOString(), seq: Date.now() * 1000, _pending: true,
    };
    setMessages((ms) => [...ms, temp]);
    if (body.e2ee && payload.content) { /* remember plaintext to show my own message */ e2eePlainRef.current[nonce] = payload.content; setE2eeMap((mp) => ({ ...mp, [nonce]: payload.content })); }

    try {
      const saved = await api.sendMessage(body);
      // carry my own plaintext to the real id (e2ee can't decrypt my outgoing)
      if (body.e2ee && payload.content) { e2eePlainRef.current[saved.id] = payload.content; setE2eeMap((mp) => ({ ...mp, [saved.id]: payload.content })); }
      setMessages((ms) => mergeMessage(ms, saved, nonce));
      bumpPreview(saved);
      if ((saved.attachments || []).length) setRailTick((t) => t + 1);
      return saved;
    } catch (e) {
      toast(e.message || 'Message failed to send', { type: 'error' });
      setMessages((ms) => ms.filter((m) => m.id !== nonce));
      // The composer owns its local draft/tags. Return an explicit failure so it does not clear them
      // and announce an initiative attachment after this request was rejected by the server.
      return null;
    }
  }, [boot, me]);

  const onTyping = useCallback(() => {
    const v = viewRef.current;
    if (v && sockRef.current) sockRef.current.typing(v.kind === 'room' ? 'room' : 'channel', v.id);
  }, []);

  // ── message actions ──
  const onReact = useCallback(async (mid, emoji) => { try { const r = await api.addReaction(mid, emoji); setMessages((ms) => ms.map((m) => m.id === mid ? { ...m, reactions: r } : m)); } catch { /* */ } }, []);
  const onUnreact = useCallback(async (mid, emoji) => { try { const r = await api.removeReaction(mid, emoji); setMessages((ms) => ms.map((m) => m.id === mid ? { ...m, reactions: r } : m)); } catch { /* */ } }, []);
  const onEdit = useCallback(async (mid, content) => {
    const v = viewRef.current;
    let body = content;
    // SECURITY (SEC-031): same single-peer constraint as onSend — only e2ee on a 1:1 DM (room.kind==='dm'), never a group room.
    if (v && v.room && v.room.kind === 'dm' && v.room.e2ee) { const keys = peerKeysRef.current[v.id]; if (keys && keys.length) { try { body = await e2ee.encryptForPeers(keys, content); e2eePlainRef.current[mid] = content; setE2eeMap((mp) => ({ ...mp, [mid]: content })); } catch { /* */ } } }
    try { const m = await api.editMessage(mid, body); setMessages((ms) => ms.map((x) => x.id === mid ? { ...x, ...m } : x)); } catch (e) { toast(e.message, { type: 'error' }); }
  }, []);
  const onDelete = useCallback(async (mid) => { try { await api.deleteMessage(mid); setMessages((ms) => ms.map((m) => m.id === mid ? { ...m, deleted: true, content: '' } : m)); } catch (e) { toast(e.message, { type: 'error' }); } }, []);
  const onPin = useCallback(async (mid, pinned) => { try { const m = await api.pinMessage(mid, pinned); setMessages((ms) => ms.map((x) => x.id === mid ? { ...x, ...m } : x)); setRailTick((t) => t + 1); toast(pinned ? 'Pinned' : 'Unpinned', { type: 'success' }); } catch (e) { toast(e.message, { type: 'error' }); } }, []);

  const onJumpTo = useCallback((mid) => {
    const el = document.getElementById(`lcmsg-${mid}`);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.style.transition = 'background .2s'; el.style.background = 'var(--lc-mention)'; setTimeout(() => { el.style.background = ''; }, 1200); }
  }, []);

  // ── channels / categories ──
  const onCreateChannel = useCallback(async (fields) => {
    try { const ch = await api.createChannel(fields); setBoot((b) => ({ ...b, channels: upsert(b.channels, ch) })); setModal(null); openChannel(ch); }
    catch (e) { toast(e.message || 'Could not create channel', { type: 'error' }); }
  }, [openChannel]);
  const onDeleteChannel = useCallback(async (cid) => {
    // deleting the last channel is legitimate — fall back to the empty state, never a dead view
    try { await api.deleteChannel(cid); setBoot((b) => ({ ...b, channels: (b.channels || []).filter((c) => c.id !== cid) })); if (viewRef.current && viewRef.current.id === cid) { const next = (boot.channels || []).find((c) => c.id !== cid); if (next) openChannel(next); else setView(null); } }
    catch (e) { toast(e.message, { type: 'error' }); }
  }, [boot, openChannel]);
  const onChannelUpdated = useCallback((ch) => {
    if (!ch) return;
    setBoot((b) => (b ? { ...b, channels: upsert(b.channels, ch) } : b));
    syncViewChannel(ch);
  }, []);
  /* "Delete for me" on a CHANNEL — the per-user delete, not the admin's destructive one. The
     server clears MY copy of the history (a per-user watermark) and leaves everyone else's
     untouched. Mirrors onHideRoom below: drop the row plus its orphaned unread/preview (the
     effect above SUMS unread into the shell's nav badge, so a stale entry would keep it lit with
     nothing to click), and step off the view if we were reading it. */
  const onHideChannel = useCallback(async (cid) => {
    try {
      await api.hideChannel(cid);
      hiddenChanRef.current.add(cid);
      setBoot((b) => (b ? { ...b, channels: (b.channels || []).filter((c) => c.id !== cid) } : b));
      const key = `channel:${cid}`;
      setUnread((u) => { const n = { ...u }; delete n[key]; return n; });
      setPreviews((p) => { const n = { ...p }; delete n[key]; return n; });
      if (viewRef.current && viewRef.current.kind === 'channel' && viewRef.current.id === cid) {
        setMessages([]);   // the thread we were reading is gone for us — never leave it on screen
        const next = (boot?.channels || []).find((c) => c.id !== cid);
        if (next) openChannel(next); else setView(null);
      }
      toast('Deleted for you', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not delete the channel', { type: 'error' }); }
  }, [boot, openChannel]);
  const onRoomUpdated = useCallback((room) => {
    if (!room) return;
    setBoot((b) => (b ? { ...b, rooms: upsert(b.rooms, room) } : b));
    syncViewRoom(room);
  }, []);
  const onLeaveRoom = useCallback(async (rid) => {
    try {
      await api.leaveRoom(rid);
      setBoot((b) => (b ? { ...b, rooms: (b.rooms || []).filter((r) => r.id !== rid) } : b));
      const first = (boot?.channels || [])[0];
      if (first) openChannel(first); else setView(null);
      toast('You left the group', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not leave', { type: 'error' }); }
  }, [boot, openChannel]);
  /* "Delete for me" on a DM/group — my row AND my copy of the history go; the other side keeps
     theirs, and a new message reopens it EMPTY. Deliberately not onLeaveRoom: leaving rewrites
     the shared member list and destroys the room for everyone once it empties. */
  const onHideRoom = useCallback(async (rid) => {
    try {
      await api.hideRoom(rid);
      hiddenRoomRef.current.add(rid);
      setBoot((b) => (b ? { ...b, rooms: (b.rooms || []).filter((r) => r.id !== rid) } : b));
      // drop the orphaned per-conversation state — the effect above SUMS `unread` into the
      // shell's "Live chat" nav badge, so a stale entry for a row that no longer renders would
      // keep that badge lit with nothing to click.
      const key = `room:${rid}`;
      setUnread((u) => { const n = { ...u }; delete n[key]; return n; });
      setPreviews((p) => { const n = { ...p }; delete n[key]; return n; });
      if (viewRef.current && viewRef.current.kind === 'room' && viewRef.current.id === rid) {
        setMessages([]);   // the thread we were reading is gone for us — never leave it on screen
        const first = (boot?.channels || [])[0];
        if (first) openChannel(first); else setView(null);
      }
      toast('Deleted for you', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not delete the conversation', { type: 'error' }); }
  }, [boot, openChannel]);

  // Click an avatar / author → open that user's profile card (resolves the snapshot from the roster).
  const onOpenProfile = useCallback((id) => {
    if (!id) return;
    const r = rosterMap[id] || {};
    openUserProfile({ id, name: r.name, email: r.email, avatar: r.avatar });
  }, [rosterMap]);

  // ── DMs / groups ──
  const onOpenDM = useCallback(async (peerId) => {
    try { const room = await api.openDM(peerId); setBoot((b) => ({ ...b, rooms: upsert(b.rooms, room) })); openRoom(room); }
    catch (e) { toast(e.message, { type: 'error' }); }
  }, [openRoom]);

  /* "New message" — opens the inline COMPOSE view (a To: bar over a blank hero), not a modal.
     The conversation is only created when the first message is sent (ComposeView.onSend). */
  const openCompose = useCallback(() => {
    const v = { kind: 'compose', id: '__compose__', title: 'New message' };
    setView(v); viewRef.current = v;
    setMessages([]); setHasMore(false);
  }, []);

  const onForward = useCallback(async ({ people, channels: chans }, message) => {
    setModal(null);
    // an E2EE message is ciphertext only this DM's devices can read — re-sending it anywhere else
    // would deliver unreadable text (and the server refuses to seed it into a group)
    if (message.e2ee) { toast('Encrypted messages can’t be forwarded', { type: 'warning' }); return; }
    const payload = { content: message.content || '', kind: message.kind || 'text', gif: message.gif, sticker: message.sticker, attachments: message.attachments || [] };
    // Where to LAND afterwards. Forwarding is an act of sending someone a message, so the useful
    // next screen is that conversation — not the one you forwarded FROM, which is where this used
    // to leave you. A person always wins over a channel (that is the more deliberate destination);
    // with only channels ticked we open the first one.
    let dest = null;
    try {
      for (const cid of (chans || [])) {
        await api.sendMessage({ scope: 'channel', parent_id: cid, ...payload });
        if (!dest) dest = { kind: 'channel', id: cid };
      }
      if ((people || []).length === 1) {
        const room = await api.openDM(people[0]);
        await api.sendMessage({ scope: 'room', parent_id: room.id, ...payload });
        setBoot((b) => ({ ...b, rooms: upsert(b.rooms, room) }));
        dest = { kind: 'room', room };
      } else if ((people || []).length >= 2) {
        // createGroup answers 200 with {ok:false, error} on a refusal — an unchecked result meant
        // a failed group forward still toasted "Forwarded"
        const res = await api.createGroup(people, '', message.id);
        if (!res || !res.ok || !res.room) throw new Error((res && res.error) || 'Could not forward to the group');
        setBoot((b) => ({ ...b, rooms: upsert(b.rooms, res.room) }));
        dest = { kind: 'room', room: res.room };
      }
      toast('Forwarded', { type: 'success' });
      refreshPreviews();
      // open it — best-effort, and never allowed to turn a successful forward into an error toast
      try {
        if (dest?.kind === 'room' && dest.room) await openRoom(dest.room);
        else if (dest?.kind === 'channel') {
          const c = (bootRef.current?.channels || []).find((x) => x.id === dest.id);
          if (c) await openChannel(c);
        }
      } catch { /* stay put */ }
    } catch (e) { toast(e.message || 'Forward failed', { type: 'error' }); }
  }, [refreshPreviews, openRoom, openChannel]);

  useEffect(() => { bootRef.current = boot; }, [boot]);

  // ── derived ──
  const channels = useMemo(() => (boot?.channels || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0)), [boot]);
  const categories = boot?.categories || [];
  const rooms = useMemo(() => (boot?.rooms || []).slice().sort((a, b) => {
    const ap = previews[`room:${a.id}`]; const bp = previews[`room:${b.id}`];
    const at = (ap && ap.created_at) || a.last_message_at || '';
    const bt = (bp && bp.created_at) || b.last_message_at || '';
    return bt.localeCompare(at);
  }), [boot, previews]);
  const typingUsers = useMemo(() => {
    if (!view) return [];
    const t = typing[view.id] || {};
    return Object.keys(t).map((uid) => ({ id: uid, name: t[uid].name }));
  }, [typing, view]);
  const activeKey = view && view.kind !== 'compose' ? `${view.kind === 'room' ? 'room' : 'channel'}:${view.id}` : null;

  if (error) return <div className="lc"><div className="lc__main"><EmptyState icon="bell" title="Chat unavailable">{error}</EmptyState></div></div>;
  if (!boot) return <div className="lc"><div className="lc__main" style={{ alignItems: 'center', justifyContent: 'center' }}><Spinner size={22} /></div></div>;

  return (
    <div className="lc">
      <ChatNav workspaceName={wsName} categories={categories} channels={channels} rooms={rooms}
        previews={previews} unread={unread} presence={presence} rosterMap={rosterMap} me={me}
        activeKey={activeKey} isAdmin={isAdmin}
        onSelectChannel={(c) => openChannel(c)}
        onSelectRoom={(r) => { if (r._peer) onOpenDM(r._peer); else openRoom(r); }}
        onNewConversation={openCompose}
        onCreateChannel={(catId) => setModal({ kind: 'channel', catId })}
        onDeleteChannel={onDeleteChannel} onHideRoom={onHideRoom} onHideChannel={onHideChannel} />

      {/* main */}
      {view && view.kind === 'compose' ? (
        <ComposeView me={me} roster={boot.roster} rosterMap={rosterMap} rooms={rooms}
          previews={previews} channels={channels} initiatives={initiatives}
          onOpenRoom={(r) => openRoom(r)}
          onRoomReady={(room) => { setBoot((b) => ({ ...b, rooms: upsert(b.rooms, room) })); openRoom(room); }}
          onOpenProfile={onOpenProfile} onOpenImage={setLightbox} />
      ) : view ? (
        /* The details rail renders INSIDE ChatArea (its .lc__body row), so the conversation
           header spans the full width and the rail opens BELOW it — not beside it full-height. */
        <ChatArea view={view} messages={messages} me={me} rosterMap={rosterMap} presence={presence}
          isAdmin={isAdmin} typingUsers={typingUsers} e2eeMap={e2eeMap} roster={boot.roster}
          agentSteps={agentSteps}
          channels={channels} initiatives={initiatives} hasMore={hasMore} loadingMore={loadingMore}
          newFromSeq={view.newFromSeq || 0}
          onSend={onSend} onTyping={onTyping} onReact={onReact} onUnreact={onUnreact} onEdit={onEdit}
          onDelete={onDelete} onPin={onPin} onForward={(msg) => setModal({ kind: 'forward', msg })}
          onLoadMore={onLoadMore} onOpenImage={setLightbox} onOpenProfile={onOpenProfile}
          onToggleRail={() => setRailOpen((o) => !o)} railOpen={railOpen} onJumpTo={onJumpTo}
          /* the header ⋯ delete — the SAME per-user handlers the sidebar row menu uses, so the
             two entry points can never diverge in what they actually do */
          onDeleteConversation={(v) => (v.kind === 'room' ? onHideRoom(v.id) : onHideChannel(v.id))}
          onDeleteChannelForEveryone={onDeleteChannel}
          rail={(railOpen || railLeaving) ? (
            <DetailsRail view={view} rosterMap={rosterMap} presence={presence} me={me} isAdmin={isAdmin}
              leaving={railLeaving}
              roster={boot.roster} tick={railTick} width={railW} onResize={setRailW}
              onClose={() => setRailOpen(false)} onJumpTo={onJumpTo} onOpenProfile={onOpenProfile}
              onOpenImage={setLightbox} onChannelUpdated={onChannelUpdated} onRoomUpdated={onRoomUpdated}
              onLeaveRoom={onLeaveRoom} />
          ) : null} />
      ) : (
        <div className="lc__main" style={{ alignItems: 'center', justifyContent: 'center' }}>
          {/* a workspace starts with ZERO channels (nothing is auto-seeded) — prompt an admin
              to create the first one; everyone else can still DM in the meantime */}
          {channels.length === 0 ? (
            <EmptyState icon="inbox" title="No channels yet">
              {isAdmin ? (
                <>
                  Create the first channel to get the team talking.
                  <div style={{ marginTop: 12 }}>
                    <Button variant="accent" icon="plus" onClick={() => setModal({ kind: 'channel' })}>Create a channel</Button>
                  </div>
                </>
              ) : 'An admin hasn’t created any channels yet — you can still start a DM.'}
            </EmptyState>
          ) : (
            <EmptyState icon="inbox" title="No conversation open">Pick a channel or start a DM.</EmptyState>
          )}
        </div>
      )}

      {/* modals */}
      {modal?.kind === 'channel' && (
        <CreateChannelModal roster={boot.roster} categories={categories} me={me}
          onCreate={(f) => onCreateChannel({ ...f, category_id: f.category_id || modal.catId || '' })} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'forward' && (
        <ForwardModal message={modal.msg} roster={boot.roster} channels={channels} me={me} onClose={() => setModal(null)} onForward={onForward} />
      )}

      {/* lightbox */}
      {lightbox && (
        <div className="scrim" style={{ zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="" style={{ maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: 'var(--r)' }} onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}

// ── helpers ──
function presenceMapFrom(users) { const m = {}; (users || []).forEach((u) => { m[u.id] = u.status || 'online'; }); return m; }
function upsert(list, item) { const arr = (list || []).filter((x) => x.id !== item.id); arr.push(item); return arr; }
function mergeMessage(ms, msg, nonce) {
  // replace optimistic temp (by nonce) or an existing copy (by id); else append, keeping seq order
  let replaced = false;
  let out = ms.map((m) => {
    if ((nonce && m.nonce === nonce) || m.id === msg.id) { replaced = true; return msg; }
    return m;
  });
  if (!replaced) out = [...ms, msg];
  out.sort((a, b) => (a.seq || 0) - (b.seq || 0));
  return out;
}
