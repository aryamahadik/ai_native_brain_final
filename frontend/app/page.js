'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import './App.css';
import MasterPanel from '@/components/MasterPanel';
import Sidebar from '@/components/Sidebar';
import WelcomeScreen from '@/components/WelcomeScreen';
import Message from '@/components/Message';
import ChatInput from '@/components/ChatInput';
import Timeline from '@/components/Timeline';
import { LiveThinking, LiveVizBuilding, isVizStage, filterVizStages } from '@/components/Investigation';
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
    animate: false,
    vizComplete: !!(investigation?.result?.visualizations?.length),
  };
}

function rowsToMessages(rows, threadId) {
  return rows.map((m, i) => normalizeLoadedMessage(m, i, threadId));
}

// Build the thread MEMORY handed to the investigator so follow-ups answer FROM the prior
// investigation (its grounded numbers + per-stage digests) instead of a fresh, possibly
// contradictory lookup. Compact + bounded.
// Context-memory caps. The LATEST investigation's answer goes into memory IN FULL — its
// prose IS the case file (Prior context, What-could-break-this, Ruled-out, Open questions
// all live in it), so follow-ups can quote any section instead of a stats skeleton. Older
// investigations stay compact. Server acceptance cap is READ_CONTEXT_MAX_CHARS (32000
// default) — keep CTX_MAX_CHARS at or below it.
const CTX_MAX_CHARS = 24000;
const CTX_FULL_ANSWER_MAX = 12000;
const CTX_OLD_ANSWER_MAX = 900;

function middleTrim(s, max) {
  // very long answers keep head AND tail — sections like "Prior context"/"Open questions"
  // live near the end; a head-only slice would lose exactly what follow-ups ask about
  if ((s || '').length <= max) return s || '';
  const head = Math.floor(max * 0.6);
  const tail = max - head;
  return `${s.slice(0, head)}\n…[trimmed]…\n${s.slice(-tail)}`;
}

function invSkeleton(r) {
  const mem = [];
  if (r.root_cause) mem.push(`root cause: ${r.root_cause}`);
  if (r.confidence) mem.push(`confidence: ${r.confidence}`);
  if (r.caveat) mem.push(`caveat: ${r.caveat}`);
  const ev = r.events;
  if (ev?.total_events) {
    mem.push(`telemetry: ${ev.total_events} events, ${ev.distinct_actors} distinct users, ` +
      `${ev.failure_events} failed, ${ev.success_events} succeeded, ${ev.failure_actor_count} users hit a failure`);
    (ev.version_breakdown || []).slice(0, 3).forEach((v) =>
      mem.push(`version ${v.version}: ${v.total} events, ${v.failure} failed (${v.failure_pct}%), ${v.success} succeeded`));
    (ev.top_errors || []).slice(0, 3).forEach((e) => mem.push(`error "${e.message}" ×${e.count}`));
  }
  (r.ruled_out || []).slice(0, 4).forEach((ro) =>
    mem.push(`${ro.label || 'ruled out'}: ${ro.hypothesis} — ${ro.why}`));
  if (r.missing_data) mem.push(`missing data: ${r.missing_data}`);
  (r.stage_digests || []).forEach((d) => mem.push(`[${d.stage}] ${d.summary}`));
  return mem;
}

