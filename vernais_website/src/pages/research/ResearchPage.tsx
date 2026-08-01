import { SiteNav } from '@/components/SiteNav/SiteNav';
import { Footer } from '@/components/Footer/Footer';
import { useBodyBackground } from '@/lib/useBodyBackground';
import { AbilityChart, ComparisonChart, Leaderboard } from './charts';
import {
  BEAM_ABILITIES,
  BEAM_OVERALL,
  BEAM_PAPER_BEST,
  LBV2_LEADERBOARD,
  LBV2_SCORE,
  LME_CATEGORIES,
  LME_OVERALL,
  LME_OVERALL_REF,
} from './data';
import './research.css';

/** Research index — /research */
export function ResearchPage() {
  useBodyBackground('#ffffff');

  const rows = LME_CATEGORIES.map((c) => ({
    label: c.label,
    value: c.vernais[15],
    ticks: [
      { key: 's', label: 'Supermemory', value: c.supermemory },
      { key: 'z', label: 'Zep', value: c.zep },
    ],
  }));

  return (
    <>
      <SiteNav />
      <div className="research-root">
        <header className="rs-hero rs-wrap">
          <p className="rs-eyebrow">Research</p>
          <h1 className="rs-hero__h">
            How we measure <span className="rx-muted">memory and retrieval.</span>
          </h1>
          <p className="rs-hero__p">
            Notes from the Atmosphor team on long-term memory, retrieval, and how agents read
            evidence. Every figure on these pages was measured by us, with the method written down
            beside it.
          </p>
          <div className="rs-hero__cta">
            <a className="rs-btn rs-btn--solid" href="/research/longmemeval">
              Read the paper <span aria-hidden="true">→</span>
            </a>
            <a className="rs-btn" href="/ai-brain">
              Explore the AI Brain
            </a>
          </div>
        </header>

        {/* ── 01 ─────────────────────────────────────────────────── */}
        <section className="rs-entry">
          <div>
            <p className="rs-eyebrow">
              <span className="rs-eyebrow__n">01</span> Memory
            </p>
            <h2 className="rs-entry__h">
              State of the art <span className="rx-muted">in agent memory.</span>
            </h2>
            <p className="rs-entry__p">
              Vernais reaches <b>100% Recall@15 with aggregation</b> on LongMemEval-S, the
              benchmark's strict all-or-nothing metric: an instance counts only when every session
              holding the answer is retrieved. A perfect score across all six categories, ahead of
              Supermemory at {LME_OVERALL_REF.supermemory}% and Zep at {LME_OVERALL_REF.zep}%.
            </p>
            <a className="rs-btn rs-btn--link" href="/research/longmemeval">
              Read full paper <span aria-hidden="true">→</span>
            </a>
            <p className="rs-entry__foot">LongMemEval-S · 6 categories · Recall@15</p>
          </div>

          <figure>
            <figcaption className="rs-fig__t">Recall@15 with aggregation</figcaption>
            <ComparisonChart rows={rows} tickLabels={['Supermemory', 'Zep']} />
            <p className="rs-fig__foot">
              Overall <b>{LME_OVERALL[15]}%</b>, against Supermemory {LME_OVERALL_REF.supermemory}%,
              Zep {LME_OVERALL_REF.zep}% and full context {LME_OVERALL_REF.fullContext}%.
            </p>
          </figure>
        </section>

        {/* ── 02 ─────────────────────────────────────────────────── */}
        <section className="rs-entry">
          <div>
            <p className="rs-eyebrow">
              <span className="rs-eyebrow__n">02</span> Long documents
            </p>
            <h2 className="rs-entry__h">
              Reading a document <span className="rx-muted">nobody can fit in a prompt.</span>
            </h2>
            <p className="rs-entry__p">
              On LongBench v2, four-way multiple choice over documents up to 9.6 million characters,
              Vernais scores <b>{LBV2_SCORE}%</b>. Third on the official leaderboard, above the
              human expert baseline of 53.7%, o1 preview and DeepSeek R1, while reading a small
              fraction of each document.
            </p>
            <a className="rs-btn rs-btn--link" href="/research/longmemeval#longbench">
              Read the results <span aria-hidden="true">→</span>
            </a>
            <p className="rs-entry__foot">LongBench v2 · 6 domains · exact match</p>
          </div>

          <figure>
            <figcaption className="rs-fig__t">Official leaderboard</figcaption>
            <Leaderboard rows={LBV2_LEADERBOARD} />
            <p className="rs-fig__foot">
              Retrieval reads a fraction of each document and still places third.
            </p>
          </figure>
        </section>

        {/* ── 03 ─────────────────────────────────────────────────── */}
        <section className="rs-entry">
          <div>
            <p className="rs-eyebrow">
              <span className="rs-eyebrow__n">03</span> Long conversations
            </p>
            <h2 className="rs-entry__h">
              Ten memory abilities <span className="rx-muted">at a million tokens.</span>
            </h2>
            <p className="rs-entry__p">
              BEAM tests ten separate memory abilities over conversations of a million tokens,
              graded against a rubric of required facts. Vernais scores{' '}
              <b>{BEAM_OVERALL.nugget}%</b> on the rubric and <b>{BEAM_OVERALL.pass}%</b> pass rate,
              roughly double the best system reported in the BEAM paper at that length.
            </p>
            <a className="rs-btn rs-btn--link" href="/research/longmemeval#beam">
              Read the results <span aria-hidden="true">→</span>
            </a>
            <p className="rs-entry__foot">BEAM-1M · 10 abilities · rubric scoring</p>
          </div>

          <figure>
            <figcaption className="rs-fig__t">Per ability</figcaption>
            <AbilityChart
              rows={BEAM_ABILITIES.map((a) => ({ label: a.label, a: a.nugget, b: a.pass }))}
              aLabel="Rubric score"
              bLabel="Pass rate"
            />
            <p className="rs-fig__foot">
              Overall <b>{BEAM_OVERALL.nugget}%</b> rubric and {BEAM_OVERALL.pass}% pass rate. The
              best system in the BEAM paper at this length scores {BEAM_PAPER_BEST}%.
            </p>
          </figure>
        </section>

        <section className="rs-close">
          <div className="rs-wrap">
            <h2 className="rs-close__h">
              Read the full <span className="rx-muted">benchmark report.</span>
            </h2>
            <p className="rs-close__p">
              The method, the comparisons, the interventions that failed, and the limits of what
              these numbers support, written out in full.
            </p>
            <a className="rs-btn rs-btn--solid" href="/research/longmemeval">
              Read full paper <span aria-hidden="true">→</span>
            </a>
          </div>
        </section>
      </div>
      <Footer />
    </>
  );
}
