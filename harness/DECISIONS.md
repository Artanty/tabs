# DECISIONS — tabs (live session log)

Plan → result, newest first. Distill old sessions into `harness/features/`
and `harness/core/` when this grows.

## 2026-11-26 — commit + harness v2

- Committed pending work (`02ebf24`): tab-viewer css minified (`.css` imports
  `.css.min`), Angular component-style budgets bumped (6kB/10kB), db state,
  `.DS_Store` ignored.
- Reorganized knowledge into harness v2 (like ../safe, ../tik): `core/`
  (architecture, data-model), `features/` (gp-import, ug-import, tab-viewer,
  chords, search, frontend), this DECISIONS log; root `DECISIONS.md` deleted
  (content distilled). Added `AGENTS.md` delegating to know rules.
