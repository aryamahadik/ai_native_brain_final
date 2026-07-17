'use client';
// /atmos-lab/timeline — ungated preview harness for the CHAT TIMELINE redesign. Renders the REAL
// ChatView with scripted fixture messages so the timeline can be eyeballed in every state (a LIVE code
// turn, a settled code turn, a live investigation, a scrape-status widget) without a backend/login.
// Toggle theme + which fixture with the buttons. This file is a dev preview only.
import React, { useState } from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import ChatView from '../../../components/chat/ChatView';

// ── fixtures ──────────────────────────────────────────────────────────────────
// The REAL backend shape: code_read carries a `lines:[{n,t}]` array (used to render the old <pre> dump),
// code_search carries `hits:[{file,line,text}]`, code_list carries `entries`. Compact summaries ride on
// badge fields (total_lines/start_line/end_line, matches/match_files). This exercises the heavy-box path
// so the preview proves those dumps are now suppressed while the compact rows/badges remain.
const codeSteps = (running) => {
  const s = [
    { kind: 'code_search', query: '/api/chat/complete', tool: 'ripgrep', ms: 210, matches: 4, match_files: 2,
      hits: [{ file: 'server.py', line: 12577, text: '@app.post("/api/chat/complete")' }, { file: 'frontend/lib/chatComplete.js', line: 14, text: 'fetch(`${API}/api/chat/complete`' }] },
    { kind: 'code_semantic', query: 'chat completion endpoint', ms: 640, out: { kind: 'chunks', n: 6, files: 3 } },
    { kind: 'code_read', path: 'server.py', start_line: 12570, end_line: 12640, total_lines: 18902, ms: 120,
      lines: [{ n: 12577, t: '@app.post("/api/chat/complete")' }, { n: 12578, t: 'async def chat_complete(req: ChatReq):' }, { n: 12579, t: '    msgs = _build_agent_msgs(req)' }] },
    { kind: 'code_list', path: 'agentloop', ms: 60, entries: ['loop.py', 'registry.py', 'prompts.py', 'tools_code.py', 'tools_web.py'] },
    { kind: 'code_read', path: 'agentloop/loop.py', start_line: 400, end_line: 520, total_lines: 1204, ms: 150,
      lines: [{ n: 400, t: 'def run(spec, msgs, tool_names, trace, cancel_fn):' }, { n: 401, t: '    for round in range(max_turns):' }] },
    { kind: 'code_trace', symbol: 'chat_complete', defs_n: 1, callers_n: 3, callees_n: 8, ms: 300 },
    { kind: 'code_read', path: 'agentloop/tools_code.py', ms: 110 },  // no lines/badge → falls back to compact detail
  ];
  return running ? s : s.concat([{ kind: 'code_read', path: 'frontend/lib/chatComplete.js', start_line: 1, end_line: 40, total_lines: 96, ms: 95,
    lines: [{ n: 14, t: "  const r = await fetch(`${API}/api/chat/complete`, {" }] }]);
};

// TOOL PHASE: streaming, steps flowing, NO answer text yet → the timeline is LIVE (spinner on the tail).
// Per the single-LLM loop, `content` is terminal, so during the tool phase m.text is genuinely empty.
const liveCode = {
  id: 'm-live-code', role: 'assistant', streaming: true, isCodeTurn: true, ranTools: true, willRunTools: true,
  startedAt: (typeof Date !== 'undefined' ? Date.now() - 8000 : 0),
  routeThought: 'The user is asking where an endpoint lives in the codebase — a code-analysis turn.',
  lookupSteps: codeSteps(true),
  flow: [
    { kind: 'think', text: 'This is about the code, so I should search the repository, not the web.' },
    ...codeSteps(true).map((s) => ({ kind: 'step', step: s })),
    { kind: 'think', text: 'Now reading the handler to confirm the exact line.' },
    { kind: 'step', step: { kind: 'code_search', query: 'def chat_complete', tool: 'ripgrep' } },  // the RUNNING tail → spinner
  ],
};
// ANSWER PHASE (the reported bug): still streaming, tools already ran, and the FINAL answer is now
// streaming. The timeline MUST have settled — no spinner can coexist with a generating answer.
const answeringCode = {
  ...liveCode, id: 'm-answering-code', thinkMs: 73000,   // thinking froze when the answer began (real flow: onContent)
  text: 'The `/api/chat/complete` endpoint is defined in **server.py:12577** — the decorator on line 12577 and `def chat_complete(req)` on 12578. It streams the assistant reply over SSE, and the frontend calls it',
};

