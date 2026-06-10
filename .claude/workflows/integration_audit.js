export const meta = {
  name: 'integration-field-audit',
  description: 'Audit field-schema fidelity + DLT config across all 18 integrations, test endpoints, review premium UI, synthesize a prioritized fix list',
  phases: [
    { title: 'Audit', detail: 'one agent per integration: overlay vs doc vs real data + DLT config' },
    { title: 'Test', detail: 'endpoint + interaction sweep across integrations' },
    { title: 'Review', detail: 'premium UI/UX review of the live field-selection interface' },
    { title: 'Synthesize', detail: 'aggregate findings into a prioritized fix list' },
  ],
};

const INTEGRATIONS = [
  'amplitude', 'confluence', 'datadog', 'figma', 'gdrive', 'github', 'gitlab',
  'intercom', 'jira', 'linear', 'mixpanel', 'notion', 'posthog', 'sentry',
  'slack', 'stripe', 'teams', 'zendesk',
];

const AUDIT_SCHEMA = {
  type: 'object',
  required: ['integration', 'fidelity', 'issues', 'dlt_config'],
  properties: {
    integration: { type: 'string' },
    streams_checked: { type: 'integer' },
    fidelity: { type: 'string', enum: ['high', 'medium', 'low'] },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['severity', 'kind', 'detail'],
        properties: {
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
          stream: { type: 'string' },
          kind: { type: 'string', description: 'missing_field | type_mismatch | missing_subfield | parse_error | dlt_config | grounding | other' },
          detail: { type: 'string' },
          fix: { type: 'string', description: 'concrete suggested fix' },
        },
      },
    },
    dlt_config: {
      type: 'object',
      properties: {
        cursor_ok: { type: 'boolean' },
        primary_key_ok: { type: 'boolean' },
        pagination_note: { type: 'string' },
        notes: { type: 'string' },
      },
    },
    strengths: { type: 'array', items: { type: 'string' } },
  },
};

const auditPrompt = (slug) => `You are auditing the field-schema fidelity of ONE integration in the Atmosphor ingestion tool: **${slug}**.

The system discovers fields from real stored payloads (table integration_raw in ArcadeDB db atmos_kg) and annotates them with a CURATED overlay parsed from /Users/aryamahadik/Documents/final_ai_brain/schemas/integrations_schema.md. Your job: verify the parsed/served schema faithfully represents BOTH the source markdown AND the real data — catch parse gaps, type mismatches, missing nested subfields, and DLT-config errors. NOTHING should be hallucinated or dropped.

Grounded checks to run with Bash (read-only):
1. The served schema per stream:
   curl -s http://localhost:8000/api/integrations/${slug} | python3 -m json.tool   # streams + counts + cursor/pk
   For each stream: curl -s "http://localhost:8000/api/integrations/${slug}/streams/<stream>/fields"
2. The source doc section for ${slug} (find its block; integration blocks are separated by '## Sources'):
   grep -n "^## " /Users/aryamahadik/Documents/final_ai_brain/schemas/integrations_schema.md   # locate ${slug}'s streams
   Read that block's field tables.
3. The real payload shape:
   ARCADEDB query (HTTP): curl -s -u root:playwithdata http://localhost:2480/api/v1/query/atmos_kg -H 'Content-Type: application/json' -d '{"language":"sql","command":"SELECT payload FROM integration_raw WHERE integration='"'"'${slug}'"'"' LIMIT 2"}'
   Compare real top-level keys + nested objects against what the fields endpoint returns.
4. DLT config: from the served detail, check cursor_field + primary_key are sensible for ${slug}'s API (you know these well-known APIs). Note pagination style.

Report ONLY grounded, verified issues — each with a concrete fix. If the schema is faithful, say so (fidelity high, few/no issues). Do NOT invent problems. Be specific: name the stream + field. Return the structured object.`;

phase('Audit');
const audits = await pipeline(
  INTEGRATIONS,
  (slug) => agent(auditPrompt(slug), { label: `audit:${slug}`, phase: 'Audit', schema: AUDIT_SCHEMA }),
);
const valid = audits.filter(Boolean);
log(`Audited ${valid.length}/18 integrations`);

