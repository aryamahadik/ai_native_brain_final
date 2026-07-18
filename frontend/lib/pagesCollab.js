// pagesCollab — live multiplayer provider for the Pages block editor (flag-gated NEXT_PUBLIC_PAGES_COLLAB).
//
// Binds the editor's block ARRAY to a Yjs `Y.Array<Y.Map>` synced through the server-authoritative
// /api/pages/ws room. Wire-compatible with the backend pycrdt Doc (verified round-trip). Phase 1:
// each block is a Y.Map whose keys are the block's fields; `text` is a plain-string field → concurrent
// edits to DIFFERENT blocks merge perfectly, concurrent edits to the SAME block are whole-text LWW.
//
// This module is loaded ONLY via a dynamic import() from PageEditor, and only when the flag is on — so
// when the flag is off, `yjs` is never imported/executed and the editor is byte-identical to today.
//
// Public API: bindPageCollab(pid, { onBlocks, onPresence, onStatus }) → { applyLocalBlocks, setCursor,
//   destroy, connected }.

import * as Y from 'yjs';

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
function newMap(block) {
  const m = new Y.Map();
  Object.entries(block).forEach(([k, v]) => { if (v !== undefined) m.set(k, cloneVal(v)); });
  return m;
}
function updateMapFields(ymap, block) {
  const keys = new Set();
  ymap.forEach((_v, k) => keys.add(k));
  Object.keys(block).forEach((k) => keys.add(k));
  keys.forEach((k) => {
    if (k === 'id') return;              // id is the identity — never mutated on a matched map
    const nv = block[k];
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

export function bindPageCollab(pid, { onBlocks, onPresence, onStatus } = {}) {
  const doc = new Y.Doc();
  const yblocks = doc.getArray(ROOT);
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
  const onYChange = (_events, txn) => {
    if (txn && txn.origin === REMOTE) {
      try { onBlocks && onBlocks(yblocks.toJSON()); } catch { /* swallow */ }
    }
  };
  yblocks.observeDeep(onYChange);

  const markSynced = () => {
    if (synced) return;
    synced = true;
    try { onStatus && onStatus(true); } catch { /* swallow */ }
  };

  const handle = (msg) => {
    if (!msg || !msg.t) return;
    if (msg.t === 'pong') { if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; } return; }
    if (msg.t === 'ready') { selfConn = msg.conn || null; return; }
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
      try { onPresence && onPresence(Array.isArray(msg.users) ? msg.users : [], selfConn); } catch { /* swallow */ }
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

  const flushCursor = () => {
    cursorTimer = null;
    if (pendingCursor === undefined) return;
    const blk = pendingCursor; pendingCursor = undefined;
    myBlock = blk;
    lastCursorSent = Date.now();
    raw({ t: 'cursor', block: blk });
  };
  const setCursor = (blockId) => {
    const blk = blockId || null;
    if (blk === myBlock && pendingCursor === undefined) return;   // no change
    const now = Date.now();
    if (now - lastCursorSent >= CURSOR_INTERVAL && !cursorTimer) {
      myBlock = blk; lastCursorSent = now; raw({ t: 'cursor', block: blk });
      return;
    }
    pendingCursor = blk;                                          // throttle: trailing flush
    if (!cursorTimer) cursorTimer = setTimeout(flushCursor, CURSOR_INTERVAL);
  };

  const destroy = () => {
    closedByUser = true;
    stopHeartbeat();
    if (cursorTimer) { clearTimeout(cursorTimer); cursorTimer = null; }
    try { doc.off('update', onDocUpdate); } catch { /* ignore */ }
    try { yblocks.unobserveDeep(onYChange); } catch { /* ignore */ }
    try { ws && ws.close(); } catch { /* ignore */ }
    try { doc.destroy(); } catch { /* ignore */ }
    ws = null;
  };

  return { applyLocalBlocks, setCursor, destroy, connected: () => synced };
}

export default bindPageCollab;

// test-only hook (the pure CRDT diff internals) — imported by the collab convergence tests; unused by
// the app, so it tree-shakes out of the production bundle.
export const __internal = { reconcile, newMap, updateMapFields, indexOfId, b64encode, b64decode };