// BIG settled code turn (the user's security-audit scenario): many reads/lists interspersed with
// reasoning. Reproduces the old DOUBLE "Explored" (outer trace + a nested "Explored · 13 steps" group).
// After the flatten fix it must render as ONE "Explored the codebase · 13 steps" with FLAT steps.
const auditFlow = [
  { kind: 'think', text: 'The user is asking me to look at the codebase and find security risks. This is a code investigation task — they want me to examine the codebase for security vulnerabilities. Let me start by getting an overview of the codebase structure first, then search for common security issues.' },
  { kind: 'step', step: { kind: 'code_outline', path: '.', entries: ['server.py', 'brain', 'memory', 'webtool', 'auth', 'frontend'], ms: 90 } },
  { kind: 'think', text: 'Let me explore more of the codebase to understand the structure better, especially the backend code and any security-related files' },
  { kind: 'step', step: { kind: 'code_list', path: 'memory', entries: ['store.py', 'facts.py', 'embed.py', 'episodic.py', 'casefiles.py'], ms: 60 } },
  { kind: 'step', step: { kind: 'code_list', path: 'webtool', entries: ['search.py', 'agent.py', 'config.py', 'rerank.py'], ms: 55 } },
  { kind: 'think', text: 'Let me look at some key files that might have security issues. I\'ll start with the webtool since it handles web search and scraping, and the memory module which handles data storage.' },
  { kind: 'step', step: { kind: 'code_read', path: 'webtool/search.py', start_line: 1, end_line: 300, total_lines: 619, ms: 120, lines: [{ n: 1, t: 'import httpx, os' }, { n: 2, t: 'SEARXNG = os.environ["SEARXNG_URL"]' }] } },
  { kind: 'step', step: { kind: 'code_read', path: 'webtool/agent.py', start_line: 1, end_line: 296, total_lines: 890, ms: 150, lines: [{ n: 1, t: 'def _run_single(spec, msgs):' }] } },
  { kind: 'think', text: 'Let me continue looking at the codebase, particularly the security-related files and the memory/store modules which might handle user data.' },
  { kind: 'step', step: { kind: 'code_read', path: 'webtool/config.py', start_line: 1, end_line: 149, total_lines: 212, ms: 110, lines: [{ n: 1, t: 'WEB_ENABLED = True' }] } },
  { kind: 'step', step: { kind: 'code_read', path: 'memory/store.py', start_line: 1, end_line: 200, total_lines: 405, ms: 95, lines: [{ n: 1, t: 'def arcade(db=None):' }] } },
  { kind: 'step', step: { kind: 'code_read', path: 'auth/middleware.py', start_line: 1, end_line: 120, total_lines: 260, ms: 88, lines: [{ n: 51, t: 'ATMOS_INTERNAL_TOKEN = os.environ.get(...)' }] } },
  { kind: 'step', step: { kind: 'code_search', query: 'auth|authentication|authorization|jwt|token|session|cookie', tool: 'ripgrep', matches: 30, match_files: 5, ms: 70, hits: [
    { file: 'initiatives/source_links.py', line: 38, text: 'def build_source_url(integration, stream, external_id, payload, auth=None):' },
    { file: 'initiatives/source_links.py', line: 39, text: '"""auth = {subdomain, cloud_id, cloud_domain, workspace} for this integration (from the connection)"""' },
    { file: 'initiatives/source_links.py', line: 42, text: 'auth = auth if isinstance(auth, dict) else {}' },
    { file: 'initiatives/source_links.py', line: 49, text: 'sub = auth.get("subdomain") or auth.get("workspace") or auth.get("cloud_id")' },
    { file: 'livekit_agent/agent.py', line: 10, text: 'MEETING_AGENT_TOKEN  (== the app\'s MEETING_AGENT_TOKEN) — shared secret for the join handshake' },
  ] } },
  { kind: 'step', step: { kind: 'code_read', path: 'server.py', start_line: 1540, end_line: 1560, total_lines: 18902, ms: 130, lines: [{ n: 1547, t: '@app.post("/api/webscrape/search")' }, { n: 1548, t: 'async def webscrape_search(req):' }] } },
  { kind: 'step', step: { kind: 'code_read', path: 'iam/authz.py', start_line: 1, end_line: 90, total_lines: 180, ms: 92, lines: [{ n: 71, t: '"webscrape.use": {...}' }] } },
  { kind: 'step', step: { kind: 'code_read', path: 'server.py', start_line: 40, end_line: 80, total_lines: 18902, ms: 78, lines: [{ n: 53, t: 'ATMOS_INTERNAL_TOKEN = ...' }] } },
  { kind: 'step', step: { kind: 'code_read', path: 'brain/read/kg_worker.py', start_line: 1, end_line: 60, total_lines: 340, ms: 84, lines: [{ n: 1, t: 'from fastapi import FastAPI' }] } },
];
const doneAudit = {
  id: 'm-done-audit', role: 'assistant', streaming: false, isCodeTurn: true, ranTools: true, thinkMs: 73000,
  routeThought: 'The user is asking me to look at the codebase and find security risks — a code-analysis turn.',
  text: "Based on my review of the codebase, here are the key security risks I identified:\n\n## Critical Security Risks\n\n**1. Missing Authorization on Web Scraping Endpoints — HIGH.** The `/api/webscrape/*` endpoints [server.py:1547] rely solely on the session check, so any authenticated user can invoke web scraping regardless of the `webscrape.use` permission.\n\n**2. Insufficient Loopback Validation for Internal Agent Calls — HIGH.** The `ATMOS_INTERNAL_TOKEN` mechanism [server.py:53] allows internal calls to bypass workspace scoping.",
  flow: auditFlow,
  citations: null,
};
const doneCode = {
  id: 'm-done-code', role: 'assistant', streaming: false, isCodeTurn: true, ranTools: true, thinkMs: 3120,
  routeThought: 'Code-analysis turn — search the connected repository.',
  text: 'The `/api/chat/complete` endpoint is defined in **server.py:12577** — the decorator `@app.post("/api/chat/complete")` on line 12577 and `def chat_complete(req)` on 12578. It streams the assistant reply over SSE.\n\nThe frontend calls it from `frontend/lib/chatComplete.js:14`.',
  lookupSteps: codeSteps(false),
  flow: [
    { kind: 'think', text: 'This is about the code, so I search the repository.' },
    ...codeSteps(false).map((s) => ({ kind: 'step', step: s })),
  ],
  citations: null,
};

