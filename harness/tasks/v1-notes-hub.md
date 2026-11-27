# v1 — notes hub (library + formats + catalog)

The tabs project is the hub of ALL music notes: drums, vox, guitar, bass,
piano, etc. Drum web/iOS (../drum) is a CONSUMER, not a competitor.

- [ ] Library of tab content in different shapes/extensions
      (gp3–gpx, musicxml, mid, txt — all kinds of parts).
- [ ] Acquisition: upload from local files; download from sources
      (UG today; more later — GProTab crawl, bulk datasets).
- [ ] Create tabs in the GUI and save into the library.
- [ ] Conversion between formats: Guitar Pro ⇄ MIDI ⇄ txt
      (other targets TBD — decide per demand).
- [ ] Display: alphaTab viewer for GP, text renderer for txt.
- [ ] Artist → album → song catalog (schema exists) as the organizing
      spine for all tab kinds.

Cross-project contract: tabs = librarian (owns corpora, catalog, conversion —
anything that understands a source format); drum = stage (Deluge + iOS; gets
GM ch-10 format-0 .mid via `/api/tabs/:id/drums` and `/api/gp/drums`).
