'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import './chat.css';
import ChatThreadPanel from './ChatThreadPanel';
import ChatView from './ChatView';
import { listThreads, createThread, getThreadMessages, addMessage, deleteThread } from '@/lib/chatThreadsApi';
import { streamChat } from '@/lib/chatComplete';
import { runInvestigation } from '@/lib/investigateStream';
import { DEFAULT_MODEL } from '@/lib/chatModels';
import { fetchModelMeta, fetchTokenMeter } from '@/lib/chatMeta';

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

// Routing heuristic. CAUSAL / "why" questions open the deep investigator. Everything else —
// including data questions ("how many successful mixpanel events", "stripe events") — goes to the
// chat path, where the backend answers data lookups EXACTLY from the investigation's cached scoped
// events (consistent, funnel-scoped) rather than a fresh corpus scan. This keeps every data
// follow-up on one accurate, consistent path.
const INV_PATTERN = /\b(why|what caused|what'?s causing|what is causing|root[- ]?cause|investigate|diagnose|what happened|what went wrong|what'?s wrong|what broke|why (?:is|are|did|do|does|were|was))\b/i;
function looksLikeInvestigation(text) { return INV_PATTERN.test(text || ''); }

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

export default function ChatWorkspace({ theme, onToggleTheme }) {
  const [threads, setThreads] = useState([]); // [{ id, title, messages: [{id, role, text, reasoning?, streaming?, error?}] }]
  const [activeId, setActiveId] = useState(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [loadingId, setLoadingId] = useState(null);
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [busy, setBusy] = useState(false); // a response is currently streaming
  const loadedRef = useRef(new Set());
  const creatingRef = useRef(false);
  const inflightRef = useRef(null);   // { ctrl, tid, mid } for the in-flight turn → the STOP button aborts it
  const [modelMeta, setModelMeta] = useState(null);   // { models:[{id,context,reserve}], tokenizer }
  const [meter, setMeter] = useState(null);           // live context-window token meter
  const [turnSeq, setTurnSeq] = useState(0);          // bumps when a turn finishes → recompute the meter

  // model context lengths (for the picker + meter denominator), once
  useEffect(() => { fetchModelMeta().then((d) => d && setModelMeta(d)); }, []);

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

  useEffect(() => {
    let alive = true;
    (async () => {
      const rows = await listThreads();
      if (!alive) return;
      setThreads(rows.map((t) => ({ id: t.id, title: t.title || 'New chat', messages: [] })));
    })();
    return () => { alive = false; };
  }, []);

  const active = threads.find((t) => t.id === activeId) || null;

  const handleNew = useCallback(() => setActiveId(null), []);

  const handleSelect = useCallback(async (id) => {
    setActiveId(id);
    if (loadedRef.current.has(id)) return;
    loadedRef.current.add(id);
    setLoadingId(id);
    const rows = await getThreadMessages(id);
    const msgs = rows.map((m, i) => {
      const base = { id: m.id || `m-${id}-${i}`, role: m.role === 'assistant' ? 'assistant' : 'user', text: m.text || '' };
      // re-render a persisted investigation (timeline + cited answer) from its stored payload
      let inv = m.investigation;
      if (typeof inv === 'string' && inv) { try { inv = JSON.parse(inv); } catch { inv = null; } }
      if (inv && inv.result) return { ...base, kind: 'investigation', stages: inv.stages || [], result: inv.result };
      // restore a chat turn's thinking (route decision + reasoning + lookup operation timeline) so the dropdown is preserved
      if (inv && (inv.reasoning || inv.routeThought || inv.lookupSteps)) {
        return { ...base, reasoning: inv.reasoning || '', routeThought: inv.routeThought || '',
                 lookupSteps: inv.lookupSteps || undefined, thinkMs: inv.thinkMs };
      }
      return base;
    });
    setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, messages: msgs } : t)));
    setLoadingId((cur) => (cur === id ? null : cur));
  }, []);

  const handleDelete = useCallback((id) => {
    deleteThread(id);
    loadedRef.current.delete(id);
    setThreads((prev) => prev.filter((t) => t.id !== id));
    setActiveId((cur) => (cur === id ? null : cur));
  }, []);

  // patch one message inside one thread
  const patchMsg = useCallback((tid, mid, fn) => {
    setThreads((prev) => prev.map((t) => (t.id !== tid ? t : {
      ...t, messages: t.messages.map((m) => (m.id !== mid ? m : fn(m))),
    })));
  }, []);

  // STOP button — abort the in-flight request (like GPT/Claude). The stream client returns quietly on
  // abort; we finalize the streaming message (keeps whatever was generated so far) and clear busy.
  const handleStop = useCallback(() => {
    const inf = inflightRef.current;
    if (inf?.ctrl) { try { inf.ctrl.abort(); } catch { /* noop */ } }
    if (inf?.tid && inf?.mid) {
      patchMsg(inf.tid, inf.mid, (m) => ({ ...m, streaming: false }));
    }
    inflightRef.current = null;
    setBusy(false);
    setTurnSeq((s) => s + 1);
  }, [patchMsg]);

  const handleSend = useCallback(async (text, deep = false) => {
    const bodyText = (text || '').trim();
    if (!bodyText || busy) return;
    // deep web research is an explicit opt-in (the chat-bar toggle) → always the chat/web path,
    // never the graph investigation, even for a "why" phrasing.
    const investigate = !deep && looksLikeInvestigation(bodyText);

    const userMsg = { id: uid('m'), role: 'user', text: bodyText };
    const aMsg = investigate
      ? { id: uid('a'), role: 'assistant', kind: 'investigation', stages: [], result: null, streaming: true, startedAt: Date.now() }
      : { id: uid('a'), role: 'assistant', text: '', reasoning: '', streaming: true };

    // conversation history (prior turns + this user turn) — only the chat path sends it.
    // Investigation turns become a short marker (the backend injects the full prior investigation
    // — answer + steps + numbers — into the context, so we don't duplicate its long answer here).
    const prior = (active?.messages || []).slice(-HISTORY_TURNS)
      .filter((m) => !m.streaming && (m.text || m.kind === 'investigation'))
      .map((m) => ({
        role: m.role,
        content: m.kind === 'investigation'
          ? '[An investigation was run here — its full findings, steps, and numbers are provided in the PRIOR INVESTIGATION context.]'
          : m.text,
      }));
    const history = [...prior, { role: 'user', content: bodyText }];

    // resolve the thread, drop in the user message + a streaming assistant placeholder
    let tid = activeId;
    if (tid && threads.some((t) => t.id === tid)) {
      setThreads((prev) => prev.map((t) => (t.id === tid ? { ...t, messages: [...t.messages, userMsg, aMsg] } : t)));
    } else {
      if (creatingRef.current) return;
      creatingRef.current = true;
      try {
        const server = await createThread(titleFrom(bodyText));
        tid = server?.id || uid('t');
        loadedRef.current.add(tid);
        setThreads((prev) => [{ id: tid, title: server?.title || titleFrom(bodyText), messages: [userMsg, aMsg] }, ...prev]);
        setActiveId(tid);
      } finally {
        creatingRef.current = false;
      }
    }

    // STOP-button plumbing: one AbortController for this turn; the signal is passed to every stream
    // call so the STOP button can abort the in-flight request.
    const ctrl = new AbortController();
    inflightRef.current = { ctrl, tid, mid: aMsg.id };
    const signal = ctrl.signal;
    setBusy(true);

    // INVESTIGATION path — the backend (/api/investigate) persists BOTH the user and assistant
    // turns itself, so we must NOT addMessage here (double-persist). Stream the live RJR timeline.
    if (investigate) {
      await runInvestigation({
        query: bodyText,
        threadId: tid,
        signal,
        onEvent: (evt) => {
          if (evt.type === 'stage' || evt.type === 'progress') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, stages: applyEvent(m.stages, evt) }));
          } else if (evt.type === 'answer_ready' || evt.type === 'final') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, result: evt.result }));
          } else if (evt.type === 'error') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, error: evt.message }));
          }
        },
        onError: (msg) => patchMsg(tid, aMsg.id, (m) => ({ ...m, error: msg })),
      });
      patchMsg(tid, aMsg.id, (m) => ({ ...m, streaming: false }));
      setBusy(false);
      return;
    }

    // CHAT path — /api/chat/complete. The server's LLM router may ESCALATE this turn to the deep
    // investigation (emits a `route` event); we then run /api/investigate for it (live RJR timeline).
    let acc = '';
    let accReasoning = '';     // mirror the streamed thinking so we can persist it on done
    let accRouteThought = '';  // the router's decision (shown before the timeline, separate from reasoning)
    let accSteps = [];         // mirror the lookup timeline (upsert by title)
    let thinkStart = 0;
    let thinkMs = 0;
    let routedTo = null;       // set if the router escalated (e.g. → investigation)
    await streamChat({
      model,
      messages: history,
      threadId: tid,
      deep,
      signal,
      onRoute: (r) => { routedTo = r; },
      onRouteThought: (d) => {   // router's routing decision — its own block, BEFORE the timeline
        if (!thinkStart) thinkStart = Date.now();
        accRouteThought += d;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, routeThought: (m.routeThought || '') + d }));
      },
      onReasoning: (d) => {
        if (!thinkStart) thinkStart = Date.now();
        accReasoning += d;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, reasoning: (m.reasoning || '') + d }));
      },
      // data-lookup operation timeline: upsert each step by title (so a step's detail fills in
      // when it completes), keeping the live "what's it doing now" feel like the investigation.
      onStep: (step) => {
        if (!step || !step.title) return;
        if (!thinkStart) thinkStart = Date.now();
        const i = accSteps.findIndex((s) => s.title === step.title);
        // merge the WHOLE step (web steps carry kind/query/sources/url/favicon, not just detail)
        if (i >= 0) accSteps[i] = { ...accSteps[i], ...step };
        else accSteps.push({ ...step });
        const snapshot = accSteps.map((s) => ({ ...s }));
        patchMsg(tid, aMsg.id, (m) => ({ ...m, lookupSteps: snapshot }));
      },
      onContent: (d) => {
        if (thinkStart && !thinkMs) thinkMs = Date.now() - thinkStart; // thinking ends when the answer begins
        acc += d;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, text: (m.text || '') + d, thinkMs }));
      },
      onError: (msg) => patchMsg(tid, aMsg.id, (m) => ({ ...m, error: msg })),
      onDone: () => { if (thinkStart && !thinkMs) thinkMs = Date.now() - thinkStart; },
    });

    // ESCALATION → run the deep investigation in place of the chat reply (the investigator persists
    // both turns itself, so we don't addMessage here — avoiding a double user save).
    if (routedTo && routedTo.to === 'investigation' && !signal.aborted) {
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
          } else if (evt.type === 'error') {
            patchMsg(tid, aMsg.id, (m) => ({ ...m, error: evt.message }));
          }
        },
        onError: (msg) => patchMsg(tid, aMsg.id, (m) => ({ ...m, error: msg })),
      });
      patchMsg(tid, aMsg.id, (m) => ({ ...m, streaming: false }));
      setBusy(false);
      return;
    }

    // normal CHAT finalize — persist user + assistant (with its thinking) so the thread reloads intact.
    // On a user STOP, keep the partial visible (handleStop already cleared streaming/busy) but do NOT
    // persist it as a completed turn.
    patchMsg(tid, aMsg.id, (m) => ({ ...m, streaming: false, thinkMs, text: m.text || (m.error ? `⚠️ ${m.error}` : '') }));
    if (!signal.aborted) {
      addMessage(tid, 'user', bodyText);
      if (acc.trim() || accSteps.length) {
        const render = (accReasoning || accRouteThought || accSteps.length)
          ? { reasoning: accReasoning || undefined, routeThought: accRouteThought || undefined,
              lookupSteps: accSteps.length ? accSteps : undefined, thinkMs }
          : null;
        addMessage(tid, 'assistant', acc, render);
      }
    }
    inflightRef.current = null;
    setBusy(false);
    setTurnSeq((s) => s + 1);   // turn done → recompute the context meter
  }, [activeId, threads, active, model, busy, patchMsg]);

  return (
    <div className="cw-root">
      <ChatThreadPanel
        threads={threads}
        activeId={activeId}
        collapsed={panelCollapsed}
        onNew={handleNew}
        onSelect={handleSelect}
        onDelete={handleDelete}
      />
      <ChatView
        thread={active}
        loading={loadingId !== null && loadingId === activeId}
        busy={busy}
        model={model}
        onModelChange={setModel}
        panelCollapsed={panelCollapsed}
        onTogglePanel={() => setPanelCollapsed((c) => !c)}
        onSend={handleSend}
        onStop={handleStop}
        meter={meter}
        models={modelMeta?.models}
        theme={theme}
        onToggleTheme={onToggleTheme}
      />
    </div>
  );
}
