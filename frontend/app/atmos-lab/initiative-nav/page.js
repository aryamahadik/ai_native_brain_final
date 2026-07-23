'use client';
/* /atmos-lab/initiative-nav — focused preview of the initiative detail HEADER CARD
   (identity · vitals strip · phase nav), rebuilt 2026-07-22 as ONE rounded surface
   (the integration-detail dhead pattern).

   Deliberately NOT the whole InitiativesPage: that needs a live initiative, members,
   products and every phase view behind it. This renders the real `.iv-dhcard` markup
   (DetailHeader's structure copied verbatim, avatars stubbed) and the real PhaseNav
   against the real stylesheet, at each interesting progress state. */
import React, { useState } from 'react';
import { AtmosProvider, PhaseNav, Icon } from '../../../components/atmos-ui';
import ArcMeter from '../../../components/initiatives/ArcMeter';
import '../../../components/initiatives/initiatives.css';

const STAGES = ['Identify', 'Validate', 'Decide', 'Act', 'Measure'];

function FakeAvatar({ name, size = 26 }) {
  return (
    <span aria-hidden="true" style={{
      width: size, height: size, borderRadius: '50%', flex: 'none',
      background: 'var(--fill-2)', color: 'var(--text-2)',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      fontSize: 10, fontWeight: 600,
    }}>{(name || '?').slice(0, 1)}</span>
  );
}

function InitiativeNav({ tab, onTab, stageIdx, complete }) {
  const phases = STAGES.map((label, i) => ({
    value: label,
    label,
    num: i + 1,
    done: complete || i < stageIdx,
    state: tab === label ? 'active' : (complete || i < stageIdx) ? 'done' : i === stageIdx ? 'current' : '',
  }));
  return (
    <nav className="iv-nav" aria-label="Initiative">
      <button type="button" className={`iv-nav__view${tab === 'Overview' ? ' is-on' : ''}`}
        onClick={() => onTab('Overview')}>
        <Icon name="home" size={14} /><span>Overview</span>
      </button>
      <span className="iv-nav__sep" aria-hidden="true" />
      <PhaseNav className="iv-nav__phases" phases={phases} value={tab} onChange={onTab} />
      <span className="iv-nav__sep" aria-hidden="true" />
      <button type="button" className={`iv-nav__view iv-nav__view--aux${tab === 'Files' ? ' is-on' : ''}`} title="Files"
        onClick={() => onTab('Files')}>
        <Icon name="file" size={14} /><span>Files</span>
      </button>
      <button type="button" className={`iv-nav__view iv-nav__view--aux${tab === 'Discussion' ? ' is-on' : ''}`} title="Discussion"
        onClick={() => onTab('Discussion')}>
        <Icon name="inbox" size={14} /><span>Discussion</span>
      </button>
      <button type="button" className={`iv-nav__view iv-nav__view--aux${tab === 'Activity' ? ' is-on' : ''}`} title="Activity"
        onClick={() => onTab('Activity')}>
        <Icon name="activity" size={14} /><span>Activity</span>
      </button>
    </nav>
  );
}