const liveInv = {
  id: 'm-inv', role: 'assistant', kind: 'investigation', streaming: true,
  startedAt: (typeof Date !== 'undefined' ? Date.now() - 42000 : 0),
  reasoning: 'Checkout conversion has dropped since the v2.2.1 release. Tracing the failing promo path across Sentry, Mixpanel and the deploy.',
  stages: [
    { key: 'R1', title: 'Decompose the question', t: 3, detail: '4 sub-questions', done: true },
    { key: 'R4', title: 'Recall relevant nodes', t: 12, detail: '144 candidates', done: true },
    { key: 'R5', title: 'Node-Jury scoring', t: 28, detail: 'jury voting…', done: false },
  ],
  result: null,
};

// THE BUG SCENARIO: a settled investigation whose RESULT never relayed (cut-off/contended run), but the
// agent produced a woven answer as m.text. The fallback must render m.text so the turn isn't answerless.
const invNoResult = {
  id: 'm-inv-nores', role: 'assistant', kind: 'investigation', streaming: false, thinkMs: 61000,
  stages: [
    { key: 'R1', title: 'Decompose the question', t: 3, detail: '4 sub-questions', done: true },
    { key: 'R5', title: 'Node-Jury scoring', t: 28, detail: '144 → 92 survivors', done: true },
    { key: 'R10', title: 'Cited synthesis', t: 55, detail: 'composing…', done: true },
  ],
  result: null,
  text: 'Checkout conversion dropped after **v2.2.1**. The strongest signal is a `PromoValidationError` spike on the checkout service, concentrated in the promo-code path, correlating with the deploy window. I could not fully assemble the cited case file this run, but the evidence points at the v2.2.1 promo validation change as the root cause.',
};

