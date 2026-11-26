# GP import — tabs

What: import Guitar Pro files (`gp gp3 gp4 gp5 gpx gpif capx musicxml mxl`)
by upload or directory scan; index metadata; browse.

- **Dedup by SHA-256** in `files` — same file twice = duplicate; name
  collisions on disk get a ` (n)` suffix, digest re-checked after write.
- **Batch indexing** (`INDEX_BATCH`, default 200) so a big scan doesn't block
  the API; UI polls `/api/import/status`.
- Upload (`/api/import/upload`) uses multer in-memory storage.
- Scan (`/api/import/scan`) walks a server-visible directory.
- Indexing can auto-add results to a chosen folder (UI "import into folder").
- `back/indexer.js` parses via `@coderline/alphatab` `ScoreLoader`: title,
  artist, album, tempo, measures, per-track tunings, capo. GP version detected
  from header magic (`FICHIER GUITAR PRO vX.Y`) or zip signature (`gp6+` /
  `gp7/8`). Files are re-parsed on demand (viewer, text render).
- Scan script: `npm run scan` (`back/scripts/scan.js`).
