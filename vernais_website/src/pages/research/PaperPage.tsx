import { useEffect, useState } from 'react';
import { SiteNav } from '@/components/SiteNav/SiteNav';
import { Footer } from '@/components/Footer/Footer';
import { useBodyBackground } from '@/lib/useBodyBackground';
import { AbilityChart, ComparisonChart, Leaderboard, LineChart, Stat, Switch } from './charts';
import {
  BEAM_ABILITIES,
  BEAM_OVERALL,
  BEAM_PAPER_BEST,
  BEAM_PAPER_RAG,
  type Ck,
  LBV2_DEPTH,
  LBV2_LEADERBOARD,
  LBV2_SCORE,
  LBV2_SPLITS,
  LME_CATEGORIES,
  LME_OVERALL,
  LME_OVERALL_REF,
  LME_QA,
  LME_QA_GENERIC,
  LME_QA_OVERALL,
  SOURCES,
  STACK,
} from './data';
import './research.css';

const SECTIONS = [
  ['abstract', 'Abstract'],
  ['system', 'The system'],
  ['longmemeval', 'LongMemEval-S'],
  ['longbench', 'LongBench v2'],
  ['beam', 'BEAM-1M'],
  ['negative', 'What did not work'],
  ['method', 'How we measured'],
  ['limits', 'Limitations'],
] as const;

const SECTION_IDS = SECTIONS.map(([id]) => id);

/**
 * Highlights the contents entry for whatever section is being read. A long
 * report without this makes the reader lose their place; it is the one piece
 * of state a research page genuinely needs.
 *
 * Deliberately position-based rather than IntersectionObserver: a ratio-based
 * spy has no answer for "nothing is intersecting" (scrolled above the first
 * section, or a section taller than the viewport) and silently holds whatever
 * it highlighted last, so returning to the top of the page left the wrong entry
 * lit. Reading against a fixed line below the sticky nav is unambiguous at
 * every scroll position.
 */
const READ_LINE = 150;

function useActiveSection(ids: readonly string[]) {
  const [active, setActive] = useState<string>(ids[0]);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      let current = ids[0];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= READ_LINE) current = id;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [ids]);
  return active;
}

