'use client';

import { useState, useEffect, useMemo } from 'react';
import { WorkspaceLogo } from '@/lib/workspaceLogos';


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

// Pixel-cat palette — kept as CSS custom properties so a future theme file can override them;
// falls back to real design-system tokens when `--wst-*` isn't defined anywhere yet.
const WST_VARS = {
  '--wst-fur': 'var(--wst-fur, var(--text-2))',
  '--wst-fur-2': 'var(--wst-fur-2, var(--text-3))',
  '--wst-paw': 'var(--wst-paw, var(--text-strong))',
  '--wst-ink': 'var(--wst-ink, var(--text-strong))',
  '--wst-nose': 'var(--wst-nose, var(--accent))',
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
  const animStyle = reducedMotion ? { animation: 'none', transition: 'none' } : undefined;

  return (
    <div
      role="status" aria-live="polite" aria-label={`${eyebrow}: ${name || ''}`}
      style={{
        position: 'fixed', inset: 0, zIndex: 'var(--z-modal, 500)', overflow: 'hidden',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--canvas)', opacity: phase === 'out' ? 0 : 1,
        transition: reducedMotion ? 'none' : 'opacity .5s var(--ease, ease)',
        ...WST_VARS,
      }}
    >
      {/* ── the illustrated scene ───────────────────────────────────────────── */}
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(180deg, var(--bg-elev, var(--canvas)) 0%, var(--canvas) 62%)',
        }} />
        <div style={{
          position: 'absolute', left: '50%', top: '28%', width: 420, height: 420,
          transform: 'translate(-50%,-50%)', borderRadius: '50%',
          background: 'radial-gradient(circle, var(--accent-weak, var(--accent-line)) 0%, transparent 70%)',
          opacity: 0.5, filter: 'blur(2px)',
        }} />
        <div style={{ position: 'absolute', inset: 0 }}>
          {Array.from({ length: 26 }).map((_, i) => {
            const left = (i * 137.5) % 100;
            const top = (i * 61.8) % 55;
            const size = 1 + (i % 3);
            return (
              <span key={i} style={{
                position: 'absolute', left: `${left}%`, top: `${top}%`,
                width: size, height: size, borderRadius: '50%', background: 'var(--text-3)',
                opacity: 0.35 + (i % 4) * 0.12,
              }} />
            );
          })}
        </div>
        <div style={{
          position: 'absolute', left: 0, right: 0, bottom: '18%', height: 90,
          background: 'var(--fill-2, var(--fill))', opacity: 0.5, clipPath: 'polygon(0 40%, 100% 10%, 100% 100%, 0 100%)',
        }} />
        <div style={{
          position: 'absolute', left: 0, right: 0, bottom: '10%', height: 70,
          background: 'var(--fill, var(--hover))', opacity: 0.7, clipPath: 'polygon(0 30%, 100% 0%, 100% 100%, 0 100%)',
        }} />
        <div style={{
          position: 'absolute', left: 0, right: 0, bottom: 0, height: '10%',
          borderTop: '1.5px solid var(--frame)', background: 'var(--bg-elev, var(--canvas))',
        }} />
        <Walker reducedMotion={reducedMotion} />
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: '9%', height: 14, display: 'flex', gap: 6, paddingLeft: '4%' }}>
          {Array.from({ length: 10 }).map((_, i) => (
            <span key={i} style={{
              width: 2, height: 8 + (i % 3) * 3, background: 'var(--text-3)', opacity: 0.5,
              borderRadius: 1, transform: `translateY(${(i % 2) * 2}px)`,
            }} />
          ))}
        </div>
      </div>

      {/* ── the message panel ───────────────────────────────────────────────── */}
      <div style={{
        position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
        textAlign: 'center', gap: 4, padding: '32px 24px', maxWidth: 420,
      }}>
        <div style={{ position: 'relative', width: 84, height: 84, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
          <div aria-hidden="true" style={{
            position: 'absolute', inset: 0, borderRadius: '50%', border: '1.5px solid var(--frame)',
            boxShadow: '0 0 0 8px var(--accent-weak, var(--accent-line))',
          }} />
          <WorkspaceLogo id={logo} seed={slug || name || 'workspace'} size={64} rounded={false} />
        </div>
        <div className="eyebrow eyebrow--accent">{eyebrow}</div>
        <h1 className="h1" style={{ marginTop: 4 }}>{name || 'your workspace'}</h1>
        <div key={qi} className="muted" style={{ fontSize: 'var(--t-sm)', marginTop: 10, minHeight: 20, ...animStyle }}>
          {quote}
        </div>
        {/* the single, pixel-art loading animation — a retro wave sweeping across pixel blocks */}
        <div aria-hidden="true" style={{ display: 'flex', gap: 3, marginTop: 22 }}>
          {Array.from({ length: 16 }).map((_, i) => (
            <PxBar key={i} i={i} reducedMotion={reducedMotion} />
          ))}
        </div>
      </div>

      <style jsx>{`
        @keyframes wst-wave { 0%, 100% { opacity: .22; transform: scaleY(.5); } 50% { opacity: 1; transform: scaleY(1); } }
      `}</style>
    </div>
  );
}