function HeaderCard({ tab, onTab, stageIdx, complete }) {
  const stageLabel = complete ? 'Complete' : STAGES[Math.min(stageIdx, 4)];
  return (
    <div className="iv-dhcard">
      <header className="iv-dh">
        <div className="iv-dh-top">
          <div className="iv-dh-title-col">
            <div className="eyebrow iv-dh-eyebrow">
              <span className="iv-dh-code">IN-5</span>
              <span className="iv-dh-eyebrow-sep" aria-hidden="true" />
              Problem initiative
            </div>
            <div className="iv-dh-name">Promo-code validation defect causing checkout abandonment</div>
            <div className="iv-dh-metastrip">
              <span className="iv-ms-item iv-ms-type is-problem"><span className="iv-ms-tdot" />Problem</span>
              <span className="iv-ms-div" />
              <span className="iv-ms-item iv-ms-product"><span className="iv-ms-pdot" style={{ background: '#5b6ee1' }} />Atmos AI</span>
              <span className="iv-ms-div" />
              <span className="iv-ms-item iv-ms-impact iv-ms-impact--high">
                <span className="iv-ms-bars iv-ms-bars--high" aria-hidden="true"><i className="on" /><i className="on" /><i className="on" /></span>
                High impact
              </span>
            </div>
          </div>
          <div className="iv-dh-people">
            <button type="button" className="iv-ms-owner iv-ms-owner--btn" title="Change owner">
              <FakeAvatar name="Platform Admin" />
              <span className="iv-ms-owner-txt">
                <span className="iv-ms-owner-k">Owner</span>
                <span className="iv-ms-owner-n">Platform Admin</span>
              </span>
              <Icon name="chevDown" size={12} />
            </button>
            <span className="iv-ms-owner">
              <FakeAvatar name="Platform Admin" />
              <span className="iv-ms-owner-txt">
                <span className="iv-ms-owner-k">Reporter</span>
                <span className="iv-ms-owner-n">Platform Admin</span>
              </span>
            </span>
          </div>
        </div>
        <div className="iv-vitals">
          <button className="iv-vital iv-vital--link" type="button">
            <span className="iv-vital__l">Signals</span>
            <span className="iv-vital__v iv-vital__v--accent">96</span>
            <span className="iv-vital__s">captured evidence <Icon name="arrowR" size={10} /></span>
          </button>
          <div className="iv-vital">
            <span className="iv-vital__l">Confidence</span>
            <span className="iv-vital__v">77%</span>
            <span className="iv-vital__s">
              <span className="iv-vital__meter" aria-hidden="true"><i style={{ width: '77%' }} /></span>
            </span>
          </div>
          <div className="iv-vital">
            <span className="iv-vital__l">Phase</span>
            <span className="iv-vital__v iv-vital__v--sm">{stageLabel}</span>
            <span className="iv-vital__s">
              <span className="iv-ladder" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <i key={idx} className={complete || idx < stageIdx ? 'done' : idx === stageIdx ? 'cur' : ''} />
                ))}
              </span>{' '}
              {complete ? 5 : Math.min(stageIdx + 1, 5)} of 5
            </span>
          </div>
          <div className="iv-vital">
            <span className="iv-vital__l">Mode</span>
            <span className="iv-vital__v iv-vital__v--sm iv-vital__v--mode">
              <span className="dot" style={{ background: 'var(--info)' }} />
              Tracking
            </span>
            <span className="iv-vital__s">lifecycle</span>
          </div>
        </div>
      </header>
      <InitiativeNav tab={tab} onTab={onTab} stageIdx={stageIdx} complete={complete} />
    </div>
  );
}

function Case({ title, stageIdx, complete, initial }) {
  const [tab, setTab] = useState(initial || 'Overview');
  return (
    <section style={{ marginBottom: 34 }}>
      <div className="eyebrow" style={{ marginBottom: 10 }}>{title}</div>
      <HeaderCard tab={tab} onTab={setTab} stageIdx={stageIdx} complete={complete} />
      <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>Selected: <b className="strong">{tab}</b></div>
    </section>
  );
}

