# UG import — tabs

What: search Ultimate Guitar and import public tabs, stored as text.

`back/ug.js` scrapes UG's page JSON (`data-content`), no official API:

- Requests throttled ≥1 per 2s; desktop Chrome UA; redirects followed.
- 403/429/202 surfaced as "Cloudflare/rate-limit; try again later".
- Only `public`, non-Pro tabs accepted; Pro-gated content rejected.
- Content cleaned (`[tab]`/`[ch]` stripped, whitespace normalized), stored in
  `ug_tabs.content`.
- `back/scripts/probe-ug.js` = manual parser probe used in development.

Frontend: `web/src/app/pages/ug-import/`; viewer renders UG text with chord
auto-detection (see [chords.md](chords.md)).
