'use client';

import { useMemo } from 'react';
import './auth.css';

// A premium, cinematic dusk LANDSCAPE — a deep layered mountain range under an accent-tinted
// horizon sun, drifting light, and a soft star field. The palette is self-contained (looks right
// on any theme) while the "sun" + horizon haze are keyed to the user's chosen --accent, so it
// always matches the system colour. Shared by the auth panels (AuthFlow / Onboarding) and the
// workspace loading screen so the whole pre-app experience feels like one place.
export default function AuthScene({ animate = true }) {
  // deterministic star field (stable across SSR/CSR — no hydration mismatch)
  const stars = useMemo(
    () => Array.from({ length: 46 }).map((_, i) => ({
      left: ((i * 137.508) % 100).toFixed(3),
      top: ((i * 47.3) % 48).toFixed(3),
      s: 1 + (i % 3) * 0.7,
      o: (0.2 + (i % 5) * 0.14).toFixed(2),
      d: ((i % 8) * 0.45).toFixed(2),
    })),
    [],
  );

  return (
    <div className={`ascene${animate ? '' : ' ascene--still'}`} aria-hidden="true">
      <div className="ascene__sky" />
      <div className="ascene__stars">
        {stars.map((st, i) => (
          <span
            key={i}
            style={{ left: `${st.left}%`, top: `${st.top}%`, width: st.s, height: st.s, opacity: st.o, animationDelay: `${st.d}s` }}
          />
        ))}
      </div>
      <div className="ascene__sun" />
      <div className="ascene__glow" />
      <div className="ascene__haze" />
      <svg className="ascene__range" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMax slice">
        <path className="ascene__h ascene__h4" d="M0,470 C 240,430 430,472 660,440 C 920,404 1120,452 1440,414 L1440,900 L0,900 Z" />
        <path className="ascene__h ascene__h3" d="M0,556 C 260,512 470,560 720,524 C 980,486 1200,540 1440,506 L1440,900 L0,900 Z" />
        <path className="ascene__h ascene__h2" d="M0,652 C 240,616 500,664 760,628 C 1020,592 1240,646 1440,614 L1440,900 L0,900 Z" />
        <path className="ascene__h ascene__h1" d="M0,760 C 320,724 560,776 840,740 C 1100,708 1280,760 1440,732 L1440,900 L0,900 Z" />
      </svg>
      <div className="ascene__veil" />
    </div>
  );
}