/** LongMemEval benchmark report — /research/longmemeval */
export function PaperPage() {
  useBodyBackground('#ffffff');
  const [k, setK] = useState<Ck>(15);
  const active = useActiveSection(SECTION_IDS);

  const recallRows = LME_CATEGORIES.map((c) => ({
    label: c.label,
    value: c.vernais[k],
    // Published comparators exist only at k=15. Showing them under another k
    // would imply a measurement nobody made.
    ticks:
      k === 15
        ? [
            { key: 's', label: 'Supermemory', value: c.supermemory },
            { key: 'z', label: 'Zep', value: c.zep },
            { key: 'f', label: 'Full context', value: c.fullContext },
          ]
        : [],
  }));

  return (
    <>
      <SiteNav />
      <div className="research-root paper-root">
        <header className="pp-hero rs-wrap">
          <p className="pp-crumb">
            <a href="/research">Research</a> <span aria-hidden="true">/</span> Benchmark report
          </p>
          <h1 className="pp-h1">
            Retrieval that finds every piece of evidence,{' '}
            <span className="rx-muted">then reads it properly.</span>
          </h1>
          <p className="pp-lede">
            A benchmark report on Vernais retrieval across three public evaluations of long-term
            memory and long-document reading: LongMemEval-S, LongBench v2 and BEAM-1M.
          </p>
          <dl className="pp-meta">
            <div>
              <dt>Team</dt>
              <dd>Atmosphor Research</dd>
            </div>
            <div>
              <dt>Published</dt>
              <dd>August 2026</dd>
            </div>
            <div>
              <dt>Benchmarks</dt>
              <dd>3 public suites</dd>
            </div>
            <div>
              <dt>Reader</dt>
              <dd>DeepSeek V4 Flash</dd>
            </div>
          </dl>
        </header>

        <div className="pp-body rs-wrap">
          <aside className="pp-toc">
            <p className="pp-toc__t">Contents</p>
            <ul>
              {SECTIONS.map(([id, label]) => (
                <li key={id}>
                  <a href={`#${id}`} className={active === id ? 'is-active' : undefined}>
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </aside>

          <article className="pp-article">
            {/* ── abstract ──────────────────────────────────────── */}
            <section id="abstract" className="pp-sec">
              <p className="pp-abstract">
                Agents forget. Once a conversation outgrows the context window, or a document
                outgrows it by two orders of magnitude, the question stops being whether the model
                can reason and becomes whether the right evidence ever reached it. We built a
                retrieval architecture for that problem: a planner that rewrites a question into
                several searches, two independent indexes over the same material, and a rank fusion
                that reconciles them.
              </p>
              <div className="pp-stats">
                <Stat value="100" caption="Recall@15" sub="LongMemEval-S, all six categories" />
                <Stat
                  value={String(LME_QA_OVERALL)}
                  caption="Answer accuracy"
                  sub="LongMemEval-S, end to end"
                />
                <Stat
                  value={String(LBV2_SCORE)}
                  caption="LongBench v2"
                  sub="3rd on the leaderboard"
                />
                <Stat
                  value={String(BEAM_OVERALL.nugget)}
                  caption="BEAM-1M rubric"
                  sub={`paper best ${BEAM_PAPER_BEST}%`}
                />
              </div>
            </section>

            {/* ── 1 system ──────────────────────────────────────── */}
            <section id="system" className="pp-sec">
              <p className="rs-eyebrow">
                <span className="rs-eyebrow__n">01</span> Architecture
              </p>
              <h2 className="pp-h2">
                Four steps, <span className="rx-muted">every question.</span>
              </h2>
              <p>
                The design principle is that a question as a person types it is rarely a good search
                query, and that no single index finds everything.
              </p>

              <ol className="pp-steps">
                <li>
                  <span className="pp-steps__n">01</span>
                  <div>
                    <h3>Plan</h3>
                    <p>
                      A language model reads the question and writes two to four search queries,
                      each aimed at a different past conversation, along with the distinctive
                      keywords to match and any date range the question implies. A question about
                      what changed between two events is two searches, not one.
                    </p>
                  </div>
                </li>
                <li>
                  <span className="pp-steps__n">02</span>
                  <div>
                    <h3>Search twice</h3>
                    <p>
                      Each query runs against two independent indexes: a semantic one, which finds
                      material that means the same thing in different words, and a lexical one,
                      which finds the exact version number or error code that embeddings blur away.
                      Neither alone is sufficient, and their failures are uncorrelated.
                    </p>
                  </div>
                </li>
                <li>
                  <span className="pp-steps__n">03</span>
                  <div>
                    <h3>Fuse</h3>
                    <p>
                      Both rankings are merged by weighted reciprocal rank fusion, then collapsed to
                      the sessions or passages they came from, in the order they were first reached.
                    </p>
                  </div>
                </li>
                <li>
                  <span className="pp-steps__n">04</span>
                  <div>
                    <h3>Read</h3>
                    <p>
                      The retrieved material is assembled in its original order, with dates
                      attached, and handed to the reader model. Order matters: a relevance-sorted
                      list reads as a pile of fragments, a document-ordered one reads as a document.
                    </p>
                  </div>
                </li>
              </ol>

              <table className="pp-table">
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>Model</th>
                    <th>Role</th>
                  </tr>
                </thead>
                <tbody>
                  {STACK.map((s) => (
                    <tr key={s.role}>
                      <td>{s.role}</td>
                      <td className="pp-mono">{s.name}</td>
                      <td className="pp-dim">{s.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {/* ── 2 LongMemEval ─────────────────────────────────── */}
            <section id="longmemeval" className="pp-sec">
              <p className="rs-eyebrow">
                <span className="rs-eyebrow__n">02</span> LongMemEval-S
              </p>
              <h2 className="pp-h2">
                Finding every session <span className="rx-muted">that holds the answer.</span>
              </h2>
              <p>
                LongMemEval asks a question whose answer lives somewhere in roughly fifty past
                conversations. Some questions need one of them, others need as many as six.
              </p>
              <p>
                The metric is stricter than it looks, and the strictness is the point.{' '}
                <b>Recall@k with aggregation</b> scores an instance 1 only when <b>every</b> session
                holding part of the answer appears in the top k. Retrieve five of six and the
                instance scores zero, exactly as it would fail a user. There is no partial credit.
              </p>

              <figure className="pp-fig">
                <figcaption className="pp-fig__cap">
                  <span>Recall@k with aggregation, by category</span>
                  <Switch
                    options={[
                      { id: '5', label: '@5' },
                      { id: '10', label: '@10' },
                      { id: '15', label: '@15' },
                    ]}
                    value={String(k)}
                    onChange={(v) => setK(Number(v) as Ck)}
                  />
                </figcaption>
                <ComparisonChart
                  rows={recallRows}
                  tickLabels={k === 15 ? ['Supermemory', 'Zep', 'Full context'] : undefined}
                />
                <p className="pp-fig__note">
                  {k === 15 ? (
                    <>
                      Overall: Vernais <b>{LME_OVERALL[15]}%</b>, Supermemory{' '}
                      {LME_OVERALL_REF.supermemory}%, Zep {LME_OVERALL_REF.zep}%, full context{' '}
                      {LME_OVERALL_REF.fullContext}%. Hover a tick to read its value.
                    </>
                  ) : (
                    <>
                      Overall <b>{LME_OVERALL[k]}%</b> at k={k}. Comparator systems publish figures
                      only at k=15, so no comparison is drawn here rather than implying a
                      measurement nobody made.
                    </>
                  )}
                </p>
              </figure>

              <p>
                Recall rises from {LME_OVERALL[5]}% at k=5 to {LME_OVERALL[10]}% at k=10 and reaches{' '}
                {LME_OVERALL[15]}% at k=15. The categories that resolve last are temporal reasoning
                and multi-session, which is what you would expect: those are the questions whose
                evidence is deliberately scattered, and they are the ones the planner's sub-queries
                exist to serve.
              </p>

              <figure className="pp-fig">
                <figcaption className="pp-fig__cap">
                  <span>Recall against k</span>
                </figcaption>
                <LineChart
                  points={[
                    { x: 5, y: LME_OVERALL[5] },
                    { x: 10, y: LME_OVERALL[10] },
                    { x: 15, y: LME_OVERALL[15] },
                  ]}
                  xTicks={[5, 10, 15]}
                  label="Recall against k"
                  yMin={80}
                  formatX={(x) => `@${x}`}
                />
              </figure>

              <h3 className="pp-h3">Answering, not just finding</h3>
              <p>
                Retrieval is only half the system. We also grade the written answer against the
                benchmark's gold answer with a language-model judge. This separation matters: a
                system can retrieve perfectly and still answer badly, and on our first run it did
                exactly that.
              </p>
              <figure className="pp-fig">
                <figcaption className="pp-fig__cap">
                  <span>End-to-end answer accuracy</span>
                </figcaption>
                <ComparisonChart rows={LME_QA.map((r) => ({ label: r.label, value: r.value }))} />
                <p className="pp-fig__note">
                  Overall <b>{LME_QA_OVERALL}%</b>. Graded instead by a single generic judge applied
                  to every question type, the same answers score {LME_QA_GENERIC}%. Both are
                  reported because the choice of judge is a real degree of freedom.
                </p>
              </figure>
              <p>
                Temporal reasoning is the weakest category, and the failures are bookkeeping rather
                than comprehension: resolving "last Saturday" against a session date, or counting
                weeks between two events. Handing the reader a pre-computed table of session dates
                instead of asking it to extract them raised that category by 10 points and tightened
                run-to-run variance by more than half.
              </p>
            </section>

            {/* ── 3 LongBench ───────────────────────────────────── */}
            <section id="longbench" className="pp-sec">
              <p className="rs-eyebrow">
                <span className="rs-eyebrow__n">03</span> LongBench v2
              </p>
              <h2 className="pp-h2">
                Nine million characters, <span className="rx-muted">one right answer.</span>
              </h2>
              <p>
                LongBench v2 is four-way multiple choice over single documents that run to 9.6
                million characters. It is graded by exact match on the letter, with no judge and no
                partial credit, which makes it the cleanest of the three measurements.
              </p>
              <figure className="pp-fig">
                <figcaption className="pp-fig__cap">
                  <span>Official leaderboard</span>
                </figcaption>
                <Leaderboard rows={LBV2_LEADERBOARD} />
                <p className="pp-fig__note">
                  Vernais places third, above the human expert baseline of 53.7%, o1 preview and
                  DeepSeek R1, while reading a small fraction of each document.
                </p>
              </figure>

              <p>
                One intervention moved this score and the rest did not. Increasing retrieval depth
                from 64 to 256 passages was worth 8.3 points. Past 256 the curve is flat: 384 and
                512 land within the noise of 256 and of each other.
              </p>
              <figure className="pp-fig">
                <figcaption className="pp-fig__cap">
                  <span>Score against retrieval depth</span>
                </figcaption>
                <LineChart
                  points={LBV2_DEPTH.map((d) => ({ x: d.k, y: d.value }))}
                  xTicks={LBV2_DEPTH.map((d) => d.k)}
                  label="Score against retrieval depth"
                  yMin={40}
                  yMax={70}
                />
              </figure>

              <figure className="pp-fig">
                <figcaption className="pp-fig__cap">
                  <span>By difficulty and context length</span>
                </figcaption>
                <ComparisonChart
                  rows={LBV2_SPLITS.map((s) => ({ label: s.label, value: s.value }))}
                />
              </figure>
              <p>
                The benchmark's hard split is adversarial by construction: a question qualifies only
                if most models failed it <i>and</i> a human expert could not solve it inside ten
                minutes. Human experts score 25.1% on that split, which is chance. Our 54.5% there
                is the number we are most pleased with, and it is also why we do not expect anyone
                to reach 70% overall on this benchmark soon.
              </p>
            </section>

            {/* ── 4 BEAM ────────────────────────────────────────── */}
            <section id="beam" className="pp-sec">
              <p className="rs-eyebrow">
                <span className="rs-eyebrow__n">04</span> BEAM-1M
              </p>
              <h2 className="pp-h2">
                Ten abilities, <span className="rx-muted">a million tokens of history.</span>
              </h2>
              <p>
                BEAM tests ten distinct memory abilities over conversations of a million tokens: not
                only finding a fact, but noticing that the user later changed it, putting events in
                order, following an instruction given long ago, and declining to answer when the
                conversation genuinely never covered it. Answers are graded against a rubric of
                required facts, each scored zero, half or full.
              </p>
              <figure className="pp-fig">
                <figcaption className="pp-fig__cap">
                  <span>By ability</span>
                </figcaption>
                <AbilityChart
                  rows={BEAM_ABILITIES.map((a) => ({ label: a.label, a: a.nugget, b: a.pass }))}
                  aLabel="Rubric score"
                  bLabel="Pass rate"
                />
                <p className="pp-fig__note">
                  Overall <b>{BEAM_OVERALL.nugget}%</b> rubric score and <b>{BEAM_OVERALL.pass}%</b>{' '}
                  pass rate. The best system reported in the BEAM paper at this length scores{' '}
                  {BEAM_PAPER_BEST}%, and its retrieval baselines score {BEAM_PAPER_RAG}% or below.
                </p>
              </figure>
              <p>
                The two weak abilities are event ordering and contradiction resolution, and they
                fail for the same structural reason. Both need <i>every</i> mention of a thing, and
                top-k retrieval returns the best-matching mentions. Ranking is the wrong primitive
                for an exhaustive question; a filter and a scan is the right one. That is a change
                to the retrieval contract, not a tuning problem, and we have not made it yet.
              </p>
            </section>

            {/* ── 5 negative ────────────────────────────────────── */}
            <section id="negative" className="pp-sec">
              <p className="rs-eyebrow">
                <span className="rs-eyebrow__n">05</span> Negative results
              </p>
              <h2 className="pp-h2">
                Six interventions, <span className="rx-muted">five produced nothing.</span>
              </h2>
              <p>
                We report them because a list of only the things that worked is not a measurement,
                it is a sales page, and because the null results turned out to be more informative
                than the positive one.
              </p>
              <table className="pp-table">
                <thead>
                  <tr>
                    <th>Intervention</th>
                    <th>Result</th>
                    <th>Read</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Retrieval depth 64 to 256</td>
                    <td className="pp-pos">+8.3 points</td>
                    <td className="pp-dim">the one real gain</td>
                  </tr>
                  <tr>
                    <td>Depth beyond 256</td>
                    <td className="pp-dim">flat</td>
                    <td className="pp-dim">saturated</td>
                  </tr>
                  <tr>
                    <td>No retrieval, whole document in the prompt</td>
                    <td className="pp-dim">no change</td>
                    <td className="pp-dim">retrieval is not the bottleneck</td>
                  </tr>
                  <tr>
                    <td>More reasoning effort in the reader</td>
                    <td className="pp-dim">no change</td>
                    <td className="pp-dim">the model already reasons</td>
                  </tr>
                  <tr>
                    <td>Rotating the answer options and voting</td>
                    <td className="pp-neg">worse</td>
                    <td className="pp-dim">rotation degrades each pass</td>
                  </tr>
                  <tr>
                    <td>Ensembling across retrieval depths</td>
                    <td className="pp-neg">worse</td>
                    <td className="pp-dim">averages in the bad depths</td>
                  </tr>
                </tbody>
              </table>
              <p>
                The third row is the one that changed our plans. If handing the model the entire
                document scores the same as retrieving a small slice of it, then no amount of better
                chunking, reranking or expansion can help, because the evidence was already there.
                It also independently reproduces the LongBench authors' own conclusion that these
                questions cannot be solved by retrieval alone. We stopped working on retrieval for
                this benchmark at that point.
              </p>
              <p>
                The option-rotation result was the most instructive. Presenting the same four
                options under a rotation and taking a majority vote should cancel any positional
                preference. It scored worse, and the reason is visible in the per-rotation numbers:
                the un-rotated presentation is the most accurate one, and the majority vote lets
                three worse views outvote it. Ensembling only helps when the dimension you vary does
                not itself damage the input.
              </p>
            </section>

            {/* ── 6 method ──────────────────────────────────────── */}
            <section id="method" className="pp-sec">
              <p className="rs-eyebrow">
                <span className="rs-eyebrow__n">06</span> Method
              </p>
              <h2 className="pp-h2">
                Four rules, <span className="rx-muted">each caught a real error.</span>
              </h2>
              <ul className="pp-rules">
                <li>
                  <b>Nothing that reveals the answer is ever indexed.</b> LongMemEval's correct
                  sessions carry identifiers beginning "answer_" and a per-turn flag marking them.
                  Both are perfect predictors. We verified that neither appears anywhere in the
                  indexed text, nor in any of the derived keys built from it.
                </li>
                <li>
                  <b>Failures are counted, never dropped.</b> An API error or an unparseable reply
                  is scored, not skipped. A harness that quietly discards its own failures reports a
                  number it did not earn. This rule caught a provider routing bug that had silently
                  failed every request in a run.
                </li>
                <li>
                  <b>Repeat, and report the spread.</b> Single runs of a language model vary. Judged
                  results here are the mean of repeated independent runs, and the run-to-run spread
                  is reported alongside.
                </li>
                <li>
                  <b>Compare the same questions, not two percentages.</b> When two configurations
                  are compared, we count how many individual questions each one fixed and broke and
                  apply an exact sign test to the disagreements. Comparing aggregate scores would
                  have let us claim several improvements that were noise, and early in this work it
                  did.
                </li>
              </ul>
              <p className="pp-note">
                Evaluation subsets are stratified to match each benchmark's own published
                distribution of difficulty, context length and domain, so the figures remain
                comparable to published results. On LongMemEval the sample is deliberately weighted
                toward the harder multi-session instances, which works against us.
              </p>
            </section>

            {/* ── 7 limits ──────────────────────────────────────── */}
            <section id="limits" className="pp-sec">
              <p className="rs-eyebrow">
                <span className="rs-eyebrow__n">07</span> Limitations
              </p>
              <h2 className="pp-h2">
                What these numbers <span className="rx-muted">do not support.</span>
              </h2>
              <ul className="pp-rules">
                <li>
                  <b>Two of the three benchmarks are graded by a language model.</b> Judges have
                  preferences. We report LongMemEval answer accuracy under two different judging
                  protocols, and they differ by four points, which is the honest size of that degree
                  of freedom.
                </li>
                <li>
                  <b>Competitor figures are their published ones, not our re-runs.</b> We did not
                  re-measure Supermemory or Zep. Where a system's published number has been
                  independently re-measured lower by a third party, the comparison should be read
                  with that in mind.
                </li>
                <li>
                  <b>Two abilities are unsolved.</b> Event ordering and contradiction resolution
                  need exhaustive enumeration rather than ranked retrieval. We know the shape of the
                  fix and have not built it.
                </li>
                <li>
                  <b>LongBench v2 is near its ceiling for this class of system.</b> Its hard split
                  defeats human experts, and no retrieval-based approach has cleared the frontier
                  models on it. We do not claim a path to 70%.
                </li>
              </ul>
            </section>

            <section className="pp-refs">
              <p className="rs-eyebrow">References</p>
              <ol>
                {SOURCES.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </section>

            <div className="pp-end">
              <a className="rs-btn rs-btn--solid" href="/book-a-demo">
                See it on your own data <span aria-hidden="true">→</span>
              </a>
              <a className="rs-btn" href="/research">
                Back to research
              </a>
            </div>
          </article>
        </div>
      </div>
      <Footer />
    </>
  );
}
