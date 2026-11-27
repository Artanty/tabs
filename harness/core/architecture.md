# Architecture — tabs

Local bass tab library. Two processes:

- `back/` — Node/Express API (`server.js`), port **3042**, built-in `node:sqlite`
  (`DatabaseSync`, WAL, `PRAGMA foreign_keys = ON`), schema applied idempotently
  from `schema.sql` on boot. No ORM, no external DB driver.
- `web/` — Angular 18 standalone-components frontend; dev server on **4200**
  proxies `/api` → 3042 (`proxy.conf.json`).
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