function PxBar({ i, reducedMotion }) {
  return (
    <i style={{
      display: 'block', width: 6, height: 14, background: 'var(--accent)', borderRadius: 1,
      transformOrigin: 'bottom',
      animation: reducedMotion ? 'none' : `wst-wave 1.1s ease-in-out ${(i * 0.07).toFixed(2)}s infinite`,
      opacity: reducedMotion ? 0.7 : undefined,
    }} />
  );
}

/* The walking companion — a PIXEL-ART cat (retro, Mistral-style) that matches the app's pixel
   workspace logos. It walks in place while the world scrolls behind it: the legs alternate between
   two frames for an authentic 2-frame walk cycle, the body pixel-bobs, and a glowing pixel orb
   leads it. Built from a crisp pixel grid; '.' is empty, every other char maps to a colour. */
const PX = 7;                               // size of one pixel cell
const COLORS = {
  f: 'var(--wst-fur)', g: 'var(--wst-fur-2)', o: 'var(--wst-paw)',
  a: 'var(--accent)', e: 'var(--wst-ink)', n: 'var(--wst-nose)',
};
const CAT_BODY = [
  '..ggg................',   // tail tip hooks over (curled, like the reference)
  '..g..................',   // tail
  '..g...........f...f..',   // tail · two pointy ear tips
  '..g..........fgf.fgf.',   // tail · ears with darker inner ear
  '..gg.........ffffffff',   // tail · head
  '...g.........ffffffff',   // tail · head
  '...gg.......ffffffeff',   // tail base · head · eye
  '....ffffffffffffffffn',   // shoulders + head · nose
  '....fgfffgfffgfffffff',   // back with tabby stripes
  '....ffffffffffffffff.',   // body
  '....gggggggggggggg...',   // belly
  '.....gggggggggggg....',   // belly
];
const CAT_LEGS_A = [
  '....oo..oo...oo..oo..',
  '....oo..oo...oo..oo..',
  '....oo..oo...oo..oo..',
  '....oo..oo...oo..oo..',
];
const CAT_LEGS_B = [
  '.....oo..oo.oo.oo....',
  '.....oo..oo.oo.oo....',
  '.....oo..oo.oo.oo....',
  '.....oo..oo.oo.oo....',
];

function renderGrid(rows, yOff = 0) {
  const out = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch && ch !== '.' && ch !== ' ') {
        out.push(
          <rect key={`${x}-${y}`} x={x * PX} y={(y + yOff) * PX} width={PX} height={PX}
                fill={COLORS[ch] || COLORS.f} />,
        );
      }
    }
  });
  return out;
}

function Walker({ reducedMotion }) {
  const W = 21, H = 16;
  return (
    <div style={{
      position: 'absolute', left: '50%', bottom: '18%', transform: 'translateX(-50%)',
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      animation: reducedMotion ? 'none' : 'wst-bob 1.6s ease-in-out infinite',
    }}>
      <div aria-hidden="true" style={{
        width: 10, height: 10, borderRadius: '50%', background: 'var(--accent)', marginBottom: 6,
        boxShadow: '0 0 12px 3px var(--accent-weak, var(--accent-line))',
        animation: reducedMotion ? 'none' : 'wst-orb 1.6s ease-in-out infinite',
      }}><i /></div>
      <svg width={W * PX} height={H * PX} viewBox={`0 0 ${W * PX} ${H * PX}`} shapeRendering="crispEdges" aria-hidden="true">
        <g>{renderGrid(CAT_BODY, 0)}</g>
        <g style={{ animation: reducedMotion ? 'none' : 'wst-legs-a 0.6s steps(1) infinite' }}>{renderGrid(CAT_LEGS_A, CAT_BODY.length)}</g>
        <g style={{ animation: reducedMotion ? 'none' : 'wst-legs-b 0.6s steps(1) infinite' }}>{renderGrid(CAT_LEGS_B, CAT_BODY.length)}</g>
      </svg>
      <div aria-hidden="true" style={{
        width: (W - 6) * PX, height: 6, marginTop: -2, borderRadius: '50%',
        background: 'var(--text-3)', opacity: 0.25, filter: 'blur(1px)',
      }} />
      <style jsx>{`
        @keyframes wst-bob { 0%, 100% { transform: translateX(-50%) translateY(0); } 50% { transform: translateX(-50%) translateY(-3px); } }
        @keyframes wst-orb { 0%, 100% { opacity: .6; transform: scale(.9); } 50% { opacity: 1; transform: scale(1.1); } }
        @keyframes wst-legs-a { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
        @keyframes wst-legs-b { 0%, 49% { opacity: 0; } 50%, 100% { opacity: 1; } }
      `}</style>
    </div>
  );
}
