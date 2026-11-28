# Pattern library — tabs

What: the drum-pattern index (the "librarian" role). tabs owns the corpora
on disk, the SQLite index, and the search API; consumers (drum web
`/library`, future iOS module) query `/api/library/*` and get catalog
metadata + raw .mid bytes. Kit interpretation (scores, apply) stays
consumer-side — tabs never knows about Deluge.

GUI: tabs' own Angular page at `/patterns` (nav "Patterns",
`web/src/app/pages/library/`) — filters, instrument must/must-not cycles,
groove grid, results with mini grids and .mid download links, scan dialog.
It replaced drum_web's /library as the primary viewer for tabs deploys;
drum's page remains for its stage-side load flow.

- Code: `back/library.js` (port of drum's S162 `Tools/importer/library.py`,
  which was DELETED there in S165) + routes in `back/server.js`.
- DB (MySQL since 2026-11-27; was `data/library.db` SQLite): tables
  `patterns` (was files; path, folder, tempo, time_sig, swing, density,
  is_fill, num_notes, **root** — per-row corpus root, corpora coexist),
  `pattern_instr` (merged file_instr+groove: file_id, instr, hits, mask),
  `pattern_blobs` (LONGBLOB raw .mid — primary source for item midi,
  disk fallback). `itemBytes()` in back/library.js picks blob→disk.
- Own stdlib SMF parser inside library.js (port of drum's midi_parser
  essentials — no deps). GOTCHA fixed during the port: running-status
  events — the first data byte is the byte AT the cursor, don't
  re-read it; and never `Math.min(...bigArray)` (stack overflow on
  full-song MIDIs — loop instead).
- Analysis heuristics (heritage: caedmon5/midi_drum_indexer): drum-track
  pick (ch 10 first, else GM-range looks-like-drums), normalize to the
  384-ticks/bar grid, tempo-from-filename (`130_beat.mid`, 40–300 wins
  over metadata), time-sig detection (distrusts metadata), swing ratio
  from hat/ride 8th gaps, fill flag (fill|brk|break|flam in path),
  note density.
- Instruments use drum's app row keys (kick snare hatC hatO ride crash
  tomH tomM tomL) so consumers can use them directly.
- API (CORS `*` — drum_web :8080 calls these):
  - `GET /api/library/stats` — total + per-folder counts.
  - `GET /api/library/search` — q, folder, bpmMin/Max, sig, swing, fill,
    repeatable instr/noinstr, `mask_<instr>=bits` (+`exact=1` for
    no-extra-hits groove match), limit/offset.
  - `GET /api/library/item/:id/midi` — the raw source file (root from db).
  - `POST /api/library/scan` `{root, folders?, limit?}` — resumable index.
- Corpora indexed (2026-11-27): 800k archive (minus the two bulk-dup
  folders) + MIDI Collection 2024 famous songs, both under `data/`.
- Rescan after moving corpora: POST /api/library/scan with the new root —
  but rows keep OLD roots; simplest is wipe data/library.db and rescan
  both (scan is the only writer).
