# Architecture — tabs

Local bass tab library. Deployable as ONE process; two in dev:

- `back/` — Node/Express API (`server.js`), port **3042**, **MySQL 5.7 on
  hosting** via mysql2/promise pool (`back/db.js`, creds in git-ignored
  `back/.env`; DB_DATABASE/DB_USERNAME/DB_PASSWORD/DB_HOST, UPPER_SNAKE per
  rules). Schema `schema.mysql.sql` applied idempotently on boot (needs
  multipleStatements). All queries async. FTS5 → `tabs_search` InnoDB
  FULLTEXT + LIKE fallback (min token 4). Pattern .mid bytes live in
  `pattern_blobs` (LONGBLOB); disk is fallback. Legacy sqlite files
  (tabs.db, data/library.db) remain on disk as pre-migration backup.
  Also serves the built Angular SPA: `express.static(web/dist/tabs-web/browser)`
  + SPA fallback for non-`/api` routes (skipped with a log line if no build).
- `web/` — Angular 18 standalone-components frontend; dev server on **4200**
  proxies `/api` → 3042 (`proxy.conf.json`). Production: `npx ng build`, then
  serve everything from `node back/server.js` on :3042.
- `tabs.db` at repo root, next to `data/uploads/` (uploaded GP files).

## Route map (back/server.js)

- Browse: `GET /api/artists`, `/api/artists/:id/songs`, `/api/songs/:id`,
  `/api/tabs/all`, `/api/tabs/:id`, `/api/tabs/:id/file` (raw bytes),
  `/api/tabs/:id/text` (plain-text render).
- UG: `GET /api/ug/search?`, `POST /api/ug/import`,
  `GET /api/ug/tabs/:id`, `/api/ug/tabs/:id/text`.
- Folders: CRUD `/api/folders`, items `/api/folders/:id/items`.
- Favorites: `/api/favorites`, `/api/favorites/ids`.
- Search: `GET /api/search`.
- Import: `POST /api/import/scan|upload|index`, `GET /api/import/status`.
- Misc: `/api/health`, `/api/chords`, `/api/chords/qualities`.

## Run

- API: `cd back && npm start` (node 22, see `.nvmrc`).
- Web: `cd web && npx ng serve --proxy-config proxy.conf.json`.

## Pattern library (S165, 2026-11-27)

- `GET /api/library/stats|search` (filters + `mask_<instr>` groove bitmasks,
  `exact=1`), `GET /api/library/item/:id/midi` (ALL ch-10 tracks MERGED into
  one format-0 file — full songs split the kit across Kick/Snare/OH tracks),
  `POST /api/library/scan {root}`. CORS `*` (drum_web :8080 calls these).
- DB `data/library.db` (separate from tabs.db); corpora under `data/`.
- See [features/library.md](../features/library.md).
