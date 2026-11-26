# Data model — tabs

Tables (`back/schema.sql`): `artists`, `songs`, `files`, `tabs` (GP), `ug_tabs`
(text), `folders`, `folder_items`, `favorites`, `chords`, plus FTS5 virtual
table `tabs_fts`.

## Two tab kinds, unified through `kind`

GP and UG tabs live in separate tables but are presented as one list.
Composite-key pattern everywhere:

- `folder_items(folder_id, kind, tab_id)` — `kind` = `'gp'` | `'ug'`.
- `favorites(kind, ref_id, tab_kind)` — `kind` = `artist`/`song`/`tab`; when
  `tab`, `tab_kind` disambiguates gp vs ug.

The API unions both tables (`TAB_ITEM_SQL`) and attaches `folders` /
`favorited` flags via `attachTabFlags`, so the frontend never branches on the
backing table.

## files

Dedup by SHA-256 digest; status `pending → indexed | error(msg)`. Raw GP bytes
stay on disk (`data/uploads/`); the DB holds extracted metadata only.