const scrapeTurn = {
  id: 'm-scrape', role: 'assistant', streaming: false, ranTools: true, thinkMs: 1800,
  text: 'The scrape is running now — I’ll collect public reviews and summarize them when it finishes.',
  lookupSteps: [{ kind: 'scrape_search', title: 'Search sources', d: 'jiffy shirts reviews', ms: 900, sources: ['reddit.com', 'trustpilot.com', 'bbb.org'], count: 128 }],
  flow: [{ kind: 'step', step: { kind: 'scrape_search', title: 'Search sources', d: 'jiffy shirts reviews', ms: 900, count: 128 } }],
  widgets: [{
    id: 'w-scrape', kind: 'spec',
    spec: {
      title: '🌐 Web scrape · running',
      subtitle: 'jiffy shirts reviews',
      kpis: [{ label: 'Status', value: 'RUNNING' }, { label: 'Items', value: 41 }, { label: 'Pages', value: 3 }, { label: 'Sources', value: 6 }],
      table: { headers: ['Source', 'Items', 'Latest'], rows: [['reddit.com', '18', '2m ago'], ['trustpilot.com', '14', '3m ago'], ['jiffyshirts.com', '9', '5m ago']] },
    },
  }],
};

const FIXTURES = {
  'Live code': [{ id: 'u1', role: 'user', text: 'in my codebase, which file defines /api/chat/complete?' }, liveCode],
  'Answering': [{ id: 'u1b', role: 'user', text: 'in my codebase, which file defines /api/chat/complete?' }, answeringCode],
  'Done code': [{ id: 'u2', role: 'user', text: 'in my codebase, which file defines /api/chat/complete?' }, doneCode],
  'Audit': [{ id: 'u2b', role: 'user', text: 'audit my codebase for security risks' }, doneAudit],
  'Investigation': [{ id: 'u3', role: 'user', text: 'why are checkouts dropping since v2.2.1?' }, liveInv],
  'InvNoResult': [{ id: 'u3b', role: 'user', text: 'why are checkouts dropping?' }, invNoResult],
  'Scrape': [{ id: 'u4', role: 'user', text: 'scrape reviews for jiffy shirts' }, scrapeTurn],
  'All': [
    { id: 'u1', role: 'user', text: 'which file defines /api/chat/complete?' }, doneCode,
    { id: 'u3', role: 'user', text: 'why are checkouts dropping?' }, liveInv,
    { id: 'u4', role: 'user', text: 'scrape reviews for jiffy shirts' }, scrapeTurn,
  ],
};

export default function TimelinePreview() {
  const [theme, setTheme] = useState('dark');
  const [fx, setFx] = useState('Live code');
  const [settled, setSettled] = useState(false); // drive a live→settled transition on the SAME message id
  const noop = () => {};
  // When "Settle" is on for the Live-code fixture, flip the live turn to settled IN PLACE (same id) so the
  // Trace observes the real live→settled edge — the exact case the collapse-by-default fix targets.
  const messages = (fx === 'Live code' && settled)
    ? [FIXTURES['Live code'][0], { ...liveCode, streaming: false, thinkMs: 13120 }]
    : FIXTURES[fx];
  const isLivePhase = (fx.startsWith('Live') && !settled) || fx === 'Answering' || fx === 'Investigation' || fx === 'All';
  return (
    <AtmosProvider>
      <div style={{ position: 'fixed', top: 8, right: 8, zIndex: 9999, display: 'flex', gap: 6, flexWrap: 'wrap', background: 'var(--bg)', padding: 6, border: '1px solid var(--hairline)', borderRadius: 8 }}>
        {Object.keys(FIXTURES).map((k) => (
          <button key={k} onClick={() => { setFx(k); setSettled(false); }} style={{ fontSize: 11, padding: '3px 8px', border: '1px solid var(--hairline)', borderRadius: 6, background: fx === k ? 'var(--accent)' : 'transparent', color: fx === k ? '#fff' : 'var(--text-2)', cursor: 'pointer' }}>{k}</button>
        ))}
        <button onClick={() => setSettled((s) => !s)} style={{ fontSize: 11, padding: '3px 8px', border: '1px solid var(--hairline)', borderRadius: 6, background: settled ? 'var(--accent)' : 'transparent', color: settled ? '#fff' : 'var(--text-2)', cursor: 'pointer' }}>Settle</button>
        <button onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} style={{ fontSize: 11, padding: '3px 8px', border: '1px solid var(--hairline)', borderRadius: 6, background: 'transparent', color: 'var(--text-2)', cursor: 'pointer' }}>{theme}</button>
      </div>
      <ChatView
        thread={{ id: 't-preview', title: 'Timeline preview', messages }}
        loading={false} busy={isLivePhase}
        model="deepseek-v4-flash" models={[]} theme={theme}
        onSend={noop} onStop={noop} onModelChange={noop} onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        userName="Arya" onNavigate={noop} feedback={{}} onFeedback={noop}
      />
    </AtmosProvider>
  );
}
