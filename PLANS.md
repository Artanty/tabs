# Plans / roadmap — tabs

The tabs project is the **hub of all music notes**: a library of tab content in
every shape and extension — drums, vox, guitar, bass, piano, etc. Drum web/iOS
(../drum) is a CONSUMER of this hub, not a competitor.

## v1 — hub of tab content (current + near)

- Library of tabs in different shapes/extensions (gp3–gpx, musicxml, mid, txt).
- Upload from local files; download/acquire from external sources
  (Ultimate Guitar today; more sources later — GProTab crawl, bulk datasets).
- Create tabs in the GUI and save them into the library.
- Convert between formats: Guitar Pro ⇄ MIDI ⇄ txt
  (other useful targets TBD — abc/musicxml? — decide per demand).
- Display tabs; alphaTab viewer for GP, text renderer for txt.
- Artists → albums → songs catalog (already in the schema) as the organizing
  spine for all tab kinds.

## v2 — platform + SEO

- In addition to the management platform: an **SEO website for traffic**
  (Angular SSR or similar) exposing the public part of the library.
- Maybe auth/users.

## v3 — intelligence & integrations

- Parse/import **artists with albums and songs from Yandex.Music** (or create
  manually); then create custom tabs for those songs.
- Tabs playable **as sound** (in the cases where it makes sense).
- Integration with the **plst** project.
- Audio → MIDI parsing (drum transcription?).

## Cross-project contract

- tabs = librarian: owns corpora, catalog, format conversion (GP→MIDI etc. via
  alphaTab), acquisition. Anything that understands a *source format* lives here.
- drum = consumer/stage: Deluge + iOS; requests songs/patterns from tabs@back,
  interprets for the kit. Never learns GP.
- Current live contract: `GET /api/tabs/:id/drums[?track=N]` and
  `POST /api/gp/drums` → format-0 GM ch-10 .mid.
