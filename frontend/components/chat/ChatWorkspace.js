'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import './chat.css';
import ChatThreadPanel from './ChatThreadPanel';
import ChatView from './ChatView';
import { listThreads, createThread, getThreadMessages, addMessage, deleteThread } from '@/lib/chatThreadsApi';
import { streamChat } from '@/lib/chatComplete';
import { DEFAULT_MODEL } from '@/lib/chatModels';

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

export default function ChatWorkspace({ theme, onToggleTheme }) {
  const [threads, setThreads] = useState([]); // [{ id, title, messages: [{id, role, text, reasoning?, streaming?, error?}] }]
  const [activeId, setActiveId] = useState(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [loadingId, setLoadingId] = useState(null);
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [busy, setBusy] = useState(false); // a response is currently streaming
  const loadedRef = useRef(new Set());
  const creatingRef = useRef(false);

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
    const msgs = rows.map((m, i) => ({
      id: m.id || `m-${id}-${i}`,
      role: m.role === 'assistant' ? 'assistant' : 'user',
      text: m.text || '',
    }));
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

  const handleSend = useCallback(async (text) => {
    const bodyText = (text || '').trim();
    if (!bodyText || busy) return;

    const userMsg = { id: uid('m'), role: 'user', text: bodyText };
    const aMsg = { id: uid('a'), role: 'assistant', text: '', reasoning: '', streaming: true };

    // conversation history (prior turns + this user turn) sent to the model
    const prior = (active?.messages || []).slice(-HISTORY_TURNS)
      .filter((m) => m.text && !m.streaming)
      .map((m) => ({ role: m.role, content: m.text }));
    const history = [...prior, { role: 'user', content: bodyText }];

    // resolve the thread, drop in the user message + a streaming assistant placeholder
    let tid = activeId;
    if (tid && threads.some((t) => t.id === tid)) {
      setThreads((prev) => prev.map((t) => (t.id === tid ? { ...t, messages: [...t.messages, userMsg, aMsg] } : t)));
      addMessage(tid, 'user', bodyText);
    } else {
      if (creatingRef.current) return;
      creatingRef.current = true;
      try {
        const server = await createThread(titleFrom(bodyText));
        tid = server?.id || uid('t');
        loadedRef.current.add(tid);
        setThreads((prev) => [{ id: tid, title: server?.title || titleFrom(bodyText), messages: [userMsg, aMsg] }, ...prev]);
        setActiveId(tid);
        if (server?.id) addMessage(tid, 'user', bodyText);
      } finally {
        creatingRef.current = false;
      }
    }

    // stream the answer (+ live reasoning) from the selected NVIDIA model
    setBusy(true);
    let acc = '';
    let thinkStart = 0;
    let thinkMs = 0;
    await streamChat({
      model,
      messages: history,
      threadId: tid,
      onReasoning: (d) => {
        if (!thinkStart) thinkStart = Date.now();
        patchMsg(tid, aMsg.id, (m) => ({ ...m, reasoning: (m.reasoning || '') + d }));
      },
      onContent: (d) => {
        if (thinkStart && !thinkMs) thinkMs = Date.now() - thinkStart; // thinking ends when the answer begins
        acc += d;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, text: (m.text || '') + d, thinkMs }));
      },
      onError: (msg) => patchMsg(tid, aMsg.id, (m) => ({ ...m, error: msg })),
      onDone: () => {
        if (thinkStart && !thinkMs) thinkMs = Date.now() - thinkStart;
        patchMsg(tid, aMsg.id, (m) => ({ ...m, streaming: false, thinkMs, text: m.text || (m.error ? `⚠️ ${m.error}` : '') }));
        if (acc.trim()) addMessage(tid, 'assistant', acc); // persist the finished reply
        setBusy(false);
      },
    });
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
        theme={theme}
        onToggleTheme={onToggleTheme}
      />
    </div>
  );
}
