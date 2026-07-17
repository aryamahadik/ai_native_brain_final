'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import ChatThreadPanel from './ChatThreadPanel';
import ChatView from './ChatView';
import ScrapeDock from './ScrapeDock';
import { listThreads, createThread, getThreadMessages, addMessage, deleteThread, deleteMessages, renameThread } from '@/lib/chatThreadsApi';
import { streamChat } from '@/lib/chatComplete';
import { runInvestigation } from '@/lib/investigateStream';
import { listProducts } from '@/lib/productsApi';
import { createInitiative } from '@/lib/initiativesApi';
import { toast } from '@/lib/notify';
import { DEFAULT_MODEL } from '@/lib/chatModels';
import { fetchModelMeta, fetchTokenMeter } from '@/lib/chatMeta';
import { Thinking } from '@/components/atmos-ui';

// Chat shell: threads + messages persist to ArcadeDB; answers stream from an
// NVIDIA-hosted open model picked in the UI (GPT-OSS 120B · Kimi K2.6 · GLM 5.1),
// showing the model's live reasoning ("thinking") then the reply. No Anthropic /
// paid API. Local React state mirrors the DB and falls back to in-memory if offline.

let _seq = 0;
const uid = (p) => `${p}-${++_seq}-${Math.random().toString(36).slice(2, 7)}`;

function titleFrom(text) {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  if (!t) return 'New chat';
  return t.length > 42 ? `${t.slice(0, 42).trimEnd()}…` : t;
}

const HISTORY_TURNS = 20; // how much prior conversation to send the model
const ATT_TEXT_CAP = 120000; // per-file extracted-text cap when persisting/re-sending (keeps context sane)

// The extracted text of any files attached to a message, formatted as the model-facing FILE block(s).
// Works in-session (m._attachments holds the full payload) AND after a reload (the text is persisted
// into m.attachments[].text). This is what makes an attached file READABLE on every follow-up turn —
// the file stays in the conversation context (like Claude), instead of only existing on the upload turn.
function msgFileBlock(m) {
  if (!m) return '';
  const src = (Array.isArray(m._attachments) && m._attachments.length)
    ? m._attachments
    : (Array.isArray(m.attachments) ? m.attachments.filter((a) => a && a.text) : []);
  if (!src || !src.length) return '';
  return src
    .map((a) => `===== ATTACHED FILE: ${a.name} =====\n${(a.text || '').slice(0, ATT_TEXT_CAP)}\n===== END FILE: ${a.name} =====`)
    .join('\n\n');
}

// NO client-side routing heuristic. The frontend does NOT guess the lane from keywords — every plain
// turn is sent to the SERVER's pure-LLM router (streamChat), which UNDERSTANDS the message in context
// and decides chat / lookup / investigation / web / scrape. When it decides investigation, the backend
// fires the product-picker prompt itself; when it decides scrape, the backend runs the guided scrape
// flow. The only direct-investigation trigger here is the explicit "Investigation" lane button.

// Merge a streamed investigation event into a message's stages array (stage upsert + progress).
function applyEvent(stages, evt) {
  const arr = stages ? [...stages] : [];
  if (evt.type === 'stage') {
    const i = arr.findIndex((s) => s.stage === evt.stage);
    if (i >= 0) arr[i] = { ...arr[i], ...evt }; else arr.push(evt);
  } else if (evt.type === 'progress') {
    const i = arr.findIndex((s) => s.stage === evt.stage);
    if (i >= 0) arr[i] = { ...arr[i], done: evt.done, total: evt.total };
  }
  return arr;
}

