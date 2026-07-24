'use client';
// PhaseNav + StepRail — initiative phase stepper (`.phasenav`/`.phasetab`) and the
// vertical progress rail (`.steprail`/`.step`) (app.css). States: done · current ·
// active. The current-phase dot/number is accent (a sanctioned attention signal).
import React from 'react';
import Icon from '../Icon';

// horizontal numbered phase stepper (Identify → Validate → Decide → Act → Measure)
export function PhaseNav({ phases = [], value, onChange, className = '', ...rest }) {
  return (
    <div className={['phasenav', className].filter(Boolean).join(' ')} {...rest}>
      {phases.map((p, i) => {
        const val = p.value ?? p.label;
        const state = p.state || (val === value ? 'active' : '');
        // `done` is orthogonal to the state token: an ACTIVE tab that is also done keeps its
        // --done class (else the "satisfied" check styling is unreachable while viewing it).
        // `p.current` marks the PIPELINE's live phase independently of `state`, which flips to
        // `active` the moment that tab is opened — which would otherwise erase the "you are
        // here" mark exactly when you look at it. Opt-in: a caller that doesn't pass it is
        // rendered byte-identically to before.
        const cls = ['phasetab', state && `phasetab--${state}`, p.done && state !== 'done' && 'phasetab--done',
          p.current && 'phasetab--iscur']
          .filter(Boolean).join(' ');
        return (
          <button key={val} type="button" className={cls}
            aria-current={state === 'active' ? 'page' : undefined}
            onClick={() => onChange && onChange(val)}>
            {/* `p.icon` (opt-in) gives each phase its OWN glyph — a row of identical ticks
                says a phase is done but never WHICH phase it is. Without it: number + tick. */}
            <span className={`phasetab__i${p.icon ? ' phasetab__i--icon' : ''}`}>
              {p.icon ? <Icon name={p.icon} size={13} /> : p.done ? <Icon name="check" size={10} /> : (p.num ?? i + 1)}
            </span>
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

// vertical dot+line progress rail
export function StepRail({ steps = [], onSelect, className = '', ...rest }) {
  return (
    <div className={['steprail', className].filter(Boolean).join(' ')} {...rest}>
      {steps.map((s, i) => {
        const state = s.state || '';
        const last = i === steps.length - 1;
        return (
          <div key={s.value ?? s.label ?? i} className={['step', state && `step--${state}`].filter(Boolean).join(' ')} onClick={() => onSelect && onSelect(s.value ?? s.label)}>
            <span className="step__rail">
              <span className="step__dot">{state === 'done' ? <Icon name="check" size={11} /> : (s.num ?? i + 1)}</span>
              {!last && <span className="step__line" />}
            </span>
            <span className="step__body">
              <span className="step__t">{s.label}</span>
              {s.meta && <span className="step__m">{s.meta}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}