function buildContext(messages, maxChars = CTX_MAX_CHARS) {
  const parts = [];
  const msgs = messages.slice(-8);
  // the most recent rjr investigation carries its FULL answer; older ones stay compact
  let latestInvIdx = -1;
  msgs.forEach((m, i) => {
    if (m.role === 'assistant' && m.investigation?.kind === 'rjr' && m.investigation.result) latestInvIdx = i;
  });
  msgs.forEach((m, i) => {
    if (m.role === 'user') {
      parts.push(`User: ${(m.content || '').slice(0, 600)}`);
      return;
    }
    if (m.role !== 'assistant') return;
    const inv = m.investigation;
    if (inv?.kind === 'rjr' && inv.result) {
      const r = inv.result;
      const mem = invSkeleton(r);
      if (i === latestInvIdx) {
        parts.push(
          `Assistant: [FULL PRIOR INVESTIGATION — the complete written answer; its sections ` +
          `(Prior context, What could break this, Ruled-out, Open questions, …) are all quotable]\n` +
          `${middleTrim(m.content || '', CTX_FULL_ANSWER_MAX)}\n` +
          `[additional investigation memory] ${mem.join(' | ')}`);
      } else {
        parts.push(`Assistant: ${(m.content || '').slice(0, CTX_OLD_ANSWER_MAX)}\n[prior investigation memory] ${mem.join(' | ')}`);
      }
      return;
    }
    parts.push(`Assistant: ${(m.content || '').slice(0, CTX_OLD_ANSWER_MAX)}`);
  });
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
  const [liveViz, setLiveViz] = useState(null);   // post-answer graph-building timeline
  const [answerTyping, setAnswerTyping] = useState(false);

  // Per-thread investigation state — survives thread switches while SSE keeps running.
  const viewingThreadRef = useRef(null);
  const threadLoadRef = useRef(0);
  const invCacheRef = useRef({});   // threadId -> { running, stages, query, messages, pendingAssistant }
  const invRunsRef = useRef({});    // runId -> { originViewId, threadId, stages, query, messages, running, t0 }
  const threadUIRef = useRef({});     // threadId -> frozen UI snapshot (survives thread switches)
  const pendingAssistantRef = useRef(null);
  const answerPayloadRef = useRef(null);
  const mainTimelineDoneRef = useRef(false);
  const answerShownRef = useRef(false);
  const vizStagesRef = useRef([]);
  const vizPhaseStartedRef = useRef(false);
  const answerTypingRef = useRef(false);

  useEffect(() => { viewingThreadRef.current = currentConvId; }, [currentConvId]);

  const loadBudget = useCallback(async (threadId) => {
    const b = await getTokenBudget(threadId || null);
    if (b) setTokenBudget(b);
  }, []);
  useEffect(() => { refreshThreads(); loadBudget(null); }, [refreshThreads, loadBudget]);
  // Keep the token meter REAL + fresh — re-count from the backend (real tokenizer) whenever the
  // conversation changes, so "x / 128k" always reflects the actual messages + investigation memory.
  useEffect(() => {
    if (messages.length) loadBudget(currentConvId);
  }, [messages.length, currentConvId, loadBudget]);

  // ── Live thinking (drives the Timeline) ──
  const [cotText, setCotText] = useState('');
  const [routeInfo, setRouteInfo] = useState(null);

  // ── Scroll ──
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const messagesAreaRef = useRef(null);
  const messagesEndRef = useRef(null);
  const stickToBottomRef = useRef(true);

  const hasContent = messages.length > 0 || isThinking || isStreaming || isPaused || !!liveInv || !!liveViz;

  const scrollToBottom = useCallback((force = false, instant = false) => {
    const area = messagesAreaRef.current;
    if (!area) return;
    const dist = area.scrollHeight - area.scrollTop - area.clientHeight;
    const shouldStick = force || stickToBottomRef.current || dist < 120;
    if (!shouldStick) return;
    if (instant || liveInv?.running || isStreaming) {
      area.scrollTop = area.scrollHeight;
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [liveInv?.running, isStreaming]);

  useEffect(() => {
    scrollToBottom(false, !!(liveInv?.running || isStreaming));
  }, [messages, streamContent, cotText, isThinking, liveInv, liveViz, scrollToBottom]);

  // Stick while investigation / viz timelines grow.
  useEffect(() => {
    if (!liveInv?.running && !liveViz?.running && !isStreaming) return undefined;
    const area = messagesAreaRef.current;
    if (!area) return undefined;
    const bump = () => {
      if (stickToBottomRef.current) scrollToBottom(true, true);
    };
    const mo = new MutationObserver(bump);
    mo.observe(area, { childList: true, subtree: true, characterData: true });
    bump();
    return () => mo.disconnect();
  }, [liveInv?.running, liveViz?.running, liveInv?.startedAt, liveViz?.startedAt, isStreaming, scrollToBottom]);

  const handleScroll = () => {
    const area = messagesAreaRef.current;
    if (!area) return;
    const dist = area.scrollHeight - area.scrollTop - area.clientHeight;
    setShowScrollBtn(dist > 160);
    stickToBottomRef.current = dist < 80;
  };

  const detachInvestigationUI = useCallback(() => {
    setLiveInv(null);
    setIsThinking(false);
  }, []);

  const tryStartVizPhase = useCallback(() => {
    if (!answerShownRef.current || answerTypingRef.current) return;
    if (!vizStagesRef.current.length || vizPhaseStartedRef.current) return;
    vizPhaseStartedRef.current = true;
    setLiveViz({
      running: true,
      complete: false,
      stages: [...vizStagesRef.current],
      startedAt: Date.now(),
    });
  }, []);

  const finishPendingInvestigation = useCallback(() => {
    mainTimelineDoneRef.current = true;
    const assistant = answerPayloadRef.current;
    if (!assistant || answerShownRef.current) return;
    answerShownRef.current = true;
    pendingAssistantRef.current = null;
    setMessages((m) => [...m, { ...assistant, animate: true }]);
    setLiveInv(null);
    setIsThinking(false);
    answerTypingRef.current = true;
    setAnswerTyping(true);
  }, []);

  const handleAnswerTypingChange = useCallback((typing) => {
    answerTypingRef.current = typing;
    setAnswerTyping(typing);
    if (!typing) {
      setMessages((m) => {
        const last = m.length - 1;
        if (last < 0 || m[last].role !== 'assistant') return m;
        return m.map((msg, i) => (i === last ? { ...msg, animate: false } : msg));
      });
      tryStartVizPhase();
    }
  }, [tryStartVizPhase]);

  const snapshotThreadUI = useCallback((threadId) => {
    if (!threadId) return;
    const msgs = messagesRef.current;
    threadUIRef.current[threadId] = {
      messages: msgs.map((m, i) => {
        const isLastAssistant = m.role === 'assistant'
          && !msgs.slice(i + 1).some((x) => x.role === 'assistant');
        return {
          ...m,
          animate: false,
          vizComplete: m.vizComplete || (isLastAssistant && !!liveViz?.complete),
        };
      }),
      liveInv: liveInv?.running ? { ...liveInv, stages: [...(liveInv.stages || [])] } : null,
      liveViz: liveViz ? { ...liveViz, stages: [...(liveViz.stages || [])] } : null,
      answerTyping: answerTypingRef.current,
      answerShown: answerShownRef.current,
      mainTimelineDone: mainTimelineDoneRef.current,
      vizPhaseStarted: vizPhaseStartedRef.current,
      vizStages: [...vizStagesRef.current],
      answerPayload: answerPayloadRef.current,
      pendingAssistant: pendingAssistantRef.current,
    };
  }, [liveInv, liveViz]);

  const resetTransientUI = useCallback(() => {
    setLiveInv(null);
    setLiveViz(null);
    setAnswerTyping(false);
    answerPayloadRef.current = null;
    answerShownRef.current = false;
    mainTimelineDoneRef.current = false;
    pendingAssistantRef.current = null;
    vizStagesRef.current = [];
    vizPhaseStartedRef.current = false;
    answerTypingRef.current = false;
    setCotText('');
    setRouteInfo(null);
    setStreamContent('');
    setIsThinking(false);
    setIsStreaming(false);
    setIsPaused(false);
  }, []);

  const patchShownAnswer = useCallback((assistant) => {
    setMessages((m) => {
      const idx = m.findIndex((msg) => msg.id === assistant.id);
      if (idx >= 0) {
        const prev = m[idx];
        return m.map((msg, i) => (i === idx ? {
          ...prev,
          content: assistant.content || prev.content,
          animate: prev.animate,
          investigation: assistant.investigation,
        } : msg));
      }
      const last = m.length - 1;
      if (last >= 0 && m[last].role === 'assistant' && m[last].investigation?.kind === 'rjr') {
        return m.map((msg, i) => (i === last ? {
          ...msg,
          content: assistant.content || msg.content,
          investigation: assistant.investigation,
        } : msg));
      }
      return [...m, { ...assistant, animate: false }];
    });
  }, []);

  const finishVizTimeline = useCallback(() => {
    setLiveViz((prev) => (prev ? { ...prev, running: false, complete: true } : null));
    setMessages((m) => {
      const last = m.length - 1;
      if (last < 0 || m[last].role !== 'assistant') return m;
      return m.map((msg, i) => (i === last ? { ...msg, vizComplete: true, animate: false } : msg));
    });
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

  const restoreThreadUI = useCallback((threadId, loadedMessages = []) => {
    resetTransientUI();
    const snap = threadId ? threadUIRef.current[threadId] : null;
    const cached = threadId ? invCacheRef.current[threadId] : null;
    const hasAssistant = (msgs) => msgs.some(
      (m) => m.role === 'assistant' && (m.content || m.investigation),
    );

    if (snap?.messages?.length) {
      const restored = snap.messages.map((m) => ({ ...m, animate: false }));
      const last = restored[restored.length - 1];
      const hasViz = last?.investigation?.result?.visualizations?.length > 0;
      if (hasViz && !snap.liveInv?.running && !snap.liveViz?.running && !snap.answerTyping) {
        restored[restored.length - 1] = { ...last, vizComplete: true };
      }
      setMessages(restored);
      answerShownRef.current = snap.answerShown;
      mainTimelineDoneRef.current = snap.mainTimelineDone;
      vizPhaseStartedRef.current = snap.vizPhaseStarted;
      vizStagesRef.current = snap.vizStages || [];
      answerPayloadRef.current = snap.answerPayload;
      pendingAssistantRef.current = snap.pendingAssistant;
      answerTypingRef.current = snap.answerTyping;
      setAnswerTyping(!!snap.answerTyping);
      if (snap.liveInv?.running) {
        setLiveInv(snap.liveInv);
        setIsThinking(true);
      } else if (snap.liveViz?.running && !snap.answerTyping) {
        setLiveViz(snap.liveViz);
      } else if (snap.vizPhaseStarted && snap.vizStages?.length) {
        setLiveViz({
          running: false,
          complete: true,
          stages: snap.vizStages,
          startedAt: snap.liveViz?.startedAt || Date.now(),
        });
      }
      return;
    }

    const msgs = loadedMessages.map((m) => ({
      ...m,
      animate: false,
      vizComplete: m.vizComplete ?? !!(m.investigation?.result?.visualizations?.length),
    }));
    setMessages(msgs);

    if (hasAssistant(msgs)) {
      if (threadId) delete invCacheRef.current[threadId];
      return;
    }
    if (cached?.pendingAssistant) {
      const merged = [...msgs];
      if (!merged.some((m) => m.role === 'assistant')) {
        merged.push({ ...cached.pendingAssistant, animate: false });
      }
      setMessages(merged);
      delete invCacheRef.current[threadId];
      return;
    }
    if (cached?.running) {
      let merged = msgs;
      if (cached.messages?.length) {
        const dbHasUser = msgs.some((m) => m.role === 'user');
        if (!dbHasUser || msgs.length < cached.messages.length) {
          merged = cached.messages.map((m) => ({ ...m, animate: false }));
        }
      }
      setMessages(merged);
      setLiveInv({
        stages: cached.stages || [],
        running: true,
        query: cached.query,
        startedAt: cached.startedAt,
      });
      setIsThinking(true);
    }
  }, [resetTransientUI]);

  const clearChat = () => {
    resetTransientUI();
    setMessages([]);
  };

  const handleNewChat = () => {
    persistActiveInvestigation(currentConvId);
    snapshotThreadUI(currentConvId);
    clearChat();
    setCurrentConvId(null);
    loadBudget(null);
  };

  const handleSelectConversation = useCallback(async (id) => {
    if (id === currentConvId) return;
    persistActiveInvestigation(currentConvId);
    snapshotThreadUI(currentConvId);
    resetTransientUI();
    setMessages([]);
    setCurrentConvId(id);
    const loadId = ++threadLoadRef.current;
    const rows = await getThreadMessages(id);
    if (loadId !== threadLoadRef.current) return;
    const msgs = rowsToMessages(rows, id);
    restoreThreadUI(id, msgs);
    loadBudget(id);
  }, [currentConvId, loadBudget, persistActiveInvestigation, restoreThreadUI, snapshotThreadUI, resetTransientUI]);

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
    stickToBottomRef.current = true;
    setLiveInv({ stages: [], running: true, query: text, startedAt: t0 });
    mainTimelineDoneRef.current = false;
    answerShownRef.current = false;
    answerPayloadRef.current = null;
    pendingAssistantRef.current = null;
    vizStagesRef.current = [];
    vizPhaseStartedRef.current = false;
    answerTypingRef.current = false;
    setLiveViz(null);
    setAnswerTyping(false);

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
      if (isViewingRun()) {
        setLiveInv((prev) => ({
          ...(prev || {}),
          stages: [...stages],
          running: true,
          query: text,
          startedAt: t0,
          pendingAssistant: prev?.pendingAssistant,
        }));
      }
    };
    const syncVizStages = () => {
      vizStagesRef.current = filterVizStages(stages);
    };
    const flushViz = () => {
      syncCache();
      syncVizStages();
      if (!isViewingRun()) return;
      if (vizPhaseStartedRef.current) {
        setLiveViz((prev) => (prev ? { ...prev, stages: [...vizStagesRef.current] } : prev));
      } else if (answerShownRef.current && !answerTypingRef.current) {
        tryStartVizPhase();
      }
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
        else if (evt.type === 'stage') {
          upsert(evt);
          if (isVizStage(evt)) flushViz();
          else flush();
        }
        else if (evt.type === 'progress') {
          const i = stages.findIndex((s) => s.stage === evt.stage);
          if (i >= 0) {
            stages[i] = { ...stages[i], progress: { done: evt.done, total: evt.total } };
            run.stages = stages;
          }
          if (isVizStage({ stage: evt.stage })) flushViz();
          else flush();
        }
        else if (evt.type === 'answer_ready') {
          const result = evt.result || {};
          const thinkingSeconds = (Date.now() - t0) / 1000;
          const assistant = {
            id: pendingAssistantRef.current?.id || `a-${Date.now()}`,
            role: 'assistant',
            content: result.answer || '',
            animate: true,
            investigation: { kind: 'rjr', stages: [...stages], result, thinkingSeconds },
          };
          answerPayloadRef.current = assistant;
          pendingAssistantRef.current = assistant;
          run.answerReady = true;
          syncCache({ pendingAssistant: assistant });
          if (isViewingRun()) {
            setLiveInv((prev) => ({
              ...(prev || {}),
              stages: [...stages],
              running: true,
              query: text,
              startedAt: t0,
              pendingAssistant: true,
            }));
            if (mainTimelineDoneRef.current) finishPendingInvestigation();
          }
        }
        else if (evt.type === 'final') {
          const result = evt.result || {};
          const isChat = result.route === 'chat';
          const thinkingSeconds = (Date.now() - t0) / 1000;
          if (isChat) {
            const assistant = { id: `a-${Date.now()}`, role: 'assistant', content: result.answer || '', animate: true };
            run.messages = [...run.messages, assistant];
            run.running = false;
            syncCache({ running: false, messages: run.messages });
            if (isViewingRun()) {
              setMessages((m) => [...m, assistant]);
              detachInvestigationUI();
              setLiveViz(null);
            }
          } else {
            const assistant = {
              id: answerPayloadRef.current?.id || pendingAssistantRef.current?.id || `a-${Date.now()}`,
              role: 'assistant',
              content: result.answer || '',
              animate: answerPayloadRef.current?.animate ?? true,
              investigation: { kind: 'rjr', stages: [...stages], result, thinkingSeconds },
            };
            answerPayloadRef.current = assistant;
            pendingAssistantRef.current = assistant;
            run.messages = [...run.messages.filter((m) => m.role !== 'assistant'), assistant];
            run.running = false;
            syncCache({ running: false, messages: run.messages });
            if (isViewingRun()) {
              if (answerShownRef.current) {
                patchShownAnswer(assistant);
                setLiveInv(null);
                setIsThinking(false);
                syncVizStages();
                if (!answerTypingRef.current) tryStartVizPhase();
                else if (vizPhaseStartedRef.current) {
                  setLiveViz((prev) => (prev ? { ...prev, stages: [...vizStagesRef.current] } : prev));
                }
              } else if (mainTimelineDoneRef.current) {
                finishPendingInvestigation();
                patchShownAnswer(assistant);
                syncVizStages();
              } else {
                syncVizStages();
              }
            }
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
            // Keep the local animated answer — DB reload would flash the full text instantly.
            if (pendingAssistantRef.current) return;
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
  }, [isThinking, isStreaming, liveInv, refreshThreads, loadBudget, detachInvestigationUI, upsertConversation, finishPendingInvestigation, finishVizTimeline, patchShownAnswer, tryStartVizPhase, handleAnswerTypingChange]);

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

        {!hasContent ? (
          /* New-chat landing — Atmosphor logo + a centered composer (no example prompts) */
          <div className="empty-stage">
            <WelcomeScreen />
            <ChatInput onSend={sendMessage} disabled={isThinking || isStreaming || !!liveInv || !!liveViz?.running} model={model} tokenBudget={tokenBudget} effort={effort} onEffortChange={setEffort} />
          </div>
        ) : (
          <>
            <div className="chat-scroll-wrapper">
              <div className="chat-container">
                <div className="messages-area" ref={messagesAreaRef} onScroll={handleScroll}>
                  {messages.map((msg, i) => (
                    <Message
                      key={msg.id || `${currentConvId}-${i}`}
                      message={msg}
                      index={i}
                      isLast={i === messages.length - 1 && !isThinking && !isStreaming && !liveInv}
                      onOpenCitation={setOpenCitation}
                      liveVizBuilding={
                        i === messages.length - 1 && !answerTyping && !msg.vizComplete ? liveViz : null
                      }
                      onVizTimelineComplete={finishVizTimeline}
                      onAnswerTypingChange={i === messages.length - 1 ? handleAnswerTypingChange : undefined}
                    />
                  ))}

                  {liveInv && (
                    <div className="message-wrapper message-wrapper--ai">
                      <div className="message-row">
                        <div className="message-bubble message-bubble--ai">
                          <LiveThinking
                            stages={liveInv.stages}
                            startedAt={liveInv.startedAt}
                            onFlowComplete={liveInv.pendingAssistant ? finishPendingInvestigation : undefined}
                          />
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
              </div>

              <CitationDetailPanel citation={openCitation} onClose={() => setOpenCitation(null)} />

              {showScrollBtn && (
                <div className="scroll-bottom-anchor">
                  <div className="scroll-bottom-rail">
                    <button className="scroll-bottom-btn" onClick={() => {
                      stickToBottomRef.current = true;
                      scrollToBottom(true, true);
                    }}>
                      <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                        <path d="M3 5l3.5 3.5L10 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      Scroll to bottom
                    </button>
                  </div>
                </div>
              )}
            </div>

            <ChatInput onSend={sendMessage} disabled={isThinking || isStreaming || !!liveInv || !!liveViz?.running} model={model} tokenBudget={tokenBudget} effort={effort} onEffortChange={setEffort} />
          </>
        )}
      </main>
    </div>
  );
}
