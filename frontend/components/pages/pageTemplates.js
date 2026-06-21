/* pageTemplates — built-in starter templates (block presets). Each = { id, name, icon, title, blocks() }.
   blocks() returns a fresh array with unique ids so two inserts don't collide. */

const bid = () => 'b_' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36).slice(-3);
const cid = (p) => `${p}_${Math.random().toString(36).slice(2, 8)}`;
const B = (type, text = '', extra = {}) => ({ id: bid(), type, text, ...extra });

export const PAGE_TEMPLATES = [
  {
    id: 'blank', name: 'Blank page', icon: '📄', title: '',
    blocks: () => [B('paragraph', '')],
  },
  {
    id: 'prd', name: 'Product spec (PRD)', icon: '📋', title: 'Product requirements',
    blocks: () => [
      B('callout', 'Status: Draft · Owner: @you · Last updated: today', { icon: '📌' }),
      B('heading_2', 'Problem'),
      B('paragraph', 'What user problem are we solving, and why now?'),
      B('heading_2', 'Goals & non-goals'),
      B('bulleted_list_item', 'Goal: '),
      B('bulleted_list_item', 'Non-goal: '),
      B('heading_2', 'Success metrics'),
      B('to_do', 'Define the primary metric', { checked: false }),
      B('heading_2', 'Requirements'),
      B('numbered_list_item', 'Must: '),
      B('numbered_list_item', 'Should: '),
      B('heading_2', 'Open questions'),
      B('toggle', 'Risks & unknowns', { collapsed: false }),
    ],
  },
  {
    id: 'meeting', name: 'Meeting notes', icon: '🗒️', title: 'Meeting notes',
    blocks: () => [
      B('paragraph', 'Date · Attendees · '),
      B('heading_2', 'Agenda'),
      B('bulleted_list_item', ''),
      B('heading_2', 'Notes'),
      B('paragraph', ''),
      B('heading_2', 'Action items'),
      B('to_do', '', { checked: false }),
      B('to_do', '', { checked: false }),
      B('heading_2', 'Decisions'),
      B('callout', '', { icon: '✅' }),
    ],
  },
  {
    id: 'retro', name: 'Retrospective', icon: '🔄', title: 'Sprint retro',
    blocks: () => {
      const c1 = cid('c'); const c2 = cid('c'); const c3 = cid('c');
      const row = `row_${Math.random().toString(36).slice(2, 8)}`;
      return [
        B('heading_2', 'Retrospective'),
        { ...B('callout', 'What went well 👍', { icon: '😀' }), row, span: 1 },
        { ...B('callout', "What didn't 👎", { icon: '😕' }), row, span: 1 },
        { ...B('callout', 'Action items 🎯', { icon: '🚀' }), row, span: 1 },
        B('heading_3', 'Follow-ups'),
        B('to_do', '', { checked: false }),
        // suppress unused
        ...(c1 && c2 && c3 ? [] : []),
      ];
    },
  },
  {
    id: 'tracker', name: 'Project tracker', icon: '📊', title: 'Project tracker',
    blocks: () => {
      const cName = 'c_name'; const cStat = cid('c'); const cOwner = cid('c'); const cDue = cid('c');
      return [
        B('heading_2', 'Tasks'),
        {
          id: bid(), type: 'database', dbtitle: 'Tasks', view: 'board', boardGroup: cStat,
          props: [
            { id: cName, name: 'Task', type: 'text' },
            { id: cStat, name: 'Status', type: 'status', options: [{ id: cid('o'), name: 'To do', color: 'gray' }, { id: cid('o'), name: 'In progress', color: 'orange' }, { id: cid('o'), name: 'Done', color: 'green' }] },
            { id: cOwner, name: 'Owner', type: 'person' },
            { id: cDue, name: 'Due', type: 'date' },
          ],
          rows: [],
        },
      ];
    },
  },
];

export function templateById(id) { return PAGE_TEMPLATES.find((t) => t.id === id) || PAGE_TEMPLATES[0]; }
