# Decide Section Mapping: Dummy → Real Frontend

## Overview
This document maps the Decide section from the static mock (`frontend_map/initiatives.html`) to the real React implementation (`frontend/components/initiatives/`).

---

## 1. Decide Tab Structure

### Dummy (Static Mock)
```
Decide Tab
├── Pick current solution
├── Solution cards (D1, D2, D3)
│   ├── Statement
│   ├── Detail
│   ├── Attachments
│   │   ├── Signal source + label
│   │   ├── Worth verdict (green/yellow/grey/red)
│   │   ├── Relation (aligns/contradicts/related)
│   │   └── How it helps
│   └── Actions (Make current, Add to Act)
└── Empty state
```

### Real Frontend (`DecideView.js`)
```
DecideView
├── SolutionCard (per solution)
│   ├── Header (statement, current badge)
│   ├── Meta (support count, origin)
│   ├── Attachments
│   │   ├── Attachment component
│   │   │   ├── Source icon + label
│   │   │   ├── Worth verdict
│   │   │   ├── Relation
│   │   │   ├── How it helps
│   │   │   └── Add to Act button
│   │   └── Actions
│   │       ├── Make current
│   │       └── Move signal
│   └── Body (detail, attachments)
└── Empty state
```

---

## 2. Solution Card Mapping

| Dummy Element | Real Component | CSS Class | Notes |
|--------------|----------------|-----------|-------|
| `iv-dec-card` | `SolutionCard` | `.iv-dec-card` | Base card container |
| `iv-dec-card.current` | `is_current` prop | `.iv-dec-card.current` | Green left border |
| `iv-dec-badge--cur` | `is_current` | `.iv-dec-badge--cur` | "Current" badge |
| `iv-dec-badge--sig` | `origin='signal'` | `.iv-dec-badge--sig` | Signal-origin badge |
| `iv-dec-headline` | Card header | `.iv-dec-headline` | Solution statement |
| `iv-dec-meta` | Meta section | `.iv-dec-meta` | Support count, origin |
| `iv-dec-attachments` | `Attachment` component | `.iv-dec-att` | Each attached signal |

---

## 3. Attachment Mapping

### Dummy HTML Structure
```html
<div class="iv-dec-att">
  <span class="iv-dec-att-src">💬</span>
  <div class="iv-dec-att-main">
    <div class="iv-dec-att-top">
      <span class="iv-dec-att-label">SAVE20 failing on mobile</span>
      <span class="iv-dec-att-count">×2</span>
      <span class="iv-dec-att-rel">aligns</span>
      <span class="iv-dec-worth">worth it</span>
    </div>
    <div class="iv-dec-att-how">Directly undoes the change...</div>
  </div>
</div>
```

### Real React Component (`Attachment`)
```jsx
<div className="iv-dec-att" draggable>
  <span className="iv-dec-att-src">{src.icon}</span>
  <div className="iv-dec-att-main">
    <div className="iv-dec-att-top">
      <span className="iv-dec-att-label">{a.label}</span>
      {a.count > 1 && <span className="iv-dec-att-count">×{a.count}</span>}
      <span className="iv-dec-att-rel" style={{ color: rel.color }}>{rel.label}</span>
      <span className="iv-dec-worth" style={{ color: w.color }}>{w.label}</span>
      <button className="iv-dec-att-toact">Add to Act</button>
    </div>
    {a.how && <div className="iv-dec-att-how">{a.how}</div>}
  </div>
</div>
```

---

## 4. CSS Styles Mapping

### Color System
| Purpose | Dummy CSS | Real CSS | Value |
|---------|-----------|----------|-------|
| Worth (green) | `.iv-dec-att` border-left | `WORTH.green.color` | `#2f9e6b` |
| Worth (yellow) | N/A | `WORTH.yellow.color` | `#b8862f` |
| Worth (grey) | N/A | `WORTH.grey.color` | `#8a8478` |
| Worth (red) | N/A | `WORTH.red.color` | `#c0492b` |
| Relation (aligns) | N/A | `RELATION.aligns.color` | `#2f9e6b` |
| Relation (contradicts) | N/A | `RELATION.contradicts.color` | `#c0492b` |

