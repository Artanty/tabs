# DECISIONS — tabs (live session log)

Plan → result, newest first. Distill old sessions into `harness/features/`
and `harness/core/` when this grows.

## 2026-11-27 — SQLite → MySQL migration (hosting DB, everything incl. .mid bytes)

Plan: user's MySQL on hosting (5.7.35, 38 GB free, unlimited DBs) becomes the
only store; 4.5 GB corpora go in as LONGBLOB (user choice); migration writes
in small portions with timeouts (relational 200/chunk·150ms, blobs 20/chunk·500ms).

Result:
- New: `back/.env` (git-ignored creds), `back/db.js` (mysql2/promise pool,
  multipleStatements for schema), `back/schema.mysql.sql` (10 tables +
  tabs_search FULLTEXT + patterns/pattern_instr merged hits+mask +
  pattern_blobs LONGBLOB), `back/scripts/migrate-to-mysql.js`.
- Rewrote async: server.js/indexer.js/library.js/chord-data.js (~78 call
  sites). FTS5 → tabs_search MATCH…AGAINST (BOOLEAN, all tokens ≥4 chars)
  with LIKE fallback (5.7 InnoDB min token 4). itemMidi reads pattern_blobs,
  disk fallback. sqlite files stay on disk as backup.
- Gotchas hit: (1) multi-statement schema needs multipleStatements:true;
  (2) utf8mb4 key cap 3072 bytes → prefix uniques songs(title(255)),
  patterns(path(700)); (3) dotenv path must be __dirname-based for scripts.
- Migrated: artists 2, songs 2, ug_tabs 3, chords 108, patterns 17,041,
  pattern_instr 64,382; blobs uploading chunked. API verified end-to-end
  (browse, UG, chords, search LIKE path, library stats/search, midi 200).
- Blob upload final: 17,040/17,041 in MySQL (~92 MB — the *indexed* corpus
  is only that; the rest of data/ is the unindexed 763k bulk archive + zip).
  12MB file needed 512KB CONCAT chunks (proxy kills ~7MB+ packets).
  The one 47.8MB "Black MIDI Lavender Town" CANNOT be stored: row hits
  max_allowed_packet=20MB exactly; SET SESSION read-only, SET GLOBAL needs
  SUPER (shared hosting). Served via disk fallback; pattern_blobs 17,040.
  → User chose removal: pattern row + disk file deleted; now patterns =
  pattern_blobs = pattern_instr(64,373) = 17,040, fully consistent.

## 2026-11-27 — ONE server: back serves the built SPA + /patterns page

Plan: user deploys tabs@back as a single server. Port drum's /library GUI
into the Angular app (route `/patterns`, "Patterns" nav link) so the Python
drum_web viewer is no longer needed for browsing; serve `web/dist/tabs-web`
from Express with an SPA fallback.

Result:
- `back/server.js`: express.static + SPA fallback regex `/^\/(?!api\/).*/`
  (skipped with a log line when no build exists — API-only mode).
- New `web/src/app/pages/library/` (filters, instr cycle any→must→mustnot,
  groove grid 6×16 kick-at-bottom, exact toggle, results table with mini
  groove grids, pagination, per-item .mid download link, scan dialog).
  api.service: getLibraryStats/librarySearch/scanLibrary; models: Library*.
- Dropped drum-specific parts (score preview, save-as-clip, /imp upload).
- Verified: ng build → node back/server.js → :3042 serves app + /patterns
  fallback; search q=rock 3825 matches; groove mask search; .mid download
  valid SMF format 0; /api/health untouched. Dev flow (ng serve+proxy) same.
- GOTCHA: stale pre-edit server on 3042 → EADDRINUSE; kill before restart.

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
