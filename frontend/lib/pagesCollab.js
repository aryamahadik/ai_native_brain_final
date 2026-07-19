// pagesCollab — live multiplayer provider for the Pages block editor (flag-gated NEXT_PUBLIC_PAGES_COLLAB).
//
// Binds the editor's block ARRAY to a Yjs `Y.Array<Y.Map>` synced through the server-authoritative
// /api/pages/ws room. Wire-compatible with the backend pycrdt Doc (verified round-trip). Each block is a
// Y.Map whose keys are the block's fields; `text` is now a nested **Y.Text** (not a plain string) → concurrent
// edits to the SAME block merge CHARACTER-BY-CHARACTER (a plain string was whole-text last-writer-wins), and
// edits to DIFFERENT blocks still merge perfectly.
//
// It also drives Google-Docs-style REMOTE CURSORS via a Yjs Awareness channel (relative caret positions in
// each block's Y.Text, robust to concurrent edits) transported over a `t:"awareness"` WS frame the server
// relays verbatim to peers.
//
// This module is loaded ONLY via a dynamic import() from PageEditor, and only when the flag is on — so
// when the flag is off, `yjs` is never imported/executed and the editor is byte-identical to today.
//
// Public API: bindPageCollab(pid, { onBlocks, onPresence, onStatus, onAwareness, user }) →
//   { applyLocalBlocks, setCursor, getText, destroy, connected }.