export default function ChatWorkspace({ theme, onToggleTheme, user = null, onNavigate = null }) {
  const [threads, setThreads] = useState([]); // [{ id, title, messages: [{id, role, text, reasoning?, streaming?, error?}] }]
  const [activeId, setActiveId] = useState(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  // The right-hand CONTEXT rail (CONNECTED SOURCES / provenance). COLLAPSED BY DEFAULT (Claude-style)
  // so the conversation is a clean centered column, not squeezed to the left; the reopen affordance
  // (top-right) shows it on demand. `.chat.rail-collapsed .split__rail` (views.css) hides it and the
  // `.chat` root reflows the flex row so the conversation centers in the full width.
  const [railCollapsed, setRailCollapsed] = useState(true);
  const [loadingId, setLoadingId] = useState(null);
  const [model, setModel] = useState(DEFAULT_MODEL);
  // Chat-bar thinking controls, per the SELECTED model's capability. null ⇒ use that model's default
  // (so an un-customized turn is byte-identical to before). Persisted across reloads (with `model`).
  const [thinking, setThinking] = useState(null);   // null | true | false
  const [effort, setEffort] = useState(null);        // null | 'low' | 'medium' | 'high'
  // `restored` is STATE (not a ref) on purpose: the persist effect must SKIP its first run after the
  // restore effect, else it writes the still-default state and clobbers the saved value. A ref flips
  // synchronously (persist would see it true with stale state); a state flag only flips on the NEXT
  // render — after the restored model/thinking have been applied — so persist never clobbers.
  const [restored, setRestored] = useState(false);
  // PER-THREAD busy: a turn streaming in thread A must NOT freeze thread B (its stop button, model
  // picker, send). Each running thread is tracked by id, so only the thread you're VIEWING reflects
  // its own running state — other threads stay fully usable, and turns can run concurrently.
  const [busyMap, setBusyMap] = useState({}); // { [threadId]: true } while that thread is streaming
  const loadedRef = useRef(new Set());
  const creatingRef = useRef(false);
  const inflightRef = useRef(new Map());   // threadId → { ctrl, mid }; the STOP button aborts the viewed thread's
  const [modelMeta, setModelMeta] = useState(null);   // { models:[{id,context,reserve}], tokenizer }
  const [meter, setMeter] = useState(null);           // live context-window token meter
  const [turnSeq, setTurnSeq] = useState(0);          // bumps when a turn finishes → recompute the meter
  const [feedback, setFeedback] = useState({});       // msgId → 'up' | 'down' (UI-only thumbs for now)
  const handleFeedback = useCallback((mid, v) => setFeedback((f) => ({ ...f, [mid]: v })), []);

  // Model meta (context lengths + the per-model THINKING capability that drives the picker's toggle and
  // effort levels). RETRIED: this used to be a single `fetchModelMeta().then(d => d && setModelMeta(d))`
  // — one shot, and `fetchModelMeta` swallows every failure into null — so a single miss left the picker
  // permanently capability-less (no thinking toggle, no effort levels). That miss is not hypothetical in
  // dev: server.py runs with reload=True watching the whole repo, so ANY save bounces the backend and the
  // in-flight request dies (the §0d reload race). A few backed-off retries make the picker self-heal;
  // FALLBACK_THINKING keeps it fully usable in the meantime.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (let i = 0; i < 5 && !cancelled; i++) {
        const d = await fetchModelMeta();
        if (d) { if (!cancelled) setModelMeta(d); return; }
        await new Promise((r) => setTimeout(r, 500 * (i + 1)));   // 0.5s → 2.5s, then give up (fallback covers it)
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Restore the user's last model + thinking choice on mount (so leaving Chat for another section and
  // coming back — which REMOUNTS this component — keeps the selection; it must NOT reset to GPT-OSS).
  // Done in an effect (not a lazy initializer) to avoid an SSR/hydration mismatch.
  useEffect(() => {
    try {
      const m = localStorage.getItem('atmos_chat_model'); if (m) setModel(m);
      const t = localStorage.getItem('atmos_chat_thinking'); if (t === 'true' || t === 'false') setThinking(t === 'true');
      const e = localStorage.getItem('atmos_chat_effort'); if (e) setEffort(e);
    } catch { /* localStorage unavailable — fall back to defaults */ }
    setRestored(true);
  }, []);
  // Persist on change — but ONLY after restore has been APPLIED (`restored` is state, so this skips its
  // first run while the values are still the mount defaults, never clobbering the saved selection).
  useEffect(() => {
    if (!restored) return;
    try {
      localStorage.setItem('atmos_chat_model', model);
      if (thinking === null) localStorage.removeItem('atmos_chat_thinking'); else localStorage.setItem('atmos_chat_thinking', String(thinking));
      if (effort == null) localStorage.removeItem('atmos_chat_effort'); else localStorage.setItem('atmos_chat_effort', effort);
    } catch { /* ignore */ }
  }, [restored, model, thinking, effort]);

  // Switching model resets the thinking choice to that model's default (null) — so a stale level
  // isn't carried to a model that doesn't support it; the user can then re-tune for the new model.
  const changeModel = useCallback((id) => { setModel(id); setThinking(null); setEffort(null); }, []);

  // LIVE token meter — recompute on model change, thread switch, or a finished turn (NOT per stream
  // delta). Uses the server's Mistral tokenizer over the active thread's messages.
  useEffect(() => {
    const active = threads.find((t) => t.id === activeId);
    const msgs = (active?.messages || [])
      .filter((m) => (m.text && m.text.trim()) || m.role === 'user')
      .map((m) => ({ role: m.role, content: m.text || '' }));
    let alive = true;
    fetchTokenMeter(msgs, model, activeId).then((d) => { if (alive && d) setMeter(d); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, activeId, turnSeq]);

  // Load the thread list on mount. RESILIENT: if the backend is momentarily unreachable (e.g. a
  // hard reload / Ctrl+Shift+R that lands while uvicorn is restarting), listThreads() returns null —
  // we keep the current sidebar and retry rather than wiping it to empty. The threads live in
  // ArcadeDB and are reconstructed server-side from messages, so they are never actually lost.
  useEffect(() => {
    let alive = true;
    let timer = null;
    const load = async () => {
      const rows = await listThreads();
      if (!alive) return;
      if (rows === null) { timer = setTimeout(load, 1500); return; }  // transient failure → retry, don't clobber
      setThreads((prev) => {
        const byId = new Map(prev.map((t) => [t.id, t]));            // preserve any already-loaded messages
        return rows.map((t) => byId.get(t.id) || { id: t.id, title: t.title || 'New chat', messages: [] });
      });
    };
    load();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, []);

  const active = threads.find((t) => t.id === activeId) || null;
  // the VIEWED thread's busy state (the only one the composer should reflect)
  const activeBusy = !!(activeId && busyMap[activeId]);

  const handleNew = useCallback(() => setActiveId(null), []);

  const handleSelect = useCallback(async (id) => {
    setActiveId(id);
    if (loadedRef.current.has(id)) return;
    loadedRef.current.add(id);
    setLoadingId(id);
    const rows = await getThreadMessages(id);
    const msgs = rows.map((m, i) => {
      // dbId = the ArcadeDB row id (so edit/regenerate can delete the superseded rows precisely)
      let atts = m.attachments;
      if (typeof atts === 'string' && atts) { try { atts = JSON.parse(atts); } catch { atts = null; } }
      const base = { id: m.id || `m-${id}-${i}`, dbId: m.id, role: m.role === 'assistant' ? 'assistant' : 'user', text: m.text || '',
                     ...(Array.isArray(atts) && atts.length ? { attachments: atts } : {}) };
      // re-render a persisted investigation (timeline + cited answer) from its stored payload
      let inv = m.investigation;
      if (typeof inv === 'string' && inv) { try { inv = JSON.parse(inv); } catch { inv = null; } }
      // an investigation with stages but no result (a cut-off/contended run) still restores as an
      // investigation — the timeline shows, and ChatView falls back to the message text for the answer.
      if (inv && (inv.result || (inv.stages || []).length)) return { ...base, kind: 'investigation', stages: inv.stages || [], result: inv.result || null };
      // restore a chat turn's thinking (route decision + reasoning + lookup operation timeline) so the dropdown is preserved
      if (inv && (inv.reasoning || inv.routeThought || inv.lookupSteps || inv.flow || inv.widgets || inv.elicit || inv.citations || inv.trackingMetric || inv.modelUsed || inv.isCodeTurn)) {
        return { ...base, reasoning: inv.reasoning || '', routeThought: inv.routeThought || '',
                 lookupSteps: inv.lookupSteps || undefined, thinkMs: inv.thinkMs,
                 flow: inv.flow || undefined,                        // restore the interleaved think/step flow
                 widgets: inv.widgets || undefined, elicit: inv.elicit || undefined,
                 citations: inv.citations || undefined,
                 trackingMetric: inv.trackingMetric || undefined,      // restore the in-loop deep_investigate metric
                 modelUsed: inv.modelUsed || undefined,                // restore fallback-model attribution note
                 isCodeTurn: inv.isCodeTurn || undefined,             // restore the code-turn label flag
                 willRunTools: inv.willRunTools || inv.ranTools || undefined };  // restore the tool-work latch (settled turns render identically)
      }
      return base;
    });
    setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, messages: msgs } : t)));
    setLoadingId((cur) => (cur === id ? null : cur));
  }, []);

  // ── persist & restore the open thread across section switches ──────────────────────────────────────
  // Leaving the Chat section unmounts this workspace; returning should reopen the SAME thread (not drop to
  // a new-chat page). Save the open thread id, and once threads load, reopen it if it's still present (the
  // thread list is workspace-scoped via the session cookie, so a stale id from elsewhere just won't match).
  useEffect(() => {
    try { if (activeId) localStorage.setItem('atmos_chat_active', activeId); } catch { /* ignore */ }
  }, [activeId]);

  const didRestoreRef = useRef(false);
  useEffect(() => {
    if (didRestoreRef.current || activeId || threads.length === 0) return;
    didRestoreRef.current = true;                 // restore at most ONCE per mount (don't fight a new chat)
    let saved = null;
    try { saved = localStorage.getItem('atmos_chat_active'); } catch { /* ignore */ }
    if (saved && threads.some((t) => t.id === saved)) handleSelect(saved);
  }, [threads, activeId, handleSelect]);

  const handleDelete = useCallback((id) => {
    deleteThread(id);
    loadedRef.current.delete(id);
    setThreads((prev) => prev.filter((t) => t.id !== id));
    setActiveId((cur) => (cur === id ? null : cur));
  }, []);

  const handleRename = useCallback((id, title) => {
    const clean = (title || '').trim();
    if (!clean) return;
    setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, title: clean } : t)));
    renameThread(id, clean);
  }, []);

  // patch one message inside one thread
  const patchMsg = useCallback((tid, mid, fn) => {
    setThreads((prev) => prev.map((t) => (t.id !== tid ? t : {
      ...t, messages: t.messages.map((m) => (m.id !== mid ? m : fn(m))),
    })));
  }, []);

  // a thread's turn ended (finished or stopped): drop it from the inflight map + the busy set so its
  // composer returns to normal — WITHOUT touching any other thread that may still be streaming.
  const endTurn = useCallback((tid) => {
    inflightRef.current.delete(tid);
    setBusyMap((m) => { if (!(tid in m)) return m; const n = { ...m }; delete n[tid]; return n; });
  }, []);

  // STOP button — abort the VIEWED thread's in-flight request (like GPT/Claude). The stream client
  // returns quietly on abort; we finalize that thread's streaming message (keeps whatever was
  // generated so far) and clear only that thread's busy — other running threads are untouched.
  const handleStop = useCallback(() => {
    const tid = activeId;
    if (!tid) return;
    const inf = inflightRef.current.get(tid);
    if (inf?.ctrl) { try { inf.ctrl.abort(); } catch { /* noop */ } }
    if (inf?.mid) patchMsg(tid, inf.mid, (m) => ({ ...m, streaming: false }));
    endTurn(tid);
    setTurnSeq((s) => s + 1);
  }, [activeId, patchMsg, endTurn]);

  const handleSend = useCallback(async (text, deep = false, attachments = [], priorOverride = null, forceLane = null, opts = {}) => {
    const bodyText = (text || '').trim();
    const atts = Array.isArray(attachments) ? attachments.filter((a) => a && a.text) : [];
    if (!bodyText && atts.length === 0) return;
    // a thread can't run two turns at once — but OTHER threads stay free (per-thread, not global)
    if (activeId && inflightRef.current.has(activeId)) return;
    // The ONLY thing that takes the direct investigation path from the client is the explicit
    // "Investigation" lane button. Every other turn (a plain typed question — including a causal
    // "why…") goes to the SERVER's pure-LLM router via streamChat; the router understands the query
    // and, when it decides this is an investigation, the backend fires the product-picker prompt. No
    // client-side keyword guessing. (deep research / an attached file go to chat as before.)
    const investigate = forceLane === 'investigation';

    // PRODUCT-SCOPED INVESTIGATION: an investigation about to run (whether the heuristic matched or the
    // "Investigation" lane button was used) FIRST asks the PM which product it's for — UNLESS a product
    // is already chosen (opts.productId, set when re-entering after a pick) or the workspace has no
    // products. We render a tappable product elicit and STOP; tapping a card re-enters here with
    // opts.productId + opts.investigateQuery set, which skips this gate and runs the deep investigation.
    // (The server router's own escalation path asks the same question — see /api/chat/complete.)
    let askProduct = null;
    if (investigate && !opts.productId) {
      let prods = [];
      try { prods = await listProducts(); } catch { prods = []; }
      const options = (prods || []).map((p) => ({ label: p.name || 'Untitled product', value: p.id })).filter((o) => o.value);
      if (options.length) {
        askProduct = {
          id: uid('elic'),
          kind: 'investigation_product',
          query: bodyText,                       // the original investigation question (run on the pick)
          questions: [{ id: 'product', header: 'Product',
            prompt: 'Which product should I run this investigation for?', options }],
        };
      }
    }

    // The model-facing content carries the extracted file text; the DISPLAYED user text stays clean
    // (just what they typed) and the file shows as a chip (userMsg.attachments).
    // attMeta is the chip (name/chars/tokens) AND now carries the extracted `text` so the file is
    // PERSISTED with the message — it survives a reload and stays readable on every follow-up turn
    // (was in-memory only, which is why follow-ups lost the file and the model said "I can't read it").
    const attMeta = atts.map((a) => ({ name: a.name, chars: a.chars || (a.text || '').length, tokens: a.tokens, text: (a.text || '').slice(0, ATT_TEXT_CAP) }));
    const fileBlock = atts
      .map((a) => `===== ATTACHED FILE: ${a.name} =====\n${a.text}\n===== END FILE: ${a.name} =====`)
      .join('\n\n');
    const modelContent = bodyText
      ? (fileBlock ? `${bodyText}\n\n${fileBlock}` : bodyText)
      : `Please review the attached file(s).\n\n${fileBlock}`;

    // attMeta (name/chars/tokens) is what shows as the chip + persists; `_attachments` keeps the FULL
    // payload (incl. the extracted text) in memory so an EDIT can re-send the same files intact —
    // without re-uploading. Not persisted (the text isn't stored on the DB message).
    const userMsg = { id: uid('m'), role: 'user', text: bodyText,
                      attachments: attMeta.length ? attMeta : undefined,
                      _attachments: atts.length ? atts : undefined };
    const aMsg = askProduct
      ? { id: uid('a'), role: 'assistant', text: '', reasoning: '', widgets: [], elicit: askProduct, streaming: false }
      : investigate
        ? { id: uid('a'), role: 'assistant', kind: 'investigation', stages: [], result: null, streaming: true, startedAt: Date.now() }
        : { id: uid('a'), role: 'assistant', text: '', reasoning: '', widgets: [], elicit: null, streaming: true };

    // conversation history (prior turns + this user turn) — only the chat path sends it.
    // Investigation turns become a short marker (the backend injects the full prior investigation
    // — answer + steps + numbers — into the context, so we don't duplicate its long answer here).
    // priorOverride lets edit/regenerate pass the TRUNCATED history (the closure's `active` is stale
    // right after the in-memory truncation), so the model never sees the superseded turn.
    const prior = (priorOverride || active?.messages || []).slice(-HISTORY_TURNS)
      .filter((m) => !m.streaming && (m.text || m.kind === 'investigation' || msgFileBlock(m)))
      .map((m) => {
        if (m.kind === 'investigation') {
          return { role: m.role, content: '[An investigation was run here — its full findings, steps, and numbers are provided in the PRIOR INVESTIGATION context.]' };
        }
        // re-attach any file(s) this turn carried so the model can still READ them on follow-ups
        const fb = msgFileBlock(m);
        return { role: m.role, content: fb ? `${m.text || 'Please review the attached file(s).'}\n\n${fb}` : m.text };
      });
    const history = [...prior, { role: 'user', content: modelContent }];

    // resolve the thread, drop in the user message + a streaming assistant placeholder
    let tid = activeId;
    if (tid && threads.some((t) => t.id === tid)) {
      setThreads((prev) => prev.map((t) => (t.id === tid ? { ...t, messages: [...t.messages, userMsg, aMsg] } : t)));
    } else {
      if (creatingRef.current) return;
      creatingRef.current = true;
      // OPTIMISTIC NEW THREAD: mint the id locally and show the thread + messages + DOCK the composer
      // + FIRE the query IMMEDIATELY. Do NOT await the server round-trip — createThread runs an LLM
      // (AI thread-naming) that can take several seconds, which used to leave the composer stuck in
      // the centre and the query unfired. The server thread is created with this SAME id in the
      // background; its AI title is patched in when it returns. Persistence (addMessage) uses this id.
      tid = uid('t');
      loadedRef.current.add(tid);
      setThreads((prev) => [{ id: tid, title: titleFrom(bodyText), messages: [userMsg, aMsg] }, ...prev]);
      setActiveId(tid);
      createThread(titleFrom(bodyText), tid)
        .then((server) => { if (server?.title) setThreads((prev) => prev.map((t) => (t.id === tid ? { ...t, title: server.title } : t))); })
        .catch(() => { /* durability: the thread is reconstructed from its messages server-side anyway */ })
        .finally(() => { creatingRef.current = false; });
    }

    // PRODUCT ELICIT — no model call, no streaming: persist the user turn + the elicit-bearing assistant
    // message (so the product question survives a reload) and STOP. The deep investigation launches when
    // the user taps a product (onInvestigateProduct → handleSend with opts.productId set).
    if (askProduct) {
      const ures = await addMessage(tid, 'user', bodyText, null, attMeta.length ? attMeta : null);
      if (ures?.id) patchMsg(tid, userMsg.id, (m) => ({ ...m, dbId: ures.id }));
      const ares = await addMessage(tid, 'assistant', '', { elicit: askProduct });
      if (ares?.id) patchMsg(tid, aMsg.id, (m) => ({ ...m, dbId: ares.id }));
      return;
    }

    // STOP-button plumbing: one AbortController for this turn; the signal is passed to every stream
    // call so the STOP button can abort the in-flight request.
    const ctrl = new AbortController();
    inflightRef.current.set(tid, { ctrl, mid: aMsg.id });
    const signal = ctrl.signal;
    setBusyMap((m) => ({ ...m, [tid]: true }));

    // INVESTIGATION path — the backend (/api/investigate) persists BOTH the user and assistant
    // turns itself, so we must NOT addMessage here (double-persist). Stream the live RJR timeline.
    if (investigate) {
      // remember which product this investigation was scoped to, so "Generate initiative" can bind it
      if (opts.productId) patchMsg(tid, aMsg.id, (m) => ({ ...m, productId: opts.productId }));
      await runInvestigation({
        // a product-scoped launch runs on the ORIGINAL question (opts.investigateQuery) while the user
        // bubble shows the product NAME (bodyText) — persisted server-side as display_text.
        query: opts.investigateQuery || bodyText,
        threadId: tid,
        // A selected Investigation lane must always run R0→R11. Leaving this
        // null let the inner read router turn descriptive prompts into lookups.
        forceRoute: opts.forceRoute || 'investigation',
        productId: opts.productId || null,
        displayText: opts.productId ? bodyText : null,
        signal,
        onEvent: (evt) => {
          if (evt.type === 'stage' || evt.type === 'progress') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, stages: applyEvent(m.stages, evt) }));
          } else if (evt.type === 'answer_ready' || evt.type === 'final') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, result: evt.result }));
          } else if (evt.type === 'metric_derived') {   // the North-Star tracking-metric card, live
            patchMsg(tid, aMsg.id, (m) => ({ ...m, result: { ...(m.result || {}), tracking_metric: evt.metric } }));
          } else if (evt.type === 'error') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, error: evt.message }));
          }
        },
        onError: (msg) => patchMsg(tid, aMsg.id, (m) => ({ ...m, error: msg })),
      });
      patchMsg(tid, aMsg.id, (m) => ({ ...m, streaming: false }));
      endTurn(tid);
      return;
    }

    // CHAT path — /api/chat/complete. The server's LLM router may ESCALATE this turn to the deep
    // investigation (emits a `route` event); we then run /api/investigate for it (live RJR timeline).
    let acc = '';
    let accReasoning = '';     // mirror the streamed thinking so we can persist it on done
    let accRouteThought = '';  // the router's decision (shown before the timeline, separate from reasoning)
    let accSteps = [];         // mirror the lookup timeline (upsert by title)
    let accFlow = [];          // ORDERED interleave of reasoning + steps (Claude-Code feel: think → read →
    let thinkStart = 0;
    let thinkMs = 0;
    let genStart = 0;          // first ANSWER token → generation-speed clock (tokens/sec)
    let routedTo = null;       // set if the router escalated (e.g. → investigation)
    let invMode = false;        // the agent called deep_investigate → this turn renders as a rich investigation
    let accWidgets = [];       // model-authored dashboards (upsert by id) — persisted on done
    let accElicit = null;      // the elicitation payload (full replace; single-use)
    let accCitations = null;   // ordered web citation set ([n] → lean source chips) — persisted on done
    let accMetric = null;      // north-star tracking metric from an in-loop deep_investigate — persisted on done
    // LATENCY (render): the answer streams token-by-token; patching state on EVERY delta re-rendered the
    // whole thread tree and re-parsed the growing markdown each token (O(n^2) — felt janky/slow on long
    // answers). Coalesce token flushes to ONE animation frame: the text stays live but React reconciles
    // ≤~60×/s instead of per-token. `acc` is the source of truth, so no delta is ever lost.
    let rafId = null;
    const flushText = () => {
      rafId = null;
      const secs = genStart ? (Date.now() - genStart) / 1000 : 0;
      const tps = secs >= 0.4 ? Math.round((acc.length / 4) / secs) : null;
      patchMsg(tid, aMsg.id, (m) => ({ ...m, text: acc, thinkMs, tokPerSec: tps }));
    };
    const cancelFlush = () => { if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; } };
    await streamChat({
      model,
      messages: history,
      threadId: tid,
      deep,
      thinking,            // chat-bar thinking choice (null = model default) — chat/lookup/web/agent only
      effort,              // chat-bar reasoning level for graded models
      forceLane: (forceLane === 'lookup' || forceLane === 'web' || forceLane === 'scrape') ? forceLane : null,  // chat-bar lane button (server forces it)
      signal,
      onStart: (ev) => {   // the server's `start` event carries the router's is_code flag (agent lane) so the
        // UI labels a code-analysis turn "Analyzing the codebase…" from the FIRST token — no waiting for a
        // code_* step to stream (the old step-kind inference showed the wrong label early / for non-code tools).
        // startedAt anchors the LIVE elapsed timer in the timeline header from the first token; willRunTools
        // is the MONOTONIC "this turn does tool work" latch that keeps the header LIVE (present-tense) for the
        // whole stream — seeded here for a code turn so prose-before-first-step can never settle it early.
        patchMsg(tid, aMsg.id, (m) => ({ ...m, startedAt: m.startedAt || Date.now(),
          ...(ev && ev.is_code ? { isCodeTurn: true, willRunTools: true } : {}) }));
      },
      onRoute: (r) => { routedTo = r; },
      // SINGLE-LLM: the agent decided ITSELF to investigate and called deep_investigate, which streams the
      // investigator's own RJR events through THIS request. Rebuild the identical rich view inline — the
      // same applyEvent/stages/result the old second /api/investigate request produced, minus the router
      // and minus the extra round-trip. `begin` flips the turn to the investigation renderer immediately.
      onInvEvent: (evt) => {
        if (!evt) return;
        if (evt.type === 'begin') {
          invMode = true;
          patchMsg(tid, aMsg.id, (m) => ({ ...m, kind: 'investigation', stages: m.stages || [], result: m.result || null }));
        } else if (evt.type === 'stage' || evt.type === 'progress') {
          patchMsg(tid, aMsg.id, (m) => ({ ...m, stages: applyEvent(m.stages || [], evt) }));
        } else if (evt.type === 'answer_ready' || evt.type === 'final') {
          if (evt.result) patchMsg(tid, aMsg.id, (m) => ({ ...m, result: evt.result }));
        } else if (evt.type === 'metric_derived') {
          patchMsg(tid, aMsg.id, (m) => ({ ...m, result: { ...(m.result || {}), tracking_metric: evt.metric } }));
        }
      },
      onRouteThought: (d) => {   // router's routing decision — its own block, BEFORE the timeline
        if (!thinkStart) thinkStart = Date.now();
        accRouteThought += d;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, routeThought: (m.routeThought || '') + d }));
      },
      onReasoning: (d) => {
        if (!thinkStart) thinkStart = Date.now();
        accReasoning += d;
        // FLOW: coalesce consecutive reasoning into the current 'think' segment; a step between two
        // reasoning bursts opens a NEW segment → reasoning ends up INTERLEAVED with the tool steps.
        const last = accFlow[accFlow.length - 1];
        if (last && last.kind === 'think') last.text += d;
        else accFlow.push({ kind: 'think', text: d });
        patchMsg(tid, aMsg.id, (m) => ({ ...m, reasoning: (m.reasoning || '') + d, flow: accFlow.map((x) => ({ ...x })) }));
      },
      // data-lookup operation timeline: upsert each step by title (so a step's detail fills in
      // when it completes), keeping the live "what's it doing now" feel like the investigation.
      onStep: (step) => {
        if (!step || !step.title) return;
        if (!thinkStart) thinkStart = Date.now();
        // Match a step's start+complete emits by the backend's per-CALL `sid` (falls back to title). Keying
        // on sid is what stops DISTINCT calls that happen to share a title (two bash 'Ran command's, or a
        // repeated/broad re-search) from collapsing onto one timeline row — they now each append.
        const sameStep = (a, b) => (a.sid && b.sid ? a.sid === b.sid : a.title === b.title);
        const i = accSteps.findIndex((s) => sameStep(s, step));
        // merge the WHOLE step (web steps carry kind/query/sources/url/favicon, not just detail)
        if (i >= 0) accSteps[i] = { ...accSteps[i], ...step };
        else accSteps.push({ ...step });
        // FLOW: upsert the step IN PLACE (a re-emitted step fills its detail) so the think/step order holds
        const fi = accFlow.findIndex((x) => x.kind === 'step' && sameStep(x.step, step));
        if (fi >= 0) accFlow[fi] = { kind: 'step', step: { ...accFlow[fi].step, ...step } };
        else accFlow.push({ kind: 'step', step: { ...step } });
        const snapshot = accSteps.map((s) => ({ ...s }));
        // STICKY tool-turn latch: once ANY tool step arrives, this turn "runs tools" for the rest of the
        // stream — so the timeline stays LIVE ("Analyzing…") until the whole turn ends, even after the
        // model starts streaming prose between tool rounds (the "Reasoned across N while running" bug).
        patchMsg(tid, aMsg.id, (m) => ({ ...m, startedAt: m.startedAt || Date.now(), lookupSteps: snapshot, flow: accFlow.map((x) => ({ ...x })), ranTools: true, willRunTools: true }));
      },
      // model-authored dashboard — full payload, upsert by id (NOT a thinking event → don't touch thinkMs)
      onWidget: (w) => {
        if (!w || !w.id) return;
        const i = accWidgets.findIndex((x) => x.id === w.id);
        if (i >= 0) accWidgets[i] = { ...accWidgets[i], ...w }; else accWidgets.push({ ...w });
        const snap = accWidgets.map((x) => ({ ...x }));
        patchMsg(tid, aMsg.id, (m) => ({ ...m, widgets: snap }));
      },
      // tappable elicitation options — full replace, single-use (also not a thinking event)
      onElicit: (e) => {
        accElicit = e || null;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, elicit: accElicit }));
      },
      // ordered web citation set ([n] → lean inline source chips) — full replace, not a thinking event
      onMetric: (metric) => {   // deep_investigate ran inside the agent loop → its north-star metric card
        if (!metric) return;
        accMetric = metric;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, trackingMetric: metric }));
      },
      onModelUsed: (info) => {   // primary model unavailable → fallback attribution note under the answer
        if (!info || !info.used) return;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, modelUsed: { selected: info.selected, used: info.used, reason: info.reason || '' } }));
      },
      onCitations: (c) => {
        accCitations = Array.isArray(c) ? c : null;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, citations: accCitations }));
      },
      onContent: (d) => {
        if (thinkStart && !thinkMs) thinkMs = Date.now() - thinkStart; // thinking ends when the answer begins
        if (!genStart) genStart = Date.now();
        acc += d;
        // batch the visual update to the next animation frame (flushText computes the live tokens/sec too).
        if (rafId == null) rafId = requestAnimationFrame(flushText);
      },
      onError: (msg) => patchMsg(tid, aMsg.id, (m) => ({ ...m, error: msg })),
      onDone: () => { if (thinkStart && !thinkMs) thinkMs = Date.now() - thinkStart; },
    });

    // ESCALATION → run the deep investigation in place of the chat reply (the investigator persists
    // both turns itself, so we don't addMessage here — avoiding a double user save).
    if (routedTo && routedTo.to === 'investigation' && !signal.aborted) {
      cancelFlush();   // drop any pending token flush — this turn becomes an investigation
      patchMsg(tid, aMsg.id, (m) => ({ ...m, kind: 'investigation', stages: [], result: null,
        lookupSteps: undefined, text: '', startedAt: Date.now(), streaming: true }));
      await runInvestigation({
        query: routedTo.query || bodyText,
        threadId: tid,
        forceRoute: 'investigation',   // the chat router already decided — run the DEEP RJR, not a lookup
        signal,
        onEvent: (evt) => {
          if (evt.type === 'stage' || evt.type === 'progress') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, stages: applyEvent(m.stages, evt) }));
          } else if (evt.type === 'answer_ready' || evt.type === 'final') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, result: evt.result }));
          } else if (evt.type === 'metric_derived') {   // the North-Star tracking-metric card, live
            patchMsg(tid, aMsg.id, (m) => ({ ...m, result: { ...(m.result || {}), tracking_metric: evt.metric } }));
          } else if (evt.type === 'error') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, error: evt.message }));
          }
        },
        onError: (msg) => patchMsg(tid, aMsg.id, (m) => ({ ...m, error: msg })),
      });
      patchMsg(tid, aMsg.id, (m) => ({ ...m, streaming: false }));
      endTurn(tid);
      return;
    }

    // normal CHAT finalize — persist user + assistant (with its thinking) so the thread reloads intact.
    // On a user STOP, keep the partial visible (handleStop already cleared streaming/busy) but do NOT
    // persist it as a completed turn.
    cancelFlush();   // no stale animation-frame flush after we finalize the message
    const _gs = genStart ? (Date.now() - genStart) / 1000 : 0;
    const finalTps = (_gs >= 0.2 && acc) ? Math.round((acc.length / 4) / _gs) : undefined;
    patchMsg(tid, aMsg.id, (m) => ({ ...m, streaming: false, thinkMs, tokPerSec: finalTps ?? m.tokPerSec,
      text: acc || (m.error ? `⚠️ ${m.error}` : m.text || '') }));
    if (!signal.aborted) {
      // SERIALIZE the two saves (user THEN assistant). Firing them concurrently made ArcadeDB 503
      // one of them → a dropped user turn. Sequential + the retrying addMessage = both always persist.
      // Capture the DB row id onto each message so edit/regenerate can delete the exact rows later.
      const ures = await addMessage(tid, 'user', bodyText, null, attMeta.length ? attMeta : null);
      if (ures?.id) patchMsg(tid, userMsg.id, (m) => ({ ...m, dbId: ures.id }));
      // pull the modelUsed patch we may have set live (via onModelUsed) so it survives thread reload.
      const _lastMsg = (threads.find((x) => x.id === tid)?.messages || []).find((m) => m.id === aMsg.id) || {};
      const _mu = _lastMsg.modelUsed || null;
      if (invMode && (_lastMsg.result || (_lastMsg.stages || []).length)) {
        // The agent decided ITSELF to investigate (deep_investigate) and the rich view was rebuilt inline
        // from the relayed RJR events. Persist it in the SAME {stages, result} shape the restore path at the
        // top of this file re-renders, so a reload shows the full timeline + case file. (The old escalation
        // path didn't need this — the separate /api/investigate request persisted its own turns.) Persist
        // even when the RESULT didn't relay (a cut-off run) — `acc` (the agent's woven answer) is the text,
        // and ChatView falls back to it so the turn is never answerless on reload.
        const ares = await addMessage(tid, 'assistant', acc || '', {
          stages: _lastMsg.stages || [], result: _lastMsg.result || null,
          reasoning: accReasoning || undefined, thinkMs,
          modelUsed: _mu || undefined });
        if (ares?.id) patchMsg(tid, aMsg.id, (m) => ({ ...m, dbId: ares.id }));
      } else if (acc.trim() || accReasoning || accRouteThought || accSteps.length || accFlow.length || accWidgets.length || accElicit || accCitations || accMetric || _mu || aMsg.isCodeTurn) {
        const render = (accReasoning || accRouteThought || accSteps.length || accWidgets.length || accElicit || accCitations || accMetric || _mu || aMsg.isCodeTurn)
          ? { reasoning: accReasoning || undefined, routeThought: accRouteThought || undefined,
              lookupSteps: accSteps.length ? accSteps : undefined, thinkMs,
              flow: accFlow.length ? accFlow : undefined,            // interleaved think/step order (code turns)
              widgets: accWidgets.length ? accWidgets : undefined, elicit: accElicit || undefined,
              citations: accCitations || undefined,                  // lean inline source chips
              trackingMetric: accMetric || undefined,                // in-loop deep_investigate north-star metric
              modelUsed: _mu || undefined,                           // fallback-model attribution note
              isCodeTurn: aMsg.isCodeTurn || undefined,              // persist the code-turn label flag
              willRunTools: (aMsg.willRunTools || accSteps.length || accFlow.some((x) => x.kind === 'step')) || undefined,  // sticky "does tool work" latch
              ranTools: (accSteps.length || accFlow.some((x) => x.kind === 'step')) || undefined }  // sticky tool-turn flag
          : null;
        const ares = await addMessage(tid, 'assistant', acc, render);
        if (ares?.id) patchMsg(tid, aMsg.id, (m) => ({ ...m, dbId: ares.id }));
      }
    }
    endTurn(tid);
    setTurnSeq((s) => s + 1);   // turn done → recompute the context meter
  }, [activeId, threads, active, model, thinking, effort, patchMsg, endTurn]);

  // The PM tapped a product on the investigation product-picker: launch the deep investigation scoped
  // to it. The user bubble shows the product NAME (their selection); the run executes on the original
  // question (query). forceRoute keeps it on the deep RJR path (the chat router already chose investigation).
  const handleInvestigateProduct = useCallback(({ query, productId, productName }) => {
    handleSend(productName || 'this product', false, [], null, 'investigation',
      { investigateQuery: query, productId, forceRoute: 'investigation' });
  }, [handleSend]);

  // "Generate initiative" — under a completed investigation answer. Creates a REAL initiative from the
  // full investigation result, BOUND to the product the investigation was run for, OWNED by the current
  // user (server-derived). On success it opens the Initiatives section where the new row is on top.
  const [initiativeBusy, setInitiativeBusy] = useState(false);
  const initiativeRef = useRef(false);   // synchronous guard (the `initiativeBusy` state guard has a TOCTOU gap)
  const handleGenerateInitiative = useCallback(async (messageId, result, productId) => {
    if (!result || initiativeRef.current) return;
    initiativeRef.current = true;
    setInitiativeBusy(true);
    try {
      const it = await createInitiative({
        result,
        product_id: productId || null,
        thread_id: activeId,
        message_id: messageId,
      });
      toast(`Initiative created: “${it.name}”${it.product_name ? ` · ${it.product_name}` : ''}`, { type: 'success' });
      if (onNavigate) onNavigate('initiatives');
    } catch (e) {
      if (e?.code === 'exists') {
        // ONE initiative per investigation: this investigation already has one — go to it, don't make a 2nd.
        toast(`An initiative already exists for this investigation${e.existing?.name ? `: “${e.existing.name}”` : ''}. Delete it in the Initiatives section to generate a fresh one.`, { type: 'warn', duration: 6000 });
        if (onNavigate) onNavigate('initiatives');
      } else {
        toast(`Could not create initiative: ${e.message || 'error'}`, { type: 'error' });
      }
    } finally {
      initiativeRef.current = false;
      setInitiativeBusy(false);
    }
  }, [activeId, onNavigate, initiativeBusy]);

  // Edit / regenerate share one primitive: truncate the thread FROM a user message, delete the
  // superseded rows from the DB, then re-run the (possibly edited) query as a fresh turn. The
  // truncated history is passed explicitly because setThreads hasn't flushed when handleSend runs.
  const rerunFrom = useCallback(async (userMsgId, newText) => {
    if (activeId && inflightRef.current.has(activeId)) return;   // this thread is already streaming
    const t = threads.find((x) => x.id === activeId);
    if (!t) return;
    const idx = t.messages.findIndex((m) => m.id === userMsgId);
    if (idx < 0) return;
    const keepAtts = t.messages[idx]?._attachments || [];       // re-send the SAME files on edit (intact)
    const truncated = t.messages.slice(0, idx);                 // everything BEFORE the rerun point
    const dbIds = t.messages.slice(idx).map((m) => m.dbId).filter(Boolean); // superseded rows
    setThreads((prev) => prev.map((x) => (x.id === activeId ? { ...x, messages: truncated } : x)));
    if (dbIds.length) deleteMessages(activeId, dbIds);          // so they don't reload
    await handleSend(newText, false, keepAtts, truncated);
  }, [threads, activeId, handleSend]);

  const handleRegenerate = useCallback((assistantMsgId) => {
    const t = threads.find((x) => x.id === activeId);
    if (!t) return;
    const j = t.messages.findIndex((m) => m.id === assistantMsgId);
    if (j <= 0) return;
    let u = j - 1;
    while (u >= 0 && t.messages[u].role !== 'user') u -= 1;     // the user turn that produced it
    if (u < 0) return;
    rerunFrom(t.messages[u].id, t.messages[u].text || '');
  }, [threads, activeId, rerunFrom]);

  const handleEditResend = useCallback((userMsgId, newText) => rerunFrom(userMsgId, newText), [rerunFrom]);

  return (
    // Scoped under `.atmos-ui` so the whole chat workspace (thread panel + view + scrape dock)
    // inherits the atmos design-system tokens/components (Path A re-skin — logic UNCHANGED).
    // `.chat` is the atmosphor flex row (subnav · main · context rail); `rail-collapsed` hides the rail.
    <div className={`atmos-ui chat${railCollapsed ? ' rail-collapsed' : ''}${panelCollapsed ? ' panel-collapsed' : ''}`}>
      <ChatThreadPanel
        threads={threads}
        activeId={activeId}
        collapsed={panelCollapsed}
        onNew={handleNew}
        onSelect={handleSelect}
        onDelete={handleDelete}
        onRename={handleRename}
        onToggle={() => setPanelCollapsed((c) => !c)}
      />
      <ChatView
        thread={active}
        loading={loadingId !== null && loadingId === activeId}
        busy={activeBusy}
        model={model}
        onModelChange={changeModel}
        thinking={thinking}
        effort={effort}
        onThinkingChange={setThinking}
        onEffortChange={setEffort}
        panelCollapsed={panelCollapsed}
        onTogglePanel={() => setPanelCollapsed((c) => !c)}
        railCollapsed={railCollapsed}
        onToggleRail={() => setRailCollapsed((c) => !c)}
        onSend={handleSend}
        onStop={handleStop}
        onRegenerate={handleRegenerate}
        onEditResend={handleEditResend}
        feedback={feedback}
        onFeedback={handleFeedback}
        meter={meter}
        models={modelMeta?.models}
        theme={theme}
        onToggleTheme={onToggleTheme}
        userName={user?.name || user?.email}
        onElicitAnswered={(mid, value) => patchMsg(activeId, mid, (m) => (
          m.elicit ? { ...m, elicit: { ...m.elicit, answered: value } } : m))}
        onInvestigateProduct={handleInvestigateProduct}
        onGenerateInitiative={handleGenerateInitiative}
        onNavigate={onNavigate}
      />
      {/* live AI-web-scrape view: a background-task chip + a right-docked panel (Claude-Code style) */}
      <ScrapeDock />
      {initiativeBusy && (
        <div className="toast-overlay" role="status" aria-live="polite">
          <div className="card card--fill" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px' }}>
            <Thinking />
            <div>
              <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>Generating initiative</div>
              <div className="muted" style={{ fontSize: 'var(--t-xs)' }}>Composing it from the investigation…</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
