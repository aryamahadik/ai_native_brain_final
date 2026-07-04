'use client';

import { useState, useEffect, useMemo } from 'react';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import './auth/auth.css';

const QUOTES = [
  'Great products begin with a great question.',
  'The sharpest insights hide between your tools.',
  'Connect the dots — that’s where the story lives.',
  'Every event is a sentence; every workspace, a book.',
  'Tip: ask “why is X happening?” to launch a deep investigation.',
  'Data becomes knowledge the moment it’s connected.',
  'Tip: run the AI Brain to turn raw records into a living graph.',
  'Curiosity compounds. Keep asking.',
  'The best decisions are the best-evidenced ones.',
  'Tip: one question can span all 18 of your tools at once.',
  'Signals are everywhere — meaning is the rare part.',
  'Build the map before you walk the territory.',
  'Tip: each workspace keeps its own brain and memory.',
  'Small questions, answered fast, beat big reports, late.',
  'Patterns whisper before they shout — listen early.',
  'Warming up your workspace’s memory…',
];

const KIND = {
  switch: 'Entering workspace',
  create: 'Creating your workspace',
  join: 'Joining workspace',
  signin: 'Welcome back',
  deleting: 'Removing workspace',
};

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener(onChange);
    return () => (mq.removeEventListener ? mq.removeEventListener('change', onChange) : mq.removeListener(onChange));
  }, []);
  return reduced;
}

// Workspace loading screen — a clean, premium Atlassian-style loader (Jira / Confluence): a subtle
// brand-tinted backdrop, a spinning accent ring around the workspace mark, the workspace name, an
// animated action line, and a soft rotating quote. Theme-aware. Same props as before (name, logo,
// slug, kind, phase), so the app wiring is unchanged.
export default function WorkspaceTransition({ name, logo, slug, kind = 'switch', phase = 'in' }) {
  const [qi, setQi] = useState(0);
  const reducedMotion = usePrefersReducedMotion();

  // a stable shuffled order so quotes don't repeat back-to-back across a session
  const order = useMemo(() => {
    const a = QUOTES.map((_, i) => i);
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }, []);

  useEffect(() => {
    const t = setInterval(() => setQi((n) => n + 1), 3400);
    return () => clearInterval(t);
  }, []);

  const quote = QUOTES[order[qi % order.length]];
  const eyebrow = KIND[kind] || KIND.switch;

  return (
    <div
      role="status" aria-live="polite" aria-label={`${eyebrow}: ${name || ''}`}
      className={`wload2${reducedMotion ? ' wload2--still' : ''}`}
      style={{ opacity: phase === 'out' ? 0 : 1 }}
    >
      <div className="wload2__bg" aria-hidden="true" />
      <div className="wload2__center">
        <div className="wload2__mark">
          <span className="wload2__tile" aria-hidden="true">
            <WorkspaceLogo id={logo} seed={slug || name || 'workspace'} size={62} rounded={false} />
          </span>
        </div>
        <div className="wload2__name">{name || 'your workspace'}</div>
        <div className="wload2__action">
          {eyebrow}
          <span className="wload2__dots" aria-hidden="true"><i /><i /><i /></span>
        </div>
        <div key={qi} className="wload2__quote">{quote}</div>
      </div>
    </div>
  );
}
