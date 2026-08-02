/**
 * The 8 documentation sections — id, label and one-line summary ONLY.
 *
 * WHY THIS IS SEPARATE FROM `sections.generated.ts`. That file is the real source: it also imports
 * the section CONTENT, eight `?raw` HTML files totalling **694 KB**. The per-route <head> needs a
 * section's title and description on every page of the site, and importing the generated module to
 * get them would pull all 694 KB into the initial bundle — paid by every visitor who never opens the
 * docs, directly in front of Largest Contentful Paint. This module carries the ~1 KB the head needs.
 *
 * The duplication is real, so it is gated rather than trusted: `docsMeta.test.ts` imports BOTH and
 * fails if they ever drift. A test may import the heavy module freely — tests are not shipped.
 *
 * Values are copied VERBATIM from `sections.generated.ts`. Do not reword them here; reword them in
 * the generator and re-copy, or the gate will (correctly) fail.
 */
export interface DocSectionMeta {
  id: string;
  label: string;
  why: string;
}

export const DOC_SECTIONS: DocSectionMeta[] = [
  {
    id: 'start',
    label: 'Start here',
    why: 'The one rule behind every answer, and your first root cause in about twenty minutes.',
  },
  {
    id: 'asking',
    label: 'Asking questions that work',
    why: 'The skill that decides everything else. A good question gets a cited cause; a vague one gets nothing.',
  },
  {
    id: 'trust',
    label: 'Evidence and trust',
    why: 'How to check an answer, read a case file, and know what Vernais will not do.',
  },
  {
    id: 'evidence-in',
    label: 'Give it more to work with',
    why: 'Vernais can only reason over what it can reach. This is how you feed it.',
  },
  {
    id: 'work',
    label: 'Turn a finding into shipped work',
    why: 'From a finding, to a decision, to merged code, to proof it worked.',
  },
  {
    id: 'tools',
    label: 'Everyday tools',
    why: 'The surfaces you live in — and how each one feeds the evidence.',
  },
  {
    id: 'team',
    label: 'Your team and workspace',
    why: 'Seats, permissions, and exactly what the AI can see.',
  },
  {
    id: 'reference',
    label: 'Reference',
    why: 'Look it up: the tools, the caps, the models, the words.',
  },
];
