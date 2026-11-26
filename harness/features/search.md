# Search — tabs

- `tabs_fts` = FTS5 virtual table over GP tabs, populated at index time.
- `GET /api/search` prefixes the query with `*` (prefix matching).
- UG tabs matched with a plain `LIKE` fallback and merged into results.
