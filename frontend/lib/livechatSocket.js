// livechat WebSocket client — live delivery, presence, typing, read sync.
//
// The browser auto-sends the HttpOnly session cookie on the upgrade (same-site localhost), so the
// server authenticates the handshake itself. Features: exponential backoff + jitter reconnect,
// app-level ping/pong heartbeat (browsers can't see protocol pings), an outbox that flushes on
// open, and a tiny event emitter (`on(type, cb)` / `on('*', cb)`). On every (re)connect it emits a
// synthetic `reconnect` event so the page can refetch the open view + unread counts (backfill).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

function wsUrl() {
  const base = API_BASE.replace(/^http/, 'ws');
  return `${base}/api/livechat/ws`;
}

export class LiveChatSocket {
  constructor() {
    this.ws = null;
    this.listeners = new Map();         // type -> Set(cb)
    this.outbox = [];
    this.closedByUser = false;
    this.retries = 0;
    this.pingTimer = null;
    this.pongTimer = null;
    this.connected = false;
  }

  on(type, cb) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(cb);
    return () => this.off(type, cb);
  }

  off(type, cb) {
    const s = this.listeners.get(type);
    if (s) s.delete(cb);
  }

  _emit(type, payload) {
    const s = this.listeners.get(type);
    if (s) s.forEach((cb) => { try { cb(payload); } catch (e) { /* swallow */ } });
    const star = this.listeners.get('*');
    if (star) star.forEach((cb) => { try { cb(type, payload); } catch (e) { /* swallow */ } });
  }

  connect() {
    this.closedByUser = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    let ws;
    try {
      ws = new WebSocket(wsUrl());
    } catch (e) {
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.connected = true;
      this.retries = 0;
      this._startHeartbeat();
      // flush queued frames
      const pending = this.outbox.splice(0);
      pending.forEach((f) => this._raw(f));
      this._emit('open');
      this._emit('reconnect');   // page refetches the open view + unread
    };

    ws.onmessage = (ev) => {
      let msg = null;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || !msg.type) return;
      if (msg.type === 'pong') { this._clearPongTimer(); return; }
      this._emit(msg.type, msg);
    };

    ws.onclose = () => {
      this.connected = false;
      this._stopHeartbeat();
      this._emit('close');
      if (!this.closedByUser) this._scheduleReconnect();
    };

    ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
  }

  _scheduleReconnect() {
    if (this.closedByUser) return;
    this.retries += 1;
    const base = Math.min(1000 * 2 ** this.retries, 15000);
    const delay = base / 2 + Math.random() * (base / 2);   // jitter
    setTimeout(() => { if (!this.closedByUser) this.connect(); }, delay);
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.pingTimer = setInterval(() => {
      this._raw({ type: 'ping', t: Date.now() });
      this._clearPongTimer();
      this.pongTimer = setTimeout(() => {
        // no pong within grace → force a reconnect
        try { this.ws && this.ws.close(); } catch { /* ignore */ }
      }, 10000);
    }, 22000);
  }

  _clearPongTimer() {
    if (this.pongTimer) { clearTimeout(this.pongTimer); this.pongTimer = null; }
  }

  _stopHeartbeat() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    this._clearPongTimer();
  }

  _raw(frame) {
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(frame));
        return true;
      }
    } catch { /* ignore */ }
    return false;
  }

  send(frame) {
    if (!this._raw(frame)) this.outbox.push(frame);
  }

  // ── convenience senders ──
  typing(scope, parent_id) { this.send({ type: 'typing', scope, parent_id }); }
  presence(status) { this.send({ type: 'presence', status }); }
  readUpTo(scope, parent_id, last_seq) { this.send({ type: 'read', scope, parent_id, last_seq }); }

  close() {
    this.closedByUser = true;
    this._stopHeartbeat();
    try { this.ws && this.ws.close(); } catch { /* ignore */ }
    this.ws = null;
    this.connected = false;
  }
}

export function createLiveChatSocket() {
  return new LiveChatSocket();
}

export default createLiveChatSocket;
