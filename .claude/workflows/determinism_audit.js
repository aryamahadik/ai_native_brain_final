export const meta = {
  name: 'pre-jury-determinism-audit',
  description: 'Deep-dive every read-path stage BEFORE the jury to find why run-to-run survivor counts vary on identical data, then synthesize a ranked, fix-ready report',
  phases: [
    { title: 'Audit', detail: 'one agent per pre-jury module hunts non-determinism sources' },
    { title: 'Synthesize', detail: 'rank every source by impact on the jury input + give the fix' },
  ],
};

// The jury (reduce.py consensus) is DETERMINISTic: temp=0 + fixed random_seed, byte-identical
// across votes/keys (verified). So run-to-run survivor variance (14↔31↔38) comes from the jury's
// INPUTS — the candidate set and/or the prelim hypotheses it anchors relevance to — being
// computed differently each run on the SAME KG. Each agent hunts one stage for sources of that.
const REPO = '/Users/aryamahadik/Documents/final_ai_brain';
const CONTEXT = `The read path (RJR) runs: R0 router → R1 decompose → R2/R3 scope+anchors → R3.5 prelim
hypotheses → R4 Personalized-PageRank recall + RECALL_WIDE universe → R5 cosine score → JURY
(ministral-3b consensus). The JURY ITSELF is deterministic (temp=0, fixed random_seed, byte-identical
verified). The BUG: on the SAME KG data, re-running the same query yields DIFFERENT survivor counts
(14↔31↔38). The known prime suspect is the prelim-hypothesis "lottery" — gpt-oss is a HOSTED model
that is non-deterministic even at temp=0 (provider-side batching/float), and jury relevance is
hypothesis-anchored, so different hypotheses → different consensus on a ~90%-identical judged set.
Your job: find EVERY source in your assigned stage that can make the jury's INPUT (candidate set,
their order before any top-K cap, or the hypotheses) differ run-to-run on identical data.

Hunt specifically for: (1) calls to a HOSTED LLM (gpt-oss/kimi via llm.complete/complete_stream)
whose output feeds the candidate set or hypotheses, WITHOUT caching — note whether a seed is passed
and whether the provider honors it; (2) iteration over a set()/dict whose order is not stable, feeding
a top-K cap or a list the jury consumes; (3) unseeded random / Math.random / sampling; (4) float/MPS
embedding non-determinism (embedder on MPS is documented "mildly nondeterministic"); (5) time- or
wallclock-dependence; (6) concurrency races (threads/async) affecting output order; (7) any .pop(),
set-difference, or dict.keys() feeding ranking without a stable tie-break sort.

Read the actual code with Read/Grep at ${REPO}. Be concrete: cite file:line, show the offending
expression, rate how much it can swing the jury input (high/med/low), and give the exact fix
(seed, cache, sort-before-cap, CPU-pin, etc). Report ONLY real, code-grounded sources — no guesses.`;

