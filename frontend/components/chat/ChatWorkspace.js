'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import './chat.css';
import ChatThreadPanel from './ChatThreadPanel';
import ChatView from './ChatView';
import { listThreads, createThread, getThreadMessages, addMessage, deleteThread } from '@/lib/chatThreadsApi';

// Chat shell with ArcadeDB persistence (foundation only — the AI responder is NOT
// wired yet, so only the user's messages are saved; the schema is ready for assistant
// replies). Threads + messages live in ArcadeDB via the FastAPI thread endpoints;
// local React state is an optimistic mirror that falls back to in-memory if the
// backend is unreachable.

let _seq = 0;
const uid = (p) => `${p}-${++_seq}-${Math.random().toString(36).slice(2, 7)}`;

function titleFrom(text) {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  if (!t) return 'New chat';
  return t.length > 42 ? `${t.slice(0, 42).trimEnd()}…` : t;
}

export default function ChatWorkspace({ theme, onToggleTheme }) {
  const [threads, setThreads] = useState([]); // [{ id, title, messages: [{id, role, text}] }]
  const [activeId, setActiveId] = useState(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [loadingId, setLoadingId] = useState(null); // thread whose messages are being fetched
  const loadedRef = useRef(new Set()); // thread ids whose messages have been fetched
  const creatingRef = useRef(false); // a createThread() is in flight (guards a double-create race)

  // Load the persisted thread list from ArcadeDB on mount. Messages are lazy-loaded
  // when a thread is opened (the list call stays cheap even with many threads).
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

  const handleNew = useCallback(() => {
    // Fresh composer — the thread is created in ArcadeDB on the first send.
    setActiveId(null);
  }, []);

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
    deleteThread(id); // persist (fire-and-forget)
    loadedRef.current.delete(id);
    setThreads((prev) => prev.filter((t) => t.id !== id));
    setActiveId((cur) => (cur === id ? null : cur));
  }, []);

  const handleSend = useCallback(async (text) => {
    const body = (text || '').trim();
    if (!body) return;
    const localMsg = { id: uid('m'), role: 'user', text: body };

    if (activeId && threads.some((t) => t.id === activeId)) {
      // append to the open thread — optimistic UI, then persist
      setThreads((prev) => prev.map((t) => (t.id === activeId ? { ...t, messages: [...t.messages, localMsg] } : t)));
      addMessage(activeId, 'user', body);
      return;
    }

    // first message → create the thread in ArcadeDB to get a real id, then persist the
    // message under it. creatingRef guards against a rapid second send spawning a
    // duplicate empty thread. Falls back to a local id if the backend is unreachable.
    if (creatingRef.current) return;
    creatingRef.current = true;
    try {
      const server = await createThread(titleFrom(body));
      const tid = server?.id || uid('t');
      loadedRef.current.add(tid);
      setThreads((prev) => [{ id: tid, title: server?.title || titleFrom(body), messages: [localMsg] }, ...prev]);
      setActiveId(tid);
      if (server?.id) addMessage(tid, 'user', body);
    } finally {
      creatingRef.current = false;
    }
  }, [activeId, threads]);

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
        panelCollapsed={panelCollapsed}
        onTogglePanel={() => setPanelCollapsed((c) => !c)}
        onSend={handleSend}
        theme={theme}
        onToggleTheme={onToggleTheme}
      />
    </div>
  );
}