### Layout Classes
| Element | Dummy Class | Real Class | Notes |
|---------|-------------|------------|-------|
| Solution card | `.iv-dec-card` | `.iv-dec-card` | Same |
| Current badge | `.iv-dec-badge--cur` | `.iv-dec-badge--cur` | Same |
| Signal badge | `.iv-dec-badge--sig` | `.iv-dec-badge--sig` | Same |
| Attachment | `.iv-dec-att` | `.iv-dec-att` | Same |
| Attachment label | `.iv-dec-att-label` | `.iv-dec-att-label` | Same |
| Attachment how | `.iv-dec-att-how` | `.iv-dec-att-how` | Same |

---

## 5. Data Flow

### Dummy (Static)
```javascript
const DETAIL = {
  solutions: {
    solutions: [
      {
        id: 'D1',
        statement: 'Revert the v2.2.1 promo rounding change & hotfix',
        detail: 'Roll back the rounding logic...',
        is_current: true,
        support: 12,
        origin: 'default',
        attachments: [
          {
            signal_id: 's2',
            source: 'transcript',
            label: 'Eng proposed reverting v2.2.1',
            worth: 'green',
            relation: 'aligns',
            how: 'Directly undoes the change...',
            count: 2
          }
        ]
      }
    ]
  }
};
```

### Real Frontend
```javascript
// From initiativesApi.js
const solutions = await getSolutions(iid);
// Returns:
{
  solutions: [
    {
      id: 'D1',
      statement: '...',
      detail: '...',
      is_current: true,
      support: 12,
      origin: 'default',
      attachments: [...]
    }
  ]
}
```

---

## 6. API Integration

### Real API Endpoints (`initiativesApi.js`)
| Action | Endpoint | Method |
|--------|----------|--------|
| Get solutions | `/api/initiatives/${iid}/solutions` | GET |
| Select solution | `/api/initiatives/${iid}/decide` | POST |
| Remove solution | `/api/initiatives/${iid}/solutions/${sid}` | DELETE |
| Move signal | `/api/initiatives/${iid}/solutions/${sid}/signals` | POST |
| Add to Act | `/api/act/tasks` | POST |

### Dummy Actions
| Action | Implementation |
|--------|----------------|
| Make current | `selectSolution(iid, sid)` |
| Remove solution | `removeSolution(iid, sid)` |
| Remove signal | `removeSolutionSignal(iid, sid, sigId)` |
| Move signal | `moveSolutionSignal(iid, fromSid, toSid, sigId)` |
| Add to Act | `addSolutionTask(solution)` |

---

## 7. Missing Features in Real Frontend

### From Dummy Mock
1. **Signal source icons** - Need to add `SRC` mapping for all integrations
2. **Worth verdict colors** - Already defined in `WORTH` constant
3. **Relation colors** - Already defined in `RELATION` constant
4. **Drag-and-drop** - Partially implemented (drag events in Attachment)
5. **Add to Act button** - Implemented but needs `canAdd` logic

### CSS Gaps
The real frontend uses `iv-dec-*` classes that match the dummy, but some styles may need adjustment:
- `.iv-dec-att` - border-left color for worth
- `.iv-dec-att-toact` - Add to Act button styling
- `.iv-dec-worth` - Worth verdict text color

---

## 8. Component Hierarchy

```
DecideView.js
├── SolutionCard (maps to iv-dec-card)
│   ├── Ic (icons)
│   ├── Attachment (maps to iv-dec-att)
│   │   ├── Logo (integration logo)
│   │   └── Ic (icons)
│   └── buttons (Make current, Add to Act)
├── Empty state (iv-dec-empty)
└── Loading state
```

---

## 9. Key Differences

| Aspect | Dummy | Real Frontend |
|--------|-------|---------------|
| Data source | Static JSON | API calls |
| State management | Global `S` object | React `useState`/`useEffect` |
| Styling | Inline styles | CSS classes + design tokens |
| Interactivity | Click handlers | Full React event system |
| Drag-drop | Not implemented | Partially implemented |

---

## 10. Implementation Checklist

- [x] SolutionCard component exists
- [x] Attachment component exists
- [x] WORTH color mapping exists
- [x] RELATION color mapping exists
- [x] SRC icon mapping exists
- [x] CSS styles exist for Decide section
- [x] CSS styles exist for Proceed to Decide banner
- [x] Integration icons already defined (gdrive, teams, pagerduty, twilio, salesforce, google)
- [ ] Implement full drag-and-drop
- [x] Add "Proceed to Decide" banner to CorrelationsView.js
- [x] Connect to real API endpoints (proceedDecide exists in initiativesApi.js)