const SCHEMA = {
  type: 'object',
  required: ['module', 'sources'],
  properties: {
    module: { type: 'string' },
    deterministic_overall: { type: 'boolean' },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        required: ['where', 'kind', 'impact', 'detail', 'fix'],
        properties: {
          where: { type: 'string', description: 'file:line or function' },
          kind: { type: 'string', description: 'hosted_llm | set_order | unseeded_random | mps_float | time | concurrency | cap_without_sort | other' },
          impact: { type: 'string', enum: ['high', 'medium', 'low'] },
          detail: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
    notes: { type: 'string' },
  },
};

const TARGETS = [
  { label: 'llm', files: 'brain/read/llm.py', focus: 'how gpt-oss/kimi are called: is a seed sent? does temp=0 + seed actually give identical output from this HOSTED provider? the jury async path (_acomplete/_judge_batch_async) seed + ordering; complete()/complete_stream() determinism; any caching.' },
  { label: 'prelim-hypotheses', files: 'brain/read/scope.py brain/read/investigate.py', focus: 'R3.5 prelim_hypotheses() + R8 hypothesize(): the LLM hypothesis generation that the jury anchors relevance to. HYP_SAMPLES stabilization (does K-sample union actually converge or still vary?), the lens loop, _hyp_texts_dedup ordering, whether hypotheses are cached per query.' },
  { label: 'decompose', files: 'brain/read/decompose.py', focus: 'R1 sub-question generation via hosted LLM — do the sub-questions vary run-to-run, and do they feed scope/recall and thus the candidate set?' },
  { label: 'scope', files: 'brain/read/scope.py', focus: 'R2/R3 topic + anchor selection: embedding cosine ranking, set/dict iteration, top-K caps without stable tie-break, named-integration detection, lens_stats. Anything feeding the recall seed set.' },
  { label: 'ppr-recall', files: 'brain/read/ppr.py brain/read/recall.py', focus: 'Personalized PageRank: networkx determinism, the SEED node set (is it an ordered list or an unordered set?), edge-weight ties, dangling handling, the top-N cap ordering. PPR over the same graph+seeds must be identical — verify the seeds are stable.' },
  { label: 'recall-universe', files: 'brain/read/recall_universe.py', focus: 'The RECALL_WIDE candidate universe: lens unions, set→list conversions, _cap_by_cosine and other caps, _densest_window, dedup order. This assembles the candidate set the jury judges — any unstable order before a cap changes WHICH candidates reach the jury.' },
  { label: 'reduce-jury-feed', files: 'brain/read/reduce.py brain/read/jury.py', focus: 'The pre-consensus assembly: how candidates are ordered/capped before voting, the ml-score prefilter, the cascade banding, the frontier accumulation (jr += jr2), dedup representative selection. The consensus math itself is deterministic — focus on the INPUT ordering + any set iteration.' },
  { label: 'graph', files: 'brain/read/graph.py', focus: 'KG load (snapshot pickle order), neighbors() iteration order, topk_signals/topk_topics cosine tie-breaks (do equal-cosine nodes get a stable id tie-break before the cap?), signals/nodes dict order, cosine_to. Anything that makes traversal/ranking order vary.' },
  { label: 'embedder', files: 'brain/embedder.py brain/read/scope.py', focus: 'Embedding determinism: MPS vs CPU (CLAUDE.md says §1.4 semantic dedup on MPS is "mildly nondeterministic"). Does query/candidate embedding at READ time run on MPS and produce slightly different vectors run-to-run → different cosine ranks → different top-K candidates? Is there a CPU/cache option.' },
  { label: 'orchestration', files: 'brain/read/investigate_all.py', focus: 'The orchestration glue: every place a set is converted to a list and fed onward without sorting, the frontier loop, survivor accumulation, how hypotheses + candidates flow into the jury call, any concurrency (decompose thread) whose timing affects output, RECALL_WIDE/frontier knobs.' },
];

phase('Audit');
const audits = await parallel(TARGETS.map((t) => () => agent(
  `Audit the **${t.label}** stage of the read path for run-to-run NON-DETERMINISM that changes the jury's input.\n\nFiles: ${t.files} (under ${REPO})\nStage focus: ${t.focus}\n\n${CONTEXT}`,
  { label: `audit:${t.label}`, phase: 'Audit', schema: SCHEMA, agentType: 'Explore' },
)));
const valid = audits.filter(Boolean);
log(`Audited ${valid.length}/${TARGETS.length} pre-jury stages`);

phase('Synthesize');
const SYNTH = {
  type: 'object',
  required: ['root_causes', 'ranked_fixes'],
  properties: {
    summary: { type: 'string' },
    root_causes: { type: 'array', items: { type: 'string' }, description: 'the few sources that actually drive the 14↔38 swing' },
    ranked_fixes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['rank', 'where', 'fix', 'expected_effect'],
        properties: {
          rank: { type: 'integer' },
          where: { type: 'string' },
          kind: { type: 'string' },
          fix: { type: 'string' },
          expected_effect: { type: 'string' },
          risk: { type: 'string' },
        },
      },
    },
    cannot_fully_fix: { type: 'string', description: 'anything inherent (e.g. hosted-LLM provider non-determinism) and the best mitigation' },
  },
};
const synthesis = await agent(
  `Synthesize a pre-jury determinism audit into a ranked, fix-ready plan. The goal: re-running the
same query on the SAME KG should give the SAME survivor set (it currently swings 14↔31↔38).

PER-STAGE AUDITS (JSON):
${JSON.stringify(valid).slice(0, 16000)}

Produce: (1) a 2-sentence summary; (2) root_causes — the FEW sources that actually drive the swing
(distinguish the dominant cause from minor ones); (3) ranked_fixes — ordered by impact, each with
the exact location, the concrete fix, expected effect on determinism, and risk; (4) cannot_fully_fix
— call out anything inherent like hosted-LLM (gpt-oss) provider non-determinism and the best mitigation
(cache per query / decouple jury relevance from the volatile hypotheses / seed+sort everything else).
Only include code-grounded items from the audits. De-dup across stages.`,
  { label: 'synthesize', phase: 'Synthesize', schema: SYNTH },
);

return { audits: valid, synthesis };
