# DECISIONS — tabs (live session log)

Plan → result, newest first. Distill old sessions into `harness/features/`
and `harness/core/` when this grows.

## 2026-11-27 — S165: pattern library MIGRATED here from drum (librarian role)

Per the architecture decision (tabs = hub of all music notes, drum = stage):
drum's S162 index engine (`Tools/importer/library.py`) was ported to
`back/library.js` (own stdlib SMF parser + the analyzer heuristics + SQLite
`data/library.db`) and DELETED from drum together with its `/imp/lib/*`
routes. drum's `/library` page is now a thin client on `/api/library/*`.
See [features/library.md](features/library.md).

- Port bugs found the hard way: (1) running-status events — first data
  byte is at the cursor, don't re-read it (it silently ate ~600 valid
  song files as "unusable"); (2) `Math.min(...hugeArray)` stack-overflows
  on full-song note arrays — loop.
- Index totals now 17,041 (15,009 grooves + 2,032 famous songs; more
  songs indexed than drum's run because of bug 1). Both corpora live
  under `data/` (drum_midi archive + song_midi collection).
- NEW capability drum never had: `GET /api/library/item/:id/midi` MERGES
  every ch-10 track of a song into one format-0 file — full songs often
  split the kit across Kick/Snare/OH/Claps/Tamb/Cymbal tracks, and
  first-track-only loading gave just the kick (Radio Ga Ga: 545 → 3,221
  notes, full kit).
- Verified end-to-end: search → item midi → drum's midi_to_score.

## 2026-11-26 — commit + harness v2

- Committed pending work (`02ebf24`): tab-viewer css minified (`.css` imports
  `.css.min`), Angular component-style budgets bumped (6kB/10kB), db state,
  `.DS_Store` ignored.
- Reorganized knowledge into harness v2 (like ../safe, ../tik): `core/`
  (architecture, data-model), `features/` (gp-import, ug-import, tab-viewer,
  chords, search, frontend), this DECISIONS log; root `DECISIONS.md` deleted
  (content distilled). Added `AGENTS.md` delegating to know rules.
