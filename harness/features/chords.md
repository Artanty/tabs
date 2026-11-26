# Chord library — tabs

`back/chord-data.js` seeds `chords` (12 roots × 9 qualities) with voicings:

- Hardcoded **open shapes** for common keys/qualities.
- **E-form and A-form barre** patterns transposed across the fretboard.
- **DFS-generated voicings** for `dim`/`aug` — span ≤7, position-minimizing,
  ≥3 distinct pitch classes.
- Shapes validated against the chord's interval set before seeding; invalid
  skipped with a warning.

Web `chord-diagram` component renders an SVG fretboard (strings, frets, dots,
mute/open markers). API: `/api/chords`, `/api/chords/qualities`.