import * as Y from 'yjs';
import { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
const ROOT = 'blocks';                 // MUST match the backend Y root name (pages/collab.py _ROOT)
const REMOTE = { src: 'remote' };      // origin tag for updates received from the server
const LOCAL = { src: 'local' };        // origin tag for local block edits
const CURSOR_INTERVAL = 60;            // ms — throttle outbound cursor frames

function wsUrl(pid) {
  const base = API_BASE.replace(/^http/, 'ws');
  return `${base}/api/pages/ws?page=${encodeURIComponent(pid)}`;
}

// ── base64 <-> Uint8Array (browser-safe, chunked so a big update can't blow the arg limit) ──
function b64encode(u8) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(s);
}
function b64decode(str) {
  const bin = atob(str);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

// clone a JSON-able value so nothing shared with React state is stored inside the Y.Doc
function cloneVal(v) {
  if (v === null || typeof v !== 'object') return v;
  try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
}
function valEq(a, b) {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

// ── the block-diff → Y.Array<Y.Map> reconcile (THE critical correctness path) ──
// Reconciles the LIVE Y.Array to `next` (matched by stable block `id`). It diffs against the live Y
// state, NOT the passed `prev`, so it is IDEMPOTENT — re-running with the same `next` is a no-op (React
// StrictMode double-invokes updaters; a prev→next diff would double-apply and duplicate). All ops run in
// ONE Y transaction tagged LOCAL so the observer knows not to echo it back into React.
// ── the Y.Text minimal-delta (what makes same-block edits merge char-by-char) ──
// Diff old→new by COMMON PREFIX + COMMON SUFFIX, then delete just the changed middle and insert the new
// middle. For ordinary typing this is a 1-char delta at the exact caret, so two clients' concurrent inserts
// interleave instead of one clobbering the whole string. (A whole-string replace would be last-writer-wins.)
function diffStrings(oldStr, newStr) {
  const o = oldStr == null ? '' : String(oldStr);
  const s = newStr == null ? '' : String(newStr);
  const oLen = o.length, sLen = s.length;
  let prefix = 0; const maxPre = Math.min(oLen, sLen);
  while (prefix < maxPre && o.charCodeAt(prefix) === s.charCodeAt(prefix)) prefix += 1;
  let suffix = 0; const maxSuf = Math.min(oLen - prefix, sLen - prefix);
  while (suffix < maxSuf && o.charCodeAt(oLen - 1 - suffix) === s.charCodeAt(sLen - 1 - suffix)) suffix += 1;
  return { prefix, delCount: oLen - prefix - suffix, insStr: s.slice(prefix, sLen - suffix) };
}
// Reconcile a block map's `text` field to `nextStr`. Applies a MINIMAL delta to the existing Y.Text (merge-
// safe). Also handles the field appearing (a non-text block turned into a text block → make a fresh Y.Text)
// and disappearing (text block turned into e.g. a divider → drop the field).
function setYText(ymap, nextStr) {
  const existing = ymap.get('text');
  const isY = existing instanceof Y.Text;
  if (nextStr === undefined) { if (ymap.has('text')) ymap.delete('text'); return; }
  const next = nextStr == null ? '' : String(nextStr);
  if (!isY) { const t = new Y.Text(); if (next) t.insert(0, next); ymap.set('text', t); return; }
  const cur = existing.toString();
  if (cur === next) return;
  const { prefix, delCount, insStr } = diffStrings(cur, next);
  if (delCount > 0) existing.delete(prefix, delCount);
  if (insStr) existing.insert(prefix, insStr);
}
function newMap(block) {
  const m = new Y.Map();
  Object.entries(block).forEach(([k, v]) => {
    if (v === undefined) return;
    if (k === 'text') { const t = new Y.Text(); if (v) t.insert(0, String(v)); m.set('text', t); }  // Y.Text, not a string
    else m.set(k, cloneVal(v));
  });
  return m;
}
function updateMapFields(ymap, block) {
  const keys = new Set();
  ymap.forEach((_v, k) => keys.add(k));
  Object.keys(block).forEach((k) => keys.add(k));
  keys.forEach((k) => {
    if (k === 'id') return;              // id is the identity — never mutated on a matched map
    const nv = block[k];
    if (k === 'text') { setYText(ymap, nv); return; }   // minimal Y.Text delta (never a whole-string clobber)
    if (nv === undefined) {
      if (ymap.has(k)) ymap.delete(k);
    } else if (!valEq(ymap.get(k), nv)) {
      ymap.set(k, cloneVal(nv));
    }
  });
}
function indexOfId(yblocks, id, from) {
  for (let j = from; j < yblocks.length; j++) {
    if (yblocks.get(j).get('id') === id) return j;
  }
  return -1;
}
function reconcile(doc, yblocks, next) {
  const nextIdSet = new Set((next || []).map((b) => b.id));
  doc.transact(() => {
    // 1) delete maps whose id is gone (iterate from the end so indexes stay valid)
    for (let i = yblocks.length - 1; i >= 0; i--) {
      if (!nextIdSet.has(yblocks.get(i).get('id'))) yblocks.delete(i, 1);
    }
    // 2) position-align: update matched fields, MOVE a relocated block (delete+clone — a Y.Map cannot be
    //    re-inserted after deletion), or INSERT a new block
    for (let i = 0; i < next.length; i++) {
      const desired = next[i];
      const cur = i < yblocks.length ? yblocks.get(i) : null;
      const curId = cur ? cur.get('id') : null;
      if (curId === desired.id) { updateMapFields(cur, desired); continue; }
      const found = indexOfId(yblocks, desired.id, i + 1);
      if (found >= 0) { yblocks.delete(found, 1); yblocks.insert(i, [newMap(desired)]); }
      else { yblocks.insert(i, [newMap(desired)]); }
    }
    // 3) trim any stragglers past the end (defensive; step 1+2 normally leave exact length)
    if (yblocks.length > next.length) yblocks.delete(next.length, yblocks.length - next.length);
  }, LOCAL);
}

export function bindPageCollab(pid, { onBlocks, onPresence, onStatus, onAwareness, onMeta, user } = {}) {
  const doc = new Y.Doc();
  const yblocks = doc.getArray(ROOT);
  const awareness = new Awareness(doc);        // Google-Docs-style remote cursors (relative caret positions)
  let ws = null;
  let closedByUser = false;
  let retries = 0;
  let synced = false;
  let pingTimer = null;
  let pongTimer = null;
  let cursorTimer = null;
  let pendingCursor;         // undefined = nothing pending; null/string = a throttled cursor to flush
  let lastCursorSent = 0;
  let myBlock = null;
  let selfConn = null;       // this connection's server-assigned id (from the `ready` frame) — for self-exclusion
  // our OWN awareness user field (name + color) so PEERS can render our labelled caret. The color comes from
  // the server (`ready.you.color` == the same _color_for used for the presence avatars, so a peer's cursor
  // color matches their avatar); the name comes from the server's trusted presence self-entry. An explicit
  // `user` override wins if the caller passed one.
  const myUser = { name: (user && user.name) || '', color: (user && user.color) || '' };
  const pushUser = () => {
    try { awareness.setLocalStateField('user', { name: myUser.name || '', color: myUser.color || 'var(--accent)' }); }
    catch { /* ignore */ }
  };
  pushUser();

  // find a block's live Y.Text by its app id (the cursor layer needs it to build/resolve caret positions)
  const getText = (blockId) => {
    if (!blockId) return null;
    for (let i = 0; i < yblocks.length; i++) {
      const m = yblocks.get(i);
      if (m && m.get('id') === blockId) { const t = m.get('text'); return t instanceof Y.Text ? t : null; }
    }
    return null;
  };

  // The LOCAL caret as a STABLE relative position on a block's Y.Text: capture it (caretRel) while the
  // user types, and after a concurrent REMOTE merge into the same block, resolve it (caretIndex) back to
  // the correct new offset so the caret stays glued to its character (no drift, no data loss).
  const caretRel = (blockId, index) => {
    const yt = getText(blockId);
    if (!yt) return null;
    try { return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(yt, Math.min(index, yt.length))); }
    catch { return null; }
  };
  const caretIndex = (blockId, relJson) => {
    if (!relJson) return null;
    try {
      const abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(relJson), doc);
      return abs ? abs.index : null;
    } catch { return null; }
  };

  const raw = (frame) => {
    try {
      if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(frame)); return true; }
    } catch { /* ignore */ }
    return false;
  };

  // ── outbound doc updates: only LOCAL-origin edits are sent (a REMOTE apply must not echo back) ──
  const onDocUpdate = (update, origin) => {
    if (origin === REMOTE) return;
    raw({ t: 'update', u: b64encode(update) });
  };
  doc.on('update', onDocUpdate);

  // ── remote changes drive React: fire onBlocks ONLY for REMOTE-origin transactions ──
  // (yblocks.toJSON() serializes each block's Y.Text back to a plain string, so React state is unchanged.)
  const onYChange = (_events, txn) => {
    if (txn && txn.origin === REMOTE) {
      try { onBlocks && onBlocks(yblocks.toJSON()); } catch { /* swallow */ }
    }
  };
  yblocks.observeDeep(onYChange);

  // ── awareness (remote cursors) ──
  // BROADCAST: on a LOCAL awareness change, encode the changed clients + send. Skip origin 'remote' so an
  // applied peer update is never echoed back (the server relays it to everyone else already).
  const onAwarenessUpdate = ({ added, updated, removed }, origin) => {
    if (origin === 'remote') return;
    const changed = added.concat(updated, removed);
    if (!changed.length) return;
    try { raw({ t: 'awareness', a: b64encode(encodeAwarenessUpdate(awareness, changed)) }); } catch { /* ignore */ }
  };
  awareness.on('update', onAwarenessUpdate);
  // RENDER: on a change TOUCHING A PEER, hand the caller the OTHER clients' {clientID, user, cursor:{blockId,
  // pos}} where pos is resolved from the stored relative position to an ABSOLUTE char index (null = block-
  // level). Purely-LOCAL caret moves are skipped (no needless React re-render) — the overlay already
  // re-measures existing peer carets when local blocks change (its layoutTick), and a peer's own index
  // refreshes when that peer next moves.
  const emitAwareness = (change) => {
    if (!onAwareness) return;
    if (change) {
      const ids = (change.added || []).concat(change.updated || [], change.removed || []);
      if (ids.length && !ids.some((id) => id !== doc.clientID)) return;   // self-only change → skip
    }
    const out = [];
    try {
      awareness.getStates().forEach((state, clientID) => {
        if (clientID === doc.clientID) return;             // skip self
        const u = (state && state.user) || {};
        const cur = state && state.cursor;
        let resolved = null;
        if (cur && cur.blockId) {
          let absIndex = null;
          if (cur.pos) {
            try {
              const rel = Y.createRelativePositionFromJSON(cur.pos);
              const abs = Y.createAbsolutePositionFromRelativePosition(rel, doc);
              if (abs) absIndex = abs.index;               // null (unresolvable) → fall back to block-level
            } catch { /* ignore */ }
          }
          resolved = { blockId: cur.blockId, pos: absIndex };
        }
        out.push({ clientID, user: { name: u.name || '', color: u.color || 'var(--accent)' }, cursor: resolved });
      });
    } catch { /* ignore */ }
    try { onAwareness(out); } catch { /* ignore */ }
  };
  awareness.on('change', emitAwareness);

  const markSynced = () => {
    if (synced) return;
    synced = true;
    try { onStatus && onStatus(true); } catch { /* swallow */ }
  };

  const handle = (msg) => {
    if (!msg || !msg.t) return;
    if (msg.t === 'pong') { if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; } return; }
    if (msg.t === 'ready') {
      selfConn = msg.conn || null;
      // adopt the server-assigned color for our own cursor (unless the caller passed an explicit one)
      if (msg.you && msg.you.color && !myUser.color) { myUser.color = msg.you.color; pushUser(); }
      return;
    }
    if (msg.t === 'awareness') {
      try { applyAwarenessUpdate(awareness, b64decode(msg.a), 'remote'); } catch { /* ignore */ }
      return;
    }
    if (msg.t === 'meta') {
      // A peer changed page metadata (title/icon/cover/visibility/…) — NOT a Y.Doc field, so it arrives as a
      // plain relayed frame (like awareness/cursor). Hand the patch to the editor to update its local
      // title/icon/cover state. The change is already persisted by the sender via the REST updatePageMeta.
      try { onMeta && onMeta(msg.meta || {}); } catch { /* swallow */ }
      return;
    }
    if (msg.t === 'sync_step1') {
      // the server's state vector → reply with everything the server is MISSING (our offline edits, if
      // any) + our own state vector (so the server sends back what WE are missing — the seed / backfill).
      try {
        const serverSV = b64decode(msg.sv);
        raw({ t: 'update', u: b64encode(Y.encodeStateAsUpdate(doc, serverSV)) });
      } catch { /* ignore malformed sv */ }
      raw({ t: 'sync_step1', sv: b64encode(Y.encodeStateVector(doc)) });
      return;
    }
    if (msg.t === 'update') {
      try { Y.applyUpdate(doc, b64decode(msg.u), REMOTE); } catch { /* ignore */ }
      markSynced();               // the first server update is the seed → collab is now the writer
      return;
    }
    if (msg.t === 'presence') {
      const users = Array.isArray(msg.users) ? msg.users : [];
      // learn our OWN trusted name/color from the server's self entry so peers can label our caret
      if (selfConn) {
        const me = users.find((u) => u && u.conn === selfConn);
        if (me) {
          let changed = false;
          const nm = (me.user && me.user.name) || '';
          if (nm && myUser.name !== nm) { myUser.name = nm; changed = true; }
          if (me.color && !myUser.color) { myUser.color = me.color; changed = true; }
          if (changed) pushUser();
        }
      }
      try { onPresence && onPresence(users, selfConn); } catch { /* swallow */ }
    }
  };

  const startHeartbeat = () => {
    stopHeartbeat();
    pingTimer = setInterval(() => {
      raw({ t: 'ping', ts: Date.now() });
      if (pongTimer) clearTimeout(pongTimer);
      pongTimer = setTimeout(() => { try { ws && ws.close(); } catch { /* ignore */ } }, 10000);
    }, 22000);
  };
  const stopHeartbeat = () => {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
  };

  const scheduleReconnect = () => {
    if (closedByUser) return;
    retries += 1;
    const base = Math.min(1000 * 2 ** retries, 15000);
    const delay = base / 2 + Math.random() * (base / 2);
    setTimeout(() => { if (!closedByUser) connect(); }, delay);
  };

  function connect() {
    if (closedByUser) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    let sock;
    try { sock = new WebSocket(wsUrl(pid)); } catch { scheduleReconnect(); return; }
    ws = sock;
    sock.onopen = () => {
      retries = 0;
      startHeartbeat();
      // re-announce our cursor after a reconnect; the server replies with sync_step1 to drive the sync
      if (myBlock !== undefined) raw({ t: 'cursor', block: myBlock });
      // re-broadcast our FULL local awareness (user + caret) so peers — including any that joined while we
      // were briefly disconnected — rebuild our labelled cursor (the server keeps no awareness doc).
      try { raw({ t: 'awareness', a: b64encode(encodeAwarenessUpdate(awareness, [doc.clientID])) }); } catch { /* ignore */ }
    };
    sock.onmessage = (ev) => { let m = null; try { m = JSON.parse(ev.data); } catch { return; } handle(m); };
    sock.onclose = () => {
      stopHeartbeat();
      synced = false;
      try { onStatus && onStatus(false); } catch { /* swallow */ }
      if (!closedByUser) scheduleReconnect();
    };
    sock.onerror = () => { try { sock.close(); } catch { /* ignore */ } };
  }
  connect();

  // ── public handle ──
  const applyLocalBlocks = (next /* , prev (kept for API symmetry; reconcile uses live Y state) */) => {
    if (!Array.isArray(next)) return;
    try { reconcile(doc, yblocks, next); } catch { /* never break the editor on a diff error */ }
  };

  // Broadcast a page-metadata patch (title/icon/cover/visibility/…) to peers over the existing socket. Meta
  // lives OUTSIDE the Y.Doc (it is page-level, not a block), so it is relayed as a plain frame, not a CRDT
  // update. No-op when the socket isn't open — the REST persist (updatePageMeta) is the source of truth.
  const sendMeta = (patch) => {
    if (!patch || typeof patch !== 'object') return;
    try { raw({ t: 'meta', meta: patch }); } catch { /* ignore */ }
  };

  const flushCursor = () => {
    cursorTimer = null;
    if (pendingCursor === undefined) return;
    const blk = pendingCursor; pendingCursor = undefined;
    myBlock = blk;
    lastCursorSent = Date.now();
    raw({ t: 'cursor', block: blk });
  };
  // the throttled SERVER block-level presence (drives the avatar stack + the "someone is here" block bar)
  const setServerCursor = (blk) => {
    if (blk === myBlock && pendingCursor === undefined) return;   // no change
    const now = Date.now();
    if (now - lastCursorSent >= CURSOR_INTERVAL && !cursorTimer) {
      myBlock = blk; lastCursorSent = now; raw({ t: 'cursor', block: blk });
      return;
    }
    pendingCursor = blk;                                          // throttle: trailing flush
    if (!cursorTimer) cursorTimer = setTimeout(flushCursor, CURSOR_INTERVAL);
  };
  // setCursor(blockId, index): set the EXACT caret via awareness (a relative position in the block's Y.Text,
  // so it stays anchored as other people type) AND keep the coarse server presence for avatars/highlight.
  const setCursor = (blockId, index) => {
    const blk = blockId || null;
    try {
      if (blk && typeof index === 'number' && index >= 0) {
        const ytext = getText(blk);
        if (ytext) {
          const rel = Y.createRelativePositionFromTypeIndex(ytext, Math.min(index, ytext.length));
          awareness.setLocalStateField('cursor', { blockId: blk, pos: Y.relativePositionToJSON(rel) });
        } else {
          awareness.setLocalStateField('cursor', { blockId: blk, pos: null });   // no Y.Text (non-text block)
        }
      } else if (blk) {
        awareness.setLocalStateField('cursor', { blockId: blk, pos: null });
      } else {
        awareness.setLocalStateField('cursor', null);                            // caret left the editor
      }
    } catch { /* ignore */ }
    setServerCursor(blk);
  };

  const destroy = () => {
    closedByUser = true;
    stopHeartbeat();
    if (cursorTimer) { clearTimeout(cursorTimer); cursorTimer = null; }
    // tell peers our caret is gone (this fires onAwarenessUpdate with origin 'local' → broadcasts the removal
    // while the socket is still open, so peers drop our cursor immediately instead of waiting for a timeout)
    try { removeAwarenessStates(awareness, [doc.clientID], 'local'); } catch { /* ignore */ }
    try { awareness.off('update', onAwarenessUpdate); } catch { /* ignore */ }
    try { awareness.off('change', emitAwareness); } catch { /* ignore */ }
    try { doc.off('update', onDocUpdate); } catch { /* ignore */ }
    try { yblocks.unobserveDeep(onYChange); } catch { /* ignore */ }
    try { ws && ws.close(); } catch { /* ignore */ }
    try { awareness.destroy(); } catch { /* ignore */ }
    try { doc.destroy(); } catch { /* ignore */ }
    ws = null;
  };

  return { applyLocalBlocks, sendMeta, setCursor, getText, caretRel, caretIndex, destroy, connected: () => synced };
}

export default bindPageCollab;

// test-only hook (the pure CRDT diff internals) — imported by the collab convergence tests; unused by
// the app, so it tree-shakes out of the production bundle.
export const __internal = { reconcile, newMap, updateMapFields, indexOfId, b64encode, b64decode, diffStrings, setYText };
