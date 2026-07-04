'use client';

import { useState, useEffect, useMemo } from 'react';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import AuthScene from './auth/AuthScene';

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

// Full-screen workspace loading scene — a cinematic dusk LANDSCAPE (accent-tinted, matching the
// auth screens) with a premium glass card: the workspace mark in an accent ring, the action, the
// workspace name, a rotating quote, and a sweeping progress bar. Same props as before, so the app
// wiring is unchanged. (Replaces the old pixel-cat walker.)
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
      className={`wload${reducedMotion ? ' wload--still' : ''}`}
      style={{
        opacity: phase === 'out' ? 0 : 1,
        transition: reducedMotion ? 'none' : 'opacity .5s var(--ease, ease)',
      }}
    >
      <AuthScene animate={!reducedMotion} />

      <div className="wload__card">
        <div className="wload__logo">
          <WorkspaceLogo id={logo} seed={slug || name || 'workspace'} size={62} rounded={false} />
        </div>
        <div className="wload__eyebrow">{eyebrow}</div>
        <h1 className="wload__name">{name || 'your workspace'}</h1>
        <div key={qi} className="wload__quote">{quote}</div>
        <div className="wload__track" aria-hidden="true"><i /></div>
      </div>
    </div>
  );
}
