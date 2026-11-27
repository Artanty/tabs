# harness/ — the working knowledge of this project

Roadmap: `../PLANS.md` (v1 hub → v2 SEO/auth → v3 Yandex.Music import, audio→MIDI; cross-project contract with ../drum).

Layers (load only what a task needs):

- `core/` — always-true facts. Read the relevant one when a task touches that
  area.
- `features/` — one file per feature: what it does, where the code lives, the
  decisions behind it. Read before changing that feature.
- `incidents/` — one file per field bug: symptom → root cause → fix, named
  `YY-MM-DD_keywords.md` (none recorded yet).
- The live session log is `harness/DECISIONS.md` (read it first; per AGENTS.md).

## core/
- `architecture.md` — layout, run commands, route map, ports.
- `data-model.md` — tables, the `kind` gp/ug composite-key pattern, files dedup.

## features/
- `gp-import.md` — upload/scan/index pipeline, SHA-256 dedup, alphaTab metadata.
- `ug-import.md` — Ultimate Guitar scraping, throttling, Pro rejection.
- `tab-viewer.md` — alphaTab viewer, playback, text-tab renderer (skips percussion).
- `chords.md` — chord library seeding, voicing generation, SVG diagrams.
- `search.md` — FTS5 + LIKE fallback.
- `frontend.md` — Angular structure, pages, dev proxy.

## Cross-project
Shared rules (DECISIONS workflow, git/commits, naming):
`/Users/artyomantoshkin/server/know/entries/rules.md`.

## DECISIONS.md
- Live session log (plan → result per session); old sessions distill into
  `features/`/`core/` when it grows.
