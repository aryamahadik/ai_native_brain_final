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

export default function WorkspaceTransition({ name, logo, slug, kind = 'switch', phase = 'in' }) {
  const [qi, setQi] = useState(0);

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
         role="status" aria-live="polite" aria-label={`${eyebrow}: ${name || ''}`}>
      {/* ── the illustrated scene ───────────────────────────────────────────── */}
      <div  aria-hidden="true">
        <div  />
        <div  />
        <div >{Array.from({ length: 26 }).map((_, i) => (
          <span key={i}  />
        ))}</div>
        <div  />
        <div  />
        <div  />
        <Walker />
        <div >{Array.from({ length: 10 }).map((_, i) => (
          <span key={i}  />
        ))}</div>
      </div>

      {/* ── the message panel ───────────────────────────────────────────────── */}
      <div >
        <div >
          <div  aria-hidden="true" />
          <WorkspaceLogo id={logo} seed={slug || name || 'workspace'} size={64} rounded={false} />
        </div>
        <div >{eyebrow}</div>
        <h1 >{name || 'your workspace'}</h1>
        <div  key={qi}>{quote}</div>
        {/* the single, pixel-art loading animation — a retro wave sweeping across pixel blocks */}
        <div  aria-hidden="true">
          {Array.from({ length: 16 }).map((_, i) => (
            <i key={i}  />
          ))}
        </div>
      </div>
    </div>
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

function Walker() {
  const W = 21, H = 16;
  return (
    <div >
      <div  aria-hidden="true"><i /></div>
      <></>
      <div  aria-hidden="true" />
    </div>
  );
}
