'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import './App.css';
import MasterPanel from '@/components/MasterPanel';
import Sidebar from '@/components/Sidebar';
import WelcomeScreen from '@/components/WelcomeScreen';
import Message from '@/components/Message';
import ChatInput from '@/components/ChatInput';
import Timeline from '@/components/Timeline';
import { LiveThinking } from '@/components/Investigation';
import CitationDetailPanel from '@/components/CitationDetailPanel';
import IntegrationsPage from '@/components/IntegrationsPage';
import GraphPage from '@/components/GraphPage';
import { runChat } from '@/lib/chatStream';
import { runInvestigation } from '@/lib/investigateStream';
import { listThreads, getThreadMessages, deleteThread, getTokenBudget } from '@/lib/chatApi';
import { MOCK_TOKEN_BUDGET } from '@/lib/mockInvestigation';

const MODELS = [
  { id: 'mistral-medium-2505', name: 'Atmos Medium' },
  { id: 'mistral-small-2506', name: 'Atmos Small' },
];

function parseTs(s) {
  if (!s) return Date.now();
  const t = new Date(String(s).replace(' ', 'T')).getTime();
  return Number.isFinite(t) ? t : Date.now();
}
function parseInvestigation(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

function normalizeLoadedMessage(m, i, threadId) {
  let investigation = parseInvestigation(m.investigation);
  if (investigation && typeof investigation === 'object') {
    if (investigation.kind === 'rjr' || investigation.stages || investigation.result) {
      investigation = {
        kind: 'rjr',
        stages: investigation.stages || [],
        result: investigation.result || {},
        thinkingSeconds: investigation.thinkingSeconds ?? investigation.thinking_seconds ?? 0,
      };
    }
  }
  let attachments = parseInvestigation(m.attachments);
  if (!Array.isArray(attachments)) attachments = [];
  return {
    id: m.id || `m-${threadId}-${i}`,
    role: m.role,
    content: m.text || '',
    investigation,
    attachments,
  };
}

function rowsToMessages(rows, threadId) {
  return rows.map((m, i) => normalizeLoadedMessage(m, i, threadId));
}

// Build the thread MEMORY handed to the investigator so follow-ups answer FROM the prior
// investigation (its grounded numbers + per-stage digests) instead of a fresh, possibly
// contradictory lookup. Compact + bounded.
function buildContext(messages, maxChars = 9000) {
  const parts = [];
  for (const m of messages.slice(-8)) {
    if (m.role === 'user') {
      parts.push(`User: ${(m.content || '').slice(0, 600)}`);
    } else if (m.role === 'assistant') {
      let a = `Assistant: ${(m.content || '').slice(0, 900)}`;
      const inv = m.investigation;
      if (inv?.kind === 'rjr' && inv.result) {
        const r = inv.result;
        const mem = [];
        if (r.root_cause) mem.push(`root cause: ${r.root_cause}`);
        if (r.confidence) mem.push(`confidence: ${r.confidence}`);
        const ev = r.events;
        if (ev?.total_events) {
          mem.push(`telemetry: ${ev.total_events} events, ${ev.distinct_actors} distinct users, ` +
            `${ev.failure_events} failed, ${ev.success_events} succeeded, ${ev.failure_actor_count} users hit a failure`);
          (ev.version_breakdown || []).slice(0, 3).forEach((v) =>
            mem.push(`version ${v.version}: ${v.total} events, ${v.failure} failed (${v.failure_pct}%), ${v.success} succeeded`));
          (ev.top_errors || []).slice(0, 3).forEach((e) => mem.push(`error "${e.message}" ×${e.count}`));
        }
        (r.stage_digests || []).forEach((d) => mem.push(`[${d.stage}] ${d.summary}`));
        if (mem.length) a += `\n[prior investigation memory] ${mem.join(' | ')}`;
      }
      parts.push(a);
    }
  }
  let ctx = parts.join('\n');
  if (ctx.length > maxChars) ctx = ctx.slice(-maxChars);
  return ctx;
}

export default function App() {
  // ── Theme ──
  const [theme, setTheme] = useState('dark');
  useEffect(() => {
    try { setTheme(localStorage.getItem('theme') || 'dark'); } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('theme', theme); } catch { /* ignore */ }
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  // ── Shell ──
  const [activeSection, setActiveSection] = useState('chat');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [model, setModel] = useState('mistral-medium-2505');
  const [effort, setEffort] = useState('med');

  // ── Conversations (real, from ArcadeDB) ──
  const [conversations, setConversations] = useState([]);
  const [currentConvId, setCurrentConvId] = useState(null);

  const refreshThreads = useCallback(async () => {
    const threads = await listThreads();
    setConversations(threads.map((t) => ({
      id: t.id,
      title: t.title || 'New chat',
      createdAt: parseTs(t.updated_at || t.created_at),
    })));
  }, []);

  const upsertConversation = useCallback((threadId, title) => {
    if (!threadId) return;
    setConversations((prev) => {
      const hit = prev.find((c) => c.id === threadId);
      if (hit) {
        return prev.map((c) => (c.id === threadId ? { ...c, title: title || c.title } : c));
      }
      return [{ id: threadId, title: title || 'New chat', createdAt: Date.now() }, ...prev];
    });
  }, []);

  // ── Chat ──
  const [messages, setMessages] = useState([]);
  const messagesRef = useRef([]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  const [isThinking, setIsThinking] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamContent, setStreamContent] = useState('');
  const [isPaused, setIsPaused] = useState(false);
  const [tokenBudget, setTokenBudget] = useState(MOCK_TOKEN_BUDGET);
  const [openCitation, setOpenCitation] = useState(null);
  const [liveInv, setLiveInv] = useState(null);   // live read-path investigation

  // Per-thread investigation state — survives thread switches while SSE keeps running.
  const viewingThreadRef = useRef(null);
  const threadLoadRef = useRef(0);
  const invCacheRef = useRef({});   // threadId -> { running, stages, query, messages, pendingAssistant }
  const invRunsRef = useRef({});    // runId -> { originViewId, threadId, stages, query, messages, running, t0 }

  useEffect(() => { viewingThreadRef.current = currentConvId; }, [currentConvId]);

  const loadBudget = useCallback(async (threadId) => {
    const b = await getTokenBudget(threadId || null);
    if (b) setTokenBudget(b);
  }, []);
  useEffect(() => { refreshThreads(); loadBudget(null); }, [refreshThreads, loadBudget]);

  // ── Live thinking (drives the Timeline) ──
  const [cotText, setCotText] = useState('');
  const [routeInfo, setRouteInfo] = useState(null);

  // ── Scroll ──
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const messagesAreaRef = useRef(null);
  const messagesEndRef = useRef(null);

  const hasContent = messages.length > 0 || isThinking || isStreaming || isPaused || !!liveInv;

  const scrollToBottom = useCallback((force = false) => {
    const area = messagesAreaRef.current;
    if (!area) return;
    const dist = area.scrollHeight - area.scrollTop - area.clientHeight;
    if (force || dist < 120) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => { scrollToBottom(); }, [messages, streamContent, cotText, isThinking, scrollToBottom]);

  const handleScroll = () => {
    const area = messagesAreaRef.current;
    if (!area) return;
    const dist = area.scrollHeight - area.scrollTop - area.clientHeight;
    setShowScrollBtn(dist > 160);
  };

  const detachInvestigationUI = useCallback(() => {
    setLiveInv(null);
    setIsThinking(false);
  }, []);

  const persistActiveInvestigation = useCallback((threadId) => {
    if (!liveInv && !isThinking) return;
    const snapshot = {
      running: true,
      stages: liveInv?.stages || [],
      query: liveInv?.query,
      startedAt: liveInv?.startedAt,
      messages: [...messagesRef.current],
    };
    const run = Object.values(invRunsRef.current).find(
      (r) => r.running && r.originViewId === threadId,
    );
    const key = run?.threadId || (run ? `pending:${run.runId}` : (threadId ?? '__draft__'));
    invCacheRef.current[key] = { ...(invCacheRef.current[key] || {}), ...snapshot };
  }, [liveInv, isThinking]);

  const restoreLiveInvForThread = useCallback((threadId, loadedMessages = []) => {
    const cached = threadId ? invCacheRef.current[threadId] : null;
    const hasAssistant = loadedMessages.some(
      (m) => m.role === 'assistant' && (m.content || m.investigation),
    );
    if (hasAssistant) {
      if (threadId) delete invCacheRef.current[threadId];
      detachInvestigationUI();
      return;
    }
    if (cached?.pendingAssistant) {
      const merged = [...loadedMessages];
      if (!merged.some((m) => m.role === 'assistant')) merged.push(cached.pendingAssistant);
      setMessages(merged);
      delete invCacheRef.current[threadId];
      detachInvestigationUI();
      return;
    }
    if (cached?.running) {
      let merged = loadedMessages;
      if (cached.messages?.length) {
        const dbHasUser = loadedMessages.some((m) => m.role === 'user');
        if (!dbHasUser || loadedMessages.length < cached.messages.length) merged = cached.messages;
      }
      setMessages(merged);
      setLiveInv({
        stages: cached.stages || [],
        running: true,
        query: cached.query,
        startedAt: cached.startedAt,
      });
      setIsThinking(true);
      return;
    }
    detachInvestigationUI();
  }, [detachInvestigationUI]);

  const clearChat = () => {
    setMessages([]);
    setLiveInv(null);
    setCotText('');
    setRouteInfo(null);
    setStreamContent('');
    setIsThinking(false);
    setIsStreaming(false);
    setIsPaused(false);
  };

  const handleNewChat = () => {
    persistActiveInvestigation(currentConvId);
    clearChat();
    setCurrentConvId(null);
    loadBudget(null);
  };

  const handleSelectConversation = useCallback(async (id) => {
    if (id === currentConvId) return;
    persistActiveInvestigation(currentConvId);
    clearChat();
    setCurrentConvId(id);
    const loadId = ++threadLoadRef.current;
    const rows = await getThreadMessages(id);
    if (loadId !== threadLoadRef.current) return;
    const msgs = rowsToMessages(rows, id);
    setMessages(msgs);
    restoreLiveInvForThread(id, msgs);
    loadBudget(id);
  }, [currentConvId, loadBudget, persistActiveInvestigation, restoreLiveInvForThread]);

  const handleDeleteConversation = useCallback(async (id) => {
    await deleteThread(id);
    if (id === currentConvId) handleNewChat();
    refreshThreads();
  }, [currentConvId, refreshThreads]);

  // Route the chat box through the read-path Investigator. Its R0 router decides
  // chat / lookup / investigation, so casual messages get a quick reply and "why"
  // questions get the full live timeline + cited case file. PURE READ — nothing is
  // persisted to the DB from this path.
  const sendMessage = useCallback((text) => {
    if (!text || isThinking || isStreaming || liveInv) return;
    const originViewId = viewingThreadRef.current;
    const context = buildContext(messagesRef.current);
    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: text };
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const stages = [];
    const t0 = Date.now();
    const baseMessages = [...messagesRef.current, userMsg];

    invRunsRef.current[runId] = {
      runId,
      originViewId,
      threadId: originViewId,
      stages,
      query: text,
      messages: baseMessages,
      running: true,
      t0,
    };

    setMessages(baseMessages);
    setIsThinking(true);
    setLiveInv({ stages: [], running: true, query: text, startedAt: t0 });

    const cacheKey = () => {
      const run = invRunsRef.current[runId];
      return run?.threadId || `pending:${runId}`;
    };
    const syncCache = (patch = {}) => {
      const run = invRunsRef.current[runId];
      if (!run) return;
      const key = cacheKey();
      invCacheRef.current[key] = {
        ...(invCacheRef.current[key] || {}),
        running: run.running,
        stages: [...run.stages],
        query: run.query,
        messages: [...run.messages],
        startedAt: run.t0,
        ...patch,
      };
    };
    const isViewingRun = () => {
      const run = invRunsRef.current[runId];
      if (!run) return false;
      const view = viewingThreadRef.current;
      return run.threadId ? view === run.threadId : view === run.originViewId;
    };
    const flush = () => {
      syncCache();
      if (isViewingRun()) setLiveInv({ stages: [...stages], running: true, query: text, startedAt: t0 });
    };
    const upsert = (evt) => {
      const i = stages.findIndex((s) => s.stage === evt.stage);
      if (i >= 0) stages[i] = evt; else stages.push(evt);
      const run = invRunsRef.current[runId];
      if (run) run.stages = stages;
    };
    const stop = () => {
      const run = invRunsRef.current[runId];
      if (run) run.running = false;
      syncCache({ running: false });
      if (isViewingRun()) detachInvestigationUI();
    };

    runInvestigation({
      query: text,
      context,
      threadId: originViewId,
      onEvent: (evt) => {
        const run = invRunsRef.current[runId];
        if (!run) return;

        if (evt.type === 'thread') {
          const prevKey = cacheKey();
          run.threadId = evt.thread_id;
          if (invCacheRef.current[prevKey]) {
            invCacheRef.current[run.threadId] = { ...invCacheRef.current[prevKey], ...invCacheRef.current[run.threadId] };
            delete invCacheRef.current[prevKey];
          }
          syncCache();
          // Only adopt the thread in the sidebar if the user is still on the chat that started it.
          if (viewingThreadRef.current === run.originViewId) {
            setCurrentConvId(evt.thread_id);
          }
          upsertConversation(evt.thread_id, evt.title);
          refreshThreads();
        }
        else if (evt.type === 'stage') { upsert(evt); flush(); }
        else if (evt.type === 'progress') {
          const i = stages.findIndex((s) => s.stage === evt.stage);
          if (i >= 0) {
            stages[i] = { ...stages[i], progress: { done: evt.done, total: evt.total } };
            run.stages = stages;
          }
          flush();
        }
        else if (evt.type === 'final') {
          const result = evt.result || {};
          const isChat = result.route === 'chat';
          const thinkingSeconds = (Date.now() - t0) / 1000;
          const assistant = isChat
            ? { id: `a-${Date.now()}`, role: 'assistant', content: result.answer || '', animate: true }
            : {
                id: `a-${Date.now()}`, role: 'assistant', content: result.answer || '', animate: true,
                investigation: { kind: 'rjr', stages: [...stages], result, thinkingSeconds },
              };
          run.messages = [...run.messages, assistant];
          run.running = false;
          syncCache({ running: false, pendingAssistant: assistant, messages: run.messages });
          if (isViewingRun()) {
            setMessages((m) => [...m, assistant]);
            detachInvestigationUI();
          }
          refreshThreads();
        }
        else if (evt.type === 'saved') {
          const tid = evt.thread_id || run.threadId;
          if (tid && invCacheRef.current[tid]) {
            delete invCacheRef.current[tid].pendingAssistant;
            if (!invCacheRef.current[tid].running) delete invCacheRef.current[tid];
          }
          if (isViewingRun()) {
            loadBudget(tid);
            if (tid) {
              getThreadMessages(tid).then((rows) => {
                if (viewingThreadRef.current !== tid) return;
                setMessages(rowsToMessages(rows, tid));
                detachInvestigationUI();
              });
            }
          }
        }
        else if (evt.type === 'error') {
          const errMsg = { id: `e-${Date.now()}`, role: 'assistant', content: `⚠️ ${evt.message}`, isError: true };
          run.messages = [...run.messages, errMsg];
          run.running = false;
          syncCache({ running: false, pendingAssistant: errMsg, messages: run.messages });
          if (isViewingRun()) {
            setMessages((m) => [...m, errMsg]);
            detachInvestigationUI();
          }
        }
      },
      onError: (msg) => {
        const run = invRunsRef.current[runId];
        const errMsg = { id: `e-${Date.now()}`, role: 'assistant', content: `⚠️ ${msg}`, isError: true };
        if (run) {
          run.messages = [...run.messages, errMsg];
          run.running = false;
          syncCache({ running: false, pendingAssistant: errMsg, messages: run.messages });
        }
        if (isViewingRun()) {
          setMessages((m) => [...m, errMsg]);
          detachInvestigationUI();
        }
      },
    });
  }, [isThinking, isStreaming, liveInv, refreshThreads, loadBudget, detachInvestigationUI, upsertConversation]);

  if (activeSection === 'integrations') {
    return (
      <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
        <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
        <IntegrationsPage theme={theme} onToggleTheme={toggleTheme} />
      </div>
    );
  }
  if (activeSection === 'graph') {
    return (
      <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
        <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
        <GraphPage />
      </div>
    );
  }
  if (activeSection === 'review') {
    return (
      <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
        <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
        <div className="placeholder-page">
          <h2>Review</h2>
          <p>Coming soon — this section isn&apos;t built yet.</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />

      <Sidebar
        conversations={conversations}
        currentConvId={currentConvId}
        onNewChat={handleNewChat}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={handleDeleteConversation}
        collapsed={sidebarCollapsed}
        model={model}
        onModelChange={setModel}
        models={MODELS}
      />

      <main className="main">
        <div className="topbar">
          <div className="topbar-left">
            <button className="topbar-toggle" onClick={() => setSidebarCollapsed((s) => !s)} title="Toggle sidebar">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path d="M2 4.5h14M2 9h14M2 13.5h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="topbar-right">
            <button className="topbar-btn" onClick={toggleTheme} title="Toggle theme">
              {theme === 'dark' ? (
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <circle cx="9" cy="9" r="3.5" stroke="currentColor" strokeWidth="1.5" />
                  <path d="M9 1.5v2M9 14.5v2M1.5 9h2M14.5 9h2M3.7 3.7l1.4 1.4M12.9 12.9l1.4 1.4M3.7 14.3l1.4-1.4M12.9 5.1l1.4-1.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M15 10.3A6.5 6.5 0 1 1 7.7 3a5 5 0 0 0 7.3 7.3z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          </div>
        </div>

        <div className="chat-scroll-wrapper">
          <div className="chat-container">
            {!hasContent ? (
              <WelcomeScreen onSendMessage={sendMessage} model={model} />
            ) : (
              <div className="messages-area" ref={messagesAreaRef} onScroll={handleScroll}>
                {messages.map((msg, i) => (
                  <Message
                    key={`${currentConvId}-${i}`}
                    message={msg}
                    index={i}
                    isLast={i === messages.length - 1 && !isThinking && !isStreaming && !liveInv}
                    onOpenCitation={setOpenCitation}
                  />
                ))}

                {liveInv && (
                  <div className="message-wrapper message-wrapper--ai">
                    <div className="message-row">
                      <div className="message-bubble message-bubble--ai">
                        <LiveThinking stages={liveInv.stages} startedAt={liveInv.startedAt} />
                      </div>
                    </div>
                  </div>
                )}

                {(isThinking || isPaused) && !isStreaming && !liveInv && (
                  <Timeline cotText={cotText} cotStreaming={isThinking} routeInfo={routeInfo} isPaused={isPaused} connectPrompts={[]} />
                )}

                {isStreaming && (
                  <Message message={{ role: 'assistant', content: streamContent || '' }} isStreaming index={messages.length} />
                )}

                <div ref={messagesEndRef} style={{ height: 16 }} />
              </div>
            )}
          </div>

          <CitationDetailPanel citation={openCitation} onClose={() => setOpenCitation(null)} />

          {showScrollBtn && hasContent && (
            <div className="scroll-bottom-anchor">
              <div className="scroll-bottom-rail">
                <button className="scroll-bottom-btn" onClick={() => scrollToBottom(true)}>
                  <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                    <path d="M3 5l3.5 3.5L10 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Scroll to bottom
                </button>
              </div>
            </div>
          )}
        </div>

        <ChatInput onSend={sendMessage} disabled={isThinking || isStreaming || !!liveInv} model={model} tokenBudget={tokenBudget} effort={effort} onEffortChange={setEffort} />
      </main>
    </div>
  );
}
