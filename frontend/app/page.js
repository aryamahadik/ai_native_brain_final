'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import './App.css';
import MasterPanel from '@/components/MasterPanel';
import Sidebar from '@/components/Sidebar';
import WelcomeScreen from '@/components/WelcomeScreen';
import Message from '@/components/Message';
import ChatInput from '@/components/ChatInput';
import Timeline from '@/components/Timeline';
import CitationDetailPanel from '@/components/CitationDetailPanel';
import IntegrationsPage from '@/components/IntegrationsPage';
import GraphPage from '@/components/GraphPage';
import { runChat } from '@/lib/chatStream';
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

  // ── Chat ──
  const [messages, setMessages] = useState([]);
  const [isThinking, setIsThinking] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamContent, setStreamContent] = useState('');
  const [isPaused, setIsPaused] = useState(false);
  const [tokenBudget, setTokenBudget] = useState(MOCK_TOKEN_BUDGET);
  const [openCitation, setOpenCitation] = useState(null);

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

  const hasContent = messages.length > 0 || isThinking || isStreaming || isPaused;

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

  const clearChat = () => {
    setMessages([]);
    setCotText('');
    setRouteInfo(null);
    setStreamContent('');
    setIsThinking(false);
    setIsStreaming(false);
    setIsPaused(false);
  };

  const handleNewChat = () => {
    clearChat();
    setCurrentConvId(null);
    loadBudget(null);
  };

  const handleSelectConversation = useCallback(async (id) => {
    if (id === currentConvId) return;
    clearChat();
    setCurrentConvId(id);
    const rows = await getThreadMessages(id);
    setMessages(rows.map((m, i) => ({
      id: m.id || `m-${i}`,
      role: m.role,
      content: m.text || '',
      investigation: parseInvestigation(m.investigation),
      attachments: parseInvestigation(m.attachments) || [],
    })));
    loadBudget(id);
  }, [currentConvId, loadBudget]);

  const handleDeleteConversation = useCallback(async (id) => {
    await deleteThread(id);
    if (id === currentConvId) handleNewChat();
    refreshThreads();
  }, [currentConvId, refreshThreads]);

  const sendMessage = useCallback((text, attachments = []) => {
    if ((!text && attachments.length === 0) || isThinking || isStreaming) return;
    const attMeta = attachments.map((a) => ({ name: a.name, kind: a.kind, size: a.size }));
    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: text, attachments: attMeta };
    const history = [...messages, userMsg].map((m) => ({ role: m.role, content: m.content }));
    setMessages((m) => [...m, userMsg]);
    setCotText('');
    setRouteInfo(null);
    setStreamContent('');
    setIsPaused(false);
    setIsThinking(true);

    let cot = '';
    let answer = '';
    let route = null;

    const finish = (assistant) => {
      setIsStreaming(false);
      setIsThinking(false);
      setMessages((m) => [...m, assistant]);
      setStreamContent('');
      setCotText('');
      setRouteInfo(null);
    };

    runChat({
      messages: history,
      effort,
      threadId: currentConvId,
      attachments,
      onEvent: (evt) => {
        switch (evt.type) {
          case 'thread': setCurrentConvId(evt.thread_id); refreshThreads(); break;
          case 'thinking_start': setIsThinking(true); break;
          case 'cot_delta': cot += evt.text; setCotText(cot); break;
          case 'route_picked': route = evt; setRouteInfo(evt); break;
          case 'content_start': setIsThinking(false); setIsStreaming(true); break;
          case 'content': answer += evt.delta; setStreamContent(answer); break;
          case 'done':
            finish({
              id: `a-${Date.now()}`,
              role: 'assistant',
              content: answer || '_(no answer returned)_',
              investigation: {
                cotText: cot,
                route: route?.route,
                tools: route?.tools || [],
                integrations: route?.integrations || [],
                reason: route?.reason,
                thinkingSeconds: evt.thinkingSeconds,
              },
            });
            refreshThreads();
            if (evt.token_budget) setTokenBudget(evt.token_budget);
            break;
          case 'error':
            finish({ id: `e-${Date.now()}`, role: 'assistant', content: `⚠️ ${evt.message}`, isError: true });
            break;
          default: break;
        }
      },
      onError: (msg) => finish({ id: `e-${Date.now()}`, role: 'assistant', content: `⚠️ ${msg}`, isError: true }),
    });
  }, [messages, currentConvId, isThinking, isStreaming, effort, refreshThreads]);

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
                    isLast={i === messages.length - 1 && !isThinking && !isStreaming}
                    onOpenCitation={setOpenCitation}
                  />
                ))}

                {(isThinking || isPaused) && !isStreaming && (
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

        <ChatInput onSend={sendMessage} disabled={isThinking || isStreaming} model={model} tokenBudget={tokenBudget} effort={effort} onEffortChange={setEffort} />
      </main>
    </div>
  );
}
