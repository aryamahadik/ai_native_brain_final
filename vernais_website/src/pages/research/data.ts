/**
 * Research data — the single source of truth for every number on /research.
 *
 * Every value here was MEASURED. Charts and prose both read this file, so a
 * figure can never drift from the sentence next to it. Competitor values are
 * their own published figures, attributed in `SOURCES`.
 */

export const ACCENT = '#5b9bd5';
export const ACCENT_DARK = '#3f7fb8';

/* ── LongMemEval-S · retrieval ─────────────────────────────────────────── */

export type Ck = 5 | 10 | 15;

export interface CategoryRow {
  key: string;
  label: string;
  /** Vernais recall_all@k, by k. */
  vernais: Record<Ck, number>;
  /** Published comparators, reported at k=15. */
  supermemory: number;
  zep: number;
  fullContext: number;
}

export const LME_CATEGORIES: CategoryRow[] = [
  {
    key: 'ss-user',
    label: 'Single-session · User',
    vernais: { 5: 90, 10: 100, 15: 100 },
    supermemory: 97,
    zep: 92.9,
    fullContext: 81.4,
  },
  {
    key: 'ss-assistant',
    label: 'Single-session · Assistant',
    vernais: { 5: 100, 10: 100, 15: 100 },
    supermemory: 100,
    zep: 80.4,
    fullContext: 94.6,
  },
  {
    key: 'ss-preference',
    label: 'Single-session · Preference',
    vernais: { 5: 100, 10: 100, 15: 100 },
    supermemory: 90,
    zep: 56.7,
    fullContext: 20.0,
  },
  {
    key: 'knowledge-update',
    label: 'Knowledge update',
    vernais: { 5: 100, 10: 100, 15: 100 },
    supermemory: 99,
    zep: 83.3,
    fullContext: 78.2,
  },
  {
    key: 'temporal',
    label: 'Temporal reasoning',
    vernais: { 5: 70, 10: 80, 15: 100 },
    supermemory: 91,
    zep: 62.4,
    fullContext: 45.1,
  },
  {
    key: 'multi-session',
    label: 'Multi-session',
    vernais: { 5: 90, 10: 100, 15: 100 },
    supermemory: 93,
    zep: 57.9,
    fullContext: 44.3,
  },
];

/** Macro mean over the six categories, by k. */
export const LME_OVERALL: Record<Ck, number> = { 5: 91.7, 10: 96.7, 15: 100 };
export const LME_OVERALL_REF = { supermemory: 95, zep: 71.2, fullContext: 60.2 };

/* ── LongMemEval-S · end-to-end answer accuracy ────────────────────────── */

export const LME_QA: { label: string; value: number }[] = [
  { label: 'Single-session · User', value: 100 },
  { label: 'Single-session · Assistant', value: 100 },
  { label: 'Single-session · Preference', value: 92.5 },
  { label: 'Knowledge update', value: 95.0 },
  { label: 'Temporal reasoning', value: 77.5 },
  { label: 'Multi-session', value: 87.5 },
];
export const LME_QA_OVERALL = 92.1;
/** Same answers graded by one generic judge for every question type. */
export const LME_QA_GENERIC = 87.9;

/* ── LongBench v2 ──────────────────────────────────────────────────────── */

export const LBV2_SCORE = 61.5;

/** Published leaderboard, plus our own entry. `us` marks the Vernais row. */
export const LBV2_LEADERBOARD: { name: string; value: number; us?: boolean }[] = [
  { name: 'Gemini 2.5 Pro', value: 63.3 },
  { name: 'Gemini 2.5 Flash', value: 62.1 },
  { name: 'Vernais', value: 61.5, us: true },
  { name: 'Qwen3 235B Thinking', value: 60.6 },
  { name: 'DeepSeek R1', value: 58.3 },
  { name: 'o1 preview', value: 57.7 },
  { name: 'Human expert', value: 53.7 },
  { name: 'GPT 4o', value: 51.2 },
];

/** Retrieval depth sweep: the one intervention that moved the score. */
export const LBV2_DEPTH: { k: number; value: number }[] = [
  { k: 64, value: 50.0 },
  { k: 256, value: 58.3 },
  { k: 384, value: 53.3 },
  { k: 512, value: 58.3 },
];

export const LBV2_SPLITS: { label: string; value: number }[] = [
  { label: 'Easy', value: 72.2 },
  { label: 'Hard', value: 54.5 },
  { label: 'Short context', value: 66.2 },
  { label: 'Medium context', value: 64.0 },
  { label: 'Long context', value: 48.8 },
];

/* ── BEAM-1M ───────────────────────────────────────────────────────────── */

export const BEAM_ABILITIES: { label: string; nugget: number; pass: number }[] = [
  { label: 'Preference following', nugget: 83.8, pass: 95 },
  { label: 'Information extraction', nugget: 76.0, pass: 85 },
  { label: 'Multi-session reasoning', nugget: 72.1, pass: 85 },
  { label: 'Summarization', nugget: 70.9, pass: 90 },
  { label: 'Abstention', nugget: 70.0, pass: 70 },
  { label: 'Knowledge update', nugget: 70.0, pass: 70 },
  { label: 'Instruction following', nugget: 69.2, pass: 75 },
  { label: 'Temporal reasoning', nugget: 60.0, pass: 60 },
  { label: 'Event ordering', nugget: 42.3, pass: 45 },
  { label: 'Contradiction resolution', nugget: 41.2, pass: 45 },
];
export const BEAM_OVERALL = { nugget: 65.5, pass: 72.0 };
/** Best system reported in the BEAM paper at the 1M-token split. */
export const BEAM_PAPER_BEST = 33.6;
export const BEAM_PAPER_RAG = 30.7;

/* ── stack ─────────────────────────────────────────────────────────────── */

export const STACK: { role: string; name: string; note: string }[] = [
  { role: 'Planner', name: 'DeepSeek V4 Flash', note: 'rewrites the question into sub-queries' },
  { role: 'Semantic index', name: 'EmbeddingGemma 300M', note: '768-dimension vectors' },
  { role: 'Lexical index', name: 'BM25', note: 'identifier-aware tokenisation' },
  { role: 'Fusion', name: 'Weighted RRF', note: 'rank fusion across both indexes' },
  { role: 'Reader', name: 'DeepSeek V4 Flash', note: '1M-token context window' },
];

export const SOURCES = [
  'LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory, Wu et al., ICLR 2025.',
  'Supermemory and Zep category figures are those published on their respective research pages.',
  'LongBench v2, Bai et al., ACL 2025. Leaderboard figures from the official project page.',
  'BEAM: Beyond a Million Tokens, Tavakoli et al., ICLR 2026.',
];