export default function InitiativeNavPreview() {
  return (
    <AtmosProvider>
      <div className="app atmos-app" data-route="initiatives" data-collapsed="0">
        <main className="main">
          <div className="view">
            <div className="view__pad view__pad--wide atmos-ui iv-page">
              <h1 style={{ marginBottom: 26 }}>Initiative header card</h1>
              <Case title="IN PROGRESS · currently on Act" stageIdx={3} initial="Act" />
              <Case title="EARLY · currently on Identify" stageIdx={0} initial="Overview" />
              <Case title="SHIPPED · every phase complete" stageIdx={4} complete initial="Measure" />

              <section style={{ marginBottom: 34 }}>
                <div className="eyebrow" style={{ marginBottom: 10 }}>METRIC STRIP · one divided panel</div>
                <div className="iv-ov-metrics">
                  <div className="iv-ov-metric iv-ov-metric--ns">
                    <span className="iv-ov-metric-role">North star</span>
                    <span className="iv-ov-metric-name">Add-to-Cart to Purchase Conversion Rate</span>
                    <span className="iv-ov-metric-row">
                      <span className="iv-ov-metric-v">38.2%</span>
                      <span className="iv-ov-metric-d iv-ov-metric-d--bad">-12.5pp<i>vs prior</i></span>
                    </span>
                  </div>
                  <div className="iv-ov-metric">
                    <span className="iv-ov-metric-role">Supporting</span>
                    <span className="iv-ov-metric-name">Add-to-Cart to View Product Rate</span>
                    <span className="iv-ov-metric-row">
                      <span className="iv-ov-metric-v">64%</span>
                      <span className="iv-ov-metric-d iv-ov-metric-d--good">+2.3pp<i>vs prior</i></span>
                    </span>
                  </div>
                  <div className="iv-ov-metric">
                    <span className="iv-ov-metric-role">Supporting</span>
                    <span className="iv-ov-metric-name">Purchase to View Product Rate</span>
                    <span className="iv-ov-metric-row">
                      <span className="iv-ov-metric-v">21%</span>
                      <span className="iv-ov-metric-d iv-ov-metric-d--neutral">0.0pp<i>vs prior</i></span>
                    </span>
                  </div>
                  <div className="iv-ov-metric iv-ov-metric--ext iv-ov-metric--empty">
                    <span className="iv-ov-metric-role">External</span>
                    <span className="iv-ov-metric-name">Negative external mentions</span>
                    <span className="iv-ov-metric-row">
                      <span className="iv-ov-metric-v">—</span>
                      <span className="iv-ov-metric-sub">Awaiting external data</span>
                    </span>
                  </div>
                </div>
              </section>

              <section style={{ marginBottom: 34 }}>
                <div className="eyebrow" style={{ marginBottom: 10 }}>AI PROBLEM STATEMENT + DETAIL HERO</div>
                <section className="iv-idps">
                  <div className="iv-idps-top"><span className="iv-id-eyebrow2">AI PROBLEM STATEMENT</span></div>
                  <p className="iv-idps-lead">Introduced a defect in the promo-code validation step at checkout that causes PromoValidationError and silently rejects valid promo codes</p>
                  <div className="iv-idps-meta">
                    <span className="iv-idps-mi"><span className="iv-idps-ml">Who</span> The release engineering team responsible for the v2.2.1v release</span>
                    <span className="iv-idps-mi"><span className="iv-idps-ml">When</span> Starting with the v2.2.1v release on May 16, 2026</span>
                    <span className="iv-idps-mi"><span className="iv-idps-ml">Impact</span> Checkout abandonment, reducing successful checkouts and revenue</span>
                  </div>
                  <div className="iv-idps-foot"><Icon name="spark" size={11} /> Synthesized from <b>96</b> signals across <b>12</b> sources</div>
                </section>
                <div style={{ height: 14 }} />
                <div className="detail-hero iv-hero">
                  <div className="iv-hero-eyerow">
                    <span className="iv-hero-code">IN-5-H1</span>
                    <span className="iv-hero-sep" aria-hidden="true" />
                    <span className="iv-hero-status" style={{ color: 'var(--accent)' }}><span className="dot" style={{ background: 'var(--accent)' }} />Leading</span>
                    <span className="iv-hero-flag iv-hero-flag--accent"><Icon name="target" size={11} /> Anchored</span>
                    <span className="iv-hero-flag">From investigation</span>
                  </div>
                  <h2 className="iv-hero-t">The v2.2.1v release introduced a defect in the promo-code validation step at checkout that throws a PromoValidationError and silently rejects valid promo codes, causing users to abandon checkout.</h2>
                </div>
              </section>

              <section style={{ marginBottom: 34 }}>
                <div className="eyebrow" style={{ marginBottom: 10 }}>RAIL CARDS · flow + team + signal summary</div>
                <div style={{ display: 'grid', gridTemplateColumns: '300px 300px', gap: 14, alignItems: 'start' }}>
                  <div className="iv-ov-rail-card iv-ov-rail-combined">
                    <div className="iv-ov-rail-group">
                      <span className="iv-eyebrow">THE FLOW SO FAR</span>
                      <div className="iv-ov-stats">
                        <div className="iv-ov-stat iv-datalink"><span className="iv-ov-stat-l">Signals <Icon name="arrowR" size={10} /></span><span className="iv-ov-stat-v">96</span></div>
                        <div className="iv-ov-stat iv-datalink"><span className="iv-ov-stat-l">Events measured <Icon name="arrowR" size={10} /></span><span className="iv-ov-stat-v">576</span></div>
                        <div className="iv-ov-stat"><span className="iv-ov-stat-l">Hypotheses <Icon name="arrowR" size={10} /></span><span className="iv-ov-stat-v">4</span></div>
                        <div className="iv-ov-stat"><span className="iv-ov-stat-l">Correlations <Icon name="arrowR" size={10} /></span><span className="iv-ov-stat-v">0</span></div>
                        <div className="iv-ov-stat"><span className="iv-ov-stat-l">Solutions <Icon name="arrowR" size={10} /></span><span className="iv-ov-stat-v">4</span></div>
                      </div>
                    </div>
                    <div className="iv-ov-rail-group">
                      <span className="iv-eyebrow">TEAM</span>
                      <div className="iv-ov-person">
                        <span className="iv-ov-person-lbl">Owner</span>
                        <span className="iv-ov-person-row"><FakeAvatar name="Platform Admin" size={24} /><span>Platform Admin</span></span>
                      </div>
                      <div className="iv-ov-person">
                        <span className="iv-ov-person-lbl">Reporter</span>
                        <span className="iv-ov-person-row"><FakeAvatar name="Platform Admin" size={24} /><span>Platform Admin</span></span>
                      </div>
                    </div>
                  </div>
                  <div className="iv-idrail-card">
                    <span className="iv-id-eyebrow2">SIGNAL SUMMARY</span>
                    <div className="iv-idstats-grid">
                      <div className="iv-idstat-cell iv-datalink"><span className="iv-idstat-cell-l">Captured</span><span className="iv-idstat-cell-v">96</span></div>
                      <div className="iv-idstat-cell iv-datalink"><span className="iv-idstat-cell-l">Clusters</span><span className="iv-idstat-cell-v">3</span></div>
                      <div className="iv-idstat-cell iv-datalink"><span className="iv-idstat-cell-l">→ Validate</span><span className="iv-idstat-cell-v">3</span></div>
                      <div className="iv-idstat-cell"><span className="iv-idstat-cell-l">Statements</span><span className="iv-idstat-cell-v">0</span></div>
                    </div>
                  </div>
                </div>
              </section>

              <section style={{ marginBottom: 34 }}>
                <div className="eyebrow" style={{ marginBottom: 10 }}>ARCMETER · segmented confidence meter</div>
                <div style={{ display: 'flex', gap: 40, alignItems: 'flex-start', background: 'var(--over)', border: '1px solid var(--hairline)', borderRadius: 'var(--r-lg)', padding: 22 }}>
                  <div style={{ textAlign: 'center' }}>
                    <span className="eyebrow">CONFIDENCE</span>
                    <ArcMeter value={4.9} max={10} threshold={60} label="R / 10" caption="base 4.2 + boost 0.7 · threshold 60" />
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <span className="eyebrow">CONFIDENCE</span>
                    <ArcMeter value={7.7} max={10} threshold={60} label="R / 10" caption="threshold 60" />
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <span className="eyebrow">OVERVIEW</span>
                    <ArcMeter value={77} max={100} display="77%" size={170} />
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <span className="eyebrow">LOW</span>
                    <ArcMeter value={2.1} max={10} threshold={60} label="R / 10" />
                  </div>
                </div>
              </section>
            </div>
          </div>
        </main>
      </div>
    </AtmosProvider>
  );
}