phase('Test');
const TEST_SCHEMA = {
  type: 'object',
  required: ['passed', 'failed', 'findings'],
  properties: {
    passed: { type: 'integer' }, failed: { type: 'integer' },
    findings: { type: 'array', items: { type: 'string' } },
  },
};
const testGroups = [
  { name: 'endpoints', slugs: INTEGRATIONS.slice(0, 9) },
  { name: 'endpoints2', slugs: INTEGRATIONS.slice(9) },
];
const tests = await parallel(testGroups.map((grp) => () => agent(
  `Test the integration API end-to-end for these integrations: ${grp.slugs.join(', ')}.
For EACH: curl http://localhost:8000/api/integrations/<slug> (expect 200, streams[]), then for each stream curl the /streams/<stream>/fields endpoint (expect 200, fields[] grounded with fill_rate + type), then test a selection round-trip:
  curl -s -X POST http://localhost:8000/api/integrations/<slug>/streams/<stream>/selection -H 'Content-Type: application/json' -d '{"enabled":true,"selected_fields":["<a real field path>"]}'
  then GET the fields endpoint again and confirm selected_fields persisted == what you sent.
Also test edge cases: a non-existent stream (expect graceful error not 500), empty selected_fields []. Report passed/failed counts and any concrete failures (endpoint, what broke).`,
  { label: `test:${grp.name}`, phase: 'Test', schema: TEST_SCHEMA },
)));
const testRes = tests.filter(Boolean);

phase('Review');
const REVIEW_SCHEMA = {
  type: 'object',
  required: ['enhancements'],
  properties: {
    overall: { type: 'string' },
    enhancements: {
      type: 'array',
      items: {
        type: 'object',
        required: ['priority', 'area', 'suggestion'],
        properties: {
          priority: { type: 'string', enum: ['high', 'medium', 'low'] },
          area: { type: 'string' },
          suggestion: { type: 'string' },
        },
      },
    },
  },
};
const review = await agent(
  `Review the premium integration field-selection UI for quality + UX. Read the components:
- /Users/aryamahadik/Documents/final_ai_brain/frontend/components/integrations/IntegrationConnect.js
- /Users/aryamahadik/Documents/final_ai_brain/frontend/components/integrations/FieldSelector.js
- /Users/aryamahadik/Documents/final_ai_brain/frontend/components/integrations/integrations.css
It's an Airbyte-style catalog grid → integration detail → stream list with toggles → recursive checkbox field tree (nested subfields, fill-rate bars, id/cursor badges, search, select all/none, edge-case drawer) → sync bar with auto-sync interval. The data layer + endpoints are solid and grounded.
Propose CONCRETE premium enhancements (visual polish, interaction, accessibility, empty/loading states, information hierarchy). Prioritize. Be specific enough to implement (name the file + what to change). Do NOT propose backend/data changes. Focus on making it feel like a top-tier SaaS product.`,
  { label: 'review:ui', phase: 'Review', schema: REVIEW_SCHEMA },
);

phase('Synthesize');
const SYNTH_SCHEMA = {
  type: 'object',
  required: ['high_priority', 'medium_priority', 'summary'],
  properties: {
    summary: { type: 'string' },
    overall_fidelity: { type: 'string' },
    high_priority: { type: 'array', items: { type: 'object', properties: {
      area: { type: 'string' }, integration: { type: 'string' }, issue: { type: 'string' }, fix: { type: 'string' } } } },
    medium_priority: { type: 'array', items: { type: 'object', properties: {
      area: { type: 'string' }, issue: { type: 'string' }, fix: { type: 'string' } } } },
    ui_enhancements: { type: 'array', items: { type: 'string' } },
  },
};
const synthesis = await agent(
  `Synthesize an integration-tool audit into a prioritized, de-duplicated fix list for the engineer.

PER-INTEGRATION AUDITS (JSON):
${JSON.stringify(valid).slice(0, 14000)}

ENDPOINT/INTERACTION TESTS (JSON):
${JSON.stringify(testRes).slice(0, 3000)}

UI REVIEW (JSON):
${JSON.stringify(review || {}).slice(0, 4000)}

Produce: a one-paragraph summary, overall fidelity verdict, HIGH-priority fixes (real correctness/grounding/DLT issues — each with integration + concrete fix), MEDIUM-priority fixes, and the top UI enhancements worth doing. Merge duplicates across integrations (e.g. if many have the same parse gap, list once with the pattern). Only include GROUNDED, verified issues from the audits/tests — drop anything speculative.`,
  { label: 'synthesize', phase: 'Synthesize', schema: SYNTH_SCHEMA },
);

return { audits: valid, tests: testRes, review, synthesis };
