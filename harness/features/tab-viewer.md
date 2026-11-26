# Tab viewer & rendering — tabs

- `web/src/app/pages/tab-viewer/` — alphaTab browser build + soundfont vendored
  under `web/src/assets/alphatab/`, loaded as a script tag; wires
  `alphaTab.AlphaTabApi` for rendering, playback (play/pause/stop, speed,
  loop) and track selection. Styles in `tab-viewer.component.css.min`
  (`.css` just imports the min file — Angular component-style budget bumped
  accordingly in `angular.json`).
- `back/textTab.js` renders a GP score to plain text (note names, per-track
  fret/string cells, bar separators) without alphaTab — powers
  `/api/tabs/:id/text`. **Percussion tracks are skipped** here (relevant if
  drum tabs ever flow through this path).
- UG tabs in the viewer auto-detect chord names in the text and pick matching
  library chords into the sidebar.
