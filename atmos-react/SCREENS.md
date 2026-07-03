# Screen manifest

Every screen, its source, its target file, and status. Convert top-to-bottom-ish (simplest first)
so the pattern is proven before the hard ones. Mark ✅ as each is done + render-diffed.

| Status | Route | Target file | Convert from (reference) | Subnav? | Complexity |
|---|---|---|---|---|---|
| shell ✅ | (chrome) | `components/shell/*` | `app/js/shell.js` | — | done (exemplar) |
| ⬜ | `/reports` | `app/(app)/reports/page.tsx` | `app/js/views/reports.js` | no | low |
| ⬜ | `/team` | `app/(app)/team/page.tsx` | `app/js/views/team.js` | no | low |
| ⬜ | `/activity` | `app/(app)/activity/page.tsx` | `app/js/views/activity.js` | no | low |
| ⬜ | `/billing` | `app/(app)/billing/page.tsx` | `app/js/views/billing.js` | no | low |
| ⬜ | `/help` | `app/(app)/help/page.tsx` | `app/js/views/help.js` | no | low |
| ⬜ | `/launches` | `app/(app)/launches/page.tsx` | `app/js/views/launches.js` | no | low |
| ⬜ | `/dashboard` | `app/(app)/dashboard/page.tsx` | `app/js/views/dashboard.js` | boards | medium |
| ⬜ | `/inbox` | `app/(app)/inbox/page.tsx` | `app/js/views/inbox.js` | list | medium |
| ⬜ | `/pages` | `app/(app)/pages/page.tsx` | `app/js/views/pages.js` | tree | medium |
| ⬜ | `/products` | `app/(app)/products/page.tsx` | `app/js/views/products.js` | filters | medium |
| ⬜ | `/products/[id]` | `app/(app)/products/[id]/page.tsx` | `app/js/views/products.js` | tabs | medium |
| ⬜ | `/integrations` | `app/(app)/integrations/page.tsx` | `app/js/views/integrations.js` | catalog | medium |
| ⬜ | `/livechat` | `app/(app)/livechat/page.tsx` | `app/js/views/livechat.js` | channel list | medium |
| ⬜ | `/data` | `app/(app)/data/page.tsx` | `app/js/views/data.js` (+ `graph.js`) | yes | high |
| ⬜ | `/initiatives` | `app/(app)/initiatives/page.tsx` | `app/js/views/initiatives.js` | list | high |
| ⬜ | `/initiatives/[id]` | `app/(app)/initiatives/[id]/page.tsx` | `app/js/views/initiatives.js` | phase rail | high |
| ⬜ | `/tasks` | `app/(app)/tasks/page.tsx` | `app/js/views/tasks.js` (+ `act.css`) | views | high |
| ⬜ | `/chat` | `app/(app)/chat/page.tsx` | `app/js/views/chat.js` | thread list | high |
| ⬜ | `/calendar` | `app/(app)/calendar/page.tsx` | `app/js/views/calendar.js` | mini-cal | high |
| ⬜ | `/settings` | `app/(app)/settings/page.tsx` | `app/js/views/settings.js` | feature nav | medium |
| ⬜ | `/auth` | `app/auth/page.tsx` | `app/js/views/auth.js` | none (bare) | low |

**Additional reference views** used inside screens above: `graph.js` (validation/knowledge graph, inside Data),
`sources.js` (inside Integrations/Data), `placeholder.js` (fallback). Convert these as sub-components when you reach their host screen.

**Shared components still to add to `atmos-ui`** before the high-complexity screens: `Table`, `Kanban`,
`Gauge`/`Spark`/`Bars` (SVG), `DatePicker`, `PersonCard` (+ global person-click), plus the contextual `Subnav` variants.
