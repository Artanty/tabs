// GP → drum MIDI bridge: load a Guitar Pro score via alphaTab, generate
// its playback MIDI, pull the drum track's channel out, and emit a
// format-0 GM channel-10 .mid that the drum_web importer accepts as-is.

const { importer, Settings, midi: M } = require("@coderline/alphatab");

function parseScore(bytes) {
  return importer.ScoreLoader.loadScoreFromBytes(
    new Uint8Array(bytes), new Settings());
}

function generate(score) {
  const midiFile = new M.MidiFile();
  const handler = new M.AlphaSynthMidiFileHandler(midiFile);
  new M.MidiFileGenerator(score, new Settings(), handler).generate();
  return midiFile;
}

function collectNotes(midiFile, channels) {
  const notes = [];
  for (const tr of midiFile.tracks) {
    for (const ev of tr.events) {
      if (ev.constructor.name === "NoteOnEvent" && channels.has(ev.channel)) {
        notes.push({ tick: ev.tick, key: ev.noteKey, vel: ev.noteVelocity || 96 });
      }
    }
  }
  notes.sort((a, b) => a.tick - b.tick);
  return notes;
}

// Candidate drum tracks. Two signals, in this order of trust:
// 1. percussion-flagged staves — alphaTab emits proper GM keys;
// 2. name match (drum/perc/…) — old GP files write drums as a pitched
//    track without the flag; keys are chromatic pitches, NOT the GM
//    percussion map (flagged as "name-guess" so the caller can warn).
// A pure key-range test is worthless here — 35–81 is just two octaves
// and catches every melodic track too.
function drumCandidates(bytes) {
  const score = parseScore(bytes);
  const midiFile = generate(score);
  const out = [];
  score.tracks.forEach((t, i) => {
    const isPercussion = (t.staves || []).some((s) => s.isPercussion);
    const byName = /drum|perc|batterie|schlag/i.test(t.name || "");
    if (!isPercussion && !byName) return;
    const channels = new Set(
      [t.playbackInfo.primaryChannel, t.playbackInfo.secondaryChannel]);
    const notes = collectNotes(midiFile, channels);
    if (!notes.length) return;
    out.push({
      trackIndex: i,
      name: t.name,
      mapping: isPercussion ? "percussion" : "name-guess",
      notes: notes.length,
    });
  });
  out.sort((a, b) =>
    (a.mapping === "percussion" ? 0 : 1) - (b.mapping === "percussion" ? 0 : 1));
  return out;
}

function vlq(n) {
  const out = [n & 0x7f];
  n >>= 7;
  while (n) { out.unshift(0x80 | (n & 0x7f)); n >>= 7; }
  return Buffer.from(out);
}

// Format-0, PPQ = division, everything on GM channel 10 (index 9).
// Durations are a fixed 16th — the drum importer clamps to one 16th
// anyway, and GP files often lack clean note-off pairing.
function scoreToDrumMidi(bytes, trackIndex) {
  const score = parseScore(bytes);
  if (trackIndex == null) {
    const cands = drumCandidates(bytes);
    if (!cands.length) throw new Error("no drum track found in this file");
    trackIndex = cands[0].trackIndex;
  }
  const track = score.tracks[trackIndex];
  if (!track) throw new Error(`no track ${trackIndex}`);
  const midiFile = generate(score);
  const division = midiFile.division || 960;
  const channels = new Set(
    [track.playbackInfo.primaryChannel, track.playbackInfo.secondaryChannel]);
  const notes = collectNotes(midiFile, channels);
  if (!notes.length) throw new Error(`track ${trackIndex} has no notes`);

  // tempo + first time signature from the generated file (any track)
  let tempoUs = 500000, num = 4, den = 2;
  outer: for (const tr of midiFile.tracks) {
    for (const ev of tr.events) {
      if (ev.constructor.name === "TempoChangeEvent" && ev.tempo) {
        tempoUs = Math.round(60000000 / ev.tempo); break outer;
      }
    }
  }
  outer2: for (const tr of midiFile.tracks) {
    for (const ev of tr.events) {
      if (ev.constructor.name === "TimeSignatureEvent") {
        num = ev.numerator || 4; den = ev.denominator || 2; break outer2;
      }
    }
  }

  const events = [];
  events.push([0, 0, Buffer.from([0xff, 0x51, 0x03,
    (tempoUs >> 16) & 0xff, (tempoUs >> 8) & 0xff, tempoUs & 0xff])]);
  events.push([0, 1, Buffer.from([0xff, 0x58, 0x04, num, den, 24, 8])]);
  const dur = Math.max(1, Math.round(division / 4));
  for (const n of notes) {
    const key = Math.max(0, Math.min(127, n.key));
    const vel = Math.max(1, Math.min(127, n.vel));
    events.push([n.tick, 2, Buffer.from([0x99, key, vel])]);   // on, ch 10
    events.push([n.tick + dur, 1, Buffer.from([0x89, key, 0])]); // off first
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  let last = 0;
  for (const [tick, , msg] of events) {
    out.push(vlq(tick - last), msg);
    last = tick;
  }
  out.push(Buffer.from([0x00, 0xff, 0x2f, 0x00]));
  const trackData = Buffer.concat(out);
  const header = Buffer.concat([
    Buffer.from("MThd"), Buffer.from([0, 0, 0, 6, 0, 0]),
    Buffer.from([0, 1]),                         // format 0
    Buffer.from([(division >> 8) & 0xff, division & 0xff]),
  ]);
  return {
    midi: Buffer.concat([header, Buffer.from("MTrk"),
      Buffer.from(trackData.length.toString(16).padStart(8, "0"), "hex"),
      trackData]),
    trackName: track.name,
    noteCount: notes.length,
    division,
  };
}

module.exports = { parseScore, drumCandidates, scoreToDrumMidi };
