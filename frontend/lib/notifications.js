// Central notification dispatcher — the ONE place every alert flows through, so the user's
// presence status (Do Not Disturb / Away / In a call / …) and their per-type notification settings
// are always honored. Delivers up to three ways: an in-app toast (lib/notify), a browser desktop
// Notification (when enabled + the tab is backgrounded), and a soft sound — each gated by settings.
//
// Status policy (from lib/presence): online=all · away=mentions&DMs · in_call=urgent only ·
// dnd=nothing · invisible=all (you just appear offline). DND therefore suppresses EVERYTHING.

import { toast } from './notify';
import { notifyPolicy } from './presence';

const PREFS_KEY = 'atmos_notif_prefs';

// what each pref toggles + which notification "class" it belongs to
export const NOTIF_SETTINGS = [
  { id: 'desktop', label: 'Desktop notifications', help: 'Show system notifications when Atmosphor is in the background.', kind: 'channel' },
  { id: 'sound', label: 'Notification sound', help: 'Play a soft chime for new alerts.', kind: 'channel' },
  { id: 'mentions', label: '@mentions & replies', help: 'When someone @mentions you or replies to you.', kind: 'event' },
  { id: 'dms', label: 'Direct & group messages', help: 'New DMs and group-chat messages.', kind: 'event' },
  { id: 'all_messages', label: 'All channel messages', help: 'Every message in channels you can see (noisy).', kind: 'event' },
  { id: 'meetings', label: 'Meetings & calls', help: 'A meeting or call you are invited to is starting.', kind: 'event' },
  { id: 'investigation_done', label: 'Investigation finished', help: 'An AI investigation you started has completed.', kind: 'event' },
  { id: 'scrape_done', label: 'Web scrape finished', help: 'A web scrape you started has finished.', kind: 'event' },
  { id: 'sync_status', label: 'Integration syncs', help: 'An integration finished (or failed) a sync.', kind: 'event' },
  { id: 'weekly_digest', label: 'Weekly digest', help: 'A weekly summary of what changed.', kind: 'event' },
];

const DEFAULTS = {
  desktop: false, sound: true,
  mentions: true, dms: true, all_messages: false, meetings: true,
  investigation_done: true, scrape_done: true, sync_status: true, weekly_digest: true,
};

// kind → the pref that toggles it
const KIND_PREF = {
  mention: 'mentions', dm: 'dms', message: 'all_messages', meeting: 'meetings',
  investigation_done: 'investigation_done', scrape_done: 'scrape_done',
  sync_status: 'sync_status', weekly_digest: 'weekly_digest',
};
const MENTION_CLASS = new Set(['mention', 'dm']);
const URGENT_KINDS = new Set(['meeting']);

export function getNotifPrefs() {
  if (typeof window === 'undefined') return { ...DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { ...DEFAULTS, ...raw };
  } catch { return { ...DEFAULTS }; }
}

export function setNotifPref(id, value) {
  if (typeof window === 'undefined') return;
  const next = { ...getNotifPrefs(), [id]: value };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('atmos-notif-prefs-change', { detail: next }));
  return next;
}

export function onNotifPrefs(cb) {
  if (typeof window === 'undefined') return () => {};
  const h = (e) => cb((e && e.detail) || getNotifPrefs());
  window.addEventListener('atmos-notif-prefs-change', h);
  return () => window.removeEventListener('atmos-notif-prefs-change', h);
}

export function desktopPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export async function requestDesktopPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

// is a notification of this kind allowed RIGHT NOW (status policy + per-type pref)?
export function shouldNotify(kind, { urgent = false } = {}) {
  const prefs = getNotifPrefs();
  const prefKey = KIND_PREF[kind] || kind;
  if (prefs[prefKey] === false) return false;            // this type is turned off
  const policy = notifyPolicy();                          // from the current presence status
  const isUrgent = urgent || URGENT_KINDS.has(kind);
  const isMention = MENTION_CLASS.has(kind);
  if (policy === 'none') return false;                    // Do Not Disturb → nothing
  if (policy === 'urgent') return isUrgent;               // In a call → urgent only
  if (policy === 'mentions') return isMention || isUrgent; // Away → mentions/DMs (+urgent) only
  return true;                                            // online / invisible → all enabled types
}

// ── sound (synthesized — no audio asset needed) ──
let _actx = null;
function playPing() {
  if (typeof window === 'undefined') return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    _actx = _actx || new AC();
    if (_actx.state === 'suspended') _actx.resume();
    const now = _actx.currentTime;
    const gain = _actx.createGain();
    gain.connect(_actx.destination);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
    [880, 1320].forEach((freq, i) => {
      const o = _actx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq, now + i * 0.08);
      o.connect(gain);
      o.start(now + i * 0.08);
      o.stop(now + 0.42);
    });
  } catch { /* autoplay blocked — best effort */ }
}

const TOAST_TYPE = { mention: 'info', dm: 'info', meeting: 'warning' };

// The single entrypoint. opts: { kind, title, body, urgent, onClick }
export function notify(opts = {}) {
  const { kind = 'message', title = '', body = '', urgent = false, onClick } = opts;
  if (!shouldNotify(kind, { urgent })) return false;
  const prefs = getNotifPrefs();

  // 1) in-app toast (the always-on, in-tab signal)
  toast(title + (body ? ` — ${body}` : ''), { type: TOAST_TYPE[kind] || 'info', duration: 5200 });

  // 2) desktop notification when the tab is backgrounded + the user enabled it
  if (prefs.desktop && desktopPermission() === 'granted'
      && typeof document !== 'undefined' && document.hidden) {
    try {
      const n = new Notification(title || 'Atmosphor', { body, tag: opts.tag, icon: '/favicon.ico' });
      if (onClick) n.onclick = () => { try { window.focus(); } catch { /* ignore */ } onClick(); n.close(); };
    } catch { /* ignore */ }
  }

  // 3) sound
  if (prefs.sound) playPing();
  return true;
}

export default notify;
