// Library — the drum-pattern index (S162 heritage, migrated from drum's
// Tools/importer/library.py on 2026-11-27). tabs is the LIBRARIAN: it owns
// the corpora on disk, this index, and the search API. Consumers (drum web,
// future iOS module) query /api/library/* and get catalog metadata + raw
// .mid bytes; kit interpretation (scores, apply) stays consumer-side.
//
// DB: MySQL (patterns/pattern_blobs/pattern_instr, see db.js).
//
// Ported heuristics (originally from caedmon5/midi_drum_indexer via drum):
// tempo-from-filename, time-sig detection (distrusts metadata), swing ratio
// from hat/ride gaps, fill flag, first-bar 16-bit groove bitmask per
// instrument (search-by-groove, loose & exact).

const fs = require("fs");
const path = require("path");
const { one, q, rows } = require("./db");

const ROOT_DIR = path.join(__dirname, "..");

// --- minimal SMF parser (port of drum's midi_parser essentials) ----------

function vlq(data, pos) {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    if (pos >= data.length) throw new Error("truncated vlq");
    const b = data[pos++];
    value = (value << 7) | (b & 0x7f);
    if (!(b & 0x80)) return [value, pos];
  }
  throw new Error("vlq too long");
}

// → { division, tempo, timeSig, tracks: [{ notesByChannel }] } or null
function parseMidi(data) {
  if (data.length < 14 || data.toString("latin1", 0, 4) !== "MThd")
    return null;
  const ntracks = data.readUInt16BE(10);
  const division = data.readUInt16BE(12);
  if (division & 0x8000 || division === 0) return null;
  let pos = 14, tempo = null, timeSig = null;
  const tracks = [];
  while (pos + 8 <= data.length) {
    const tag = data.toString("latin1", pos, pos + 4);
    const len = data.readUInt32BE(pos + 4);
    if (pos + 8 + len > data.length) break;
    const body = data.subarray(pos + 8, pos + 8 + len);
    pos += 8 + len;
    if (tag !== "MTrk") continue;
    tracks.push(parseTrack(body));
    if (tempo === null || timeSig === null) {
      const meta = peekMeta(body);
      if (tempo === null && meta.tempo) tempo = meta.tempo;
      if (timeSig === null && meta.timeSig) timeSig = meta.timeSig;
    }
    if (tracks.length >= ntracks) break;
  }
  return { division, tempo: tempo || 120, timeSig: timeSig || "4/4", tracks };
}

function parseTrack(body) {
  const notesByChannel = {};
  let tick = 0, p = 0, status = 0;
  const pending = new Map(); // "ch:key" -> [ticks]
  while (p < body.length) {
    let delta;
    try { [delta, p] = vlq(body, p); } catch { break; }
    tick += delta;
    if (p >= body.length) break;
    const b = body[p];
    const close = (ch, key) => {
      const k = ch + ":" + key, stack = pending.get(k);
      if (stack && stack.length) {
        const start = stack.pop();
        // duration irrelevant for the index (consumers re-parse) — skip
      }
    };
    if (b === 0xff) {
      status = b; p++;
      const mtype = body[p]; p++;
      let mlen; [mlen, p] = vlq(body, p);
      p += mlen;
      if (mtype === 0x2f) break;
    } else if (b === 0xf0 || b === 0xf7) {
      p++;
      let slen; [slen, p] = vlq(body, p);
      p += slen;
    } else if (b & 0x80) {
      status = b; p++;
      const hi = status & 0xf0, ch = status & 0x0f;
      if (hi === 0x80) { close(ch, body[p]); p += 2; }
      else if (hi === 0x90) {
        const key = body[p], vel = body[p + 1]; p += 2;
        if (vel === 0) close(ch, key);
        else {
          (notesByChannel[ch] ||= []).push({ key, tick, vel });
          const k = ch + ":" + key;
          (pending.get(k) || pending.set(k, []).get(k)).push(tick);
        }
      } else if (hi === 0xc0 || hi === 0xd0) p += 1;
      else p += 2;
    } else { // running status — b is the FIRST data byte, not consumed yet
      const hi = status & 0xf0, ch = status & 0x0f;
      if (hi !== 0x90 && hi !== 0x80) break;
      const key = b, vel = body[p + 1]; p += 2;
      if (hi === 0x90 && vel) (notesByChannel[ch] ||= []).push({ key, tick, vel });
      else close(ch, key);
    }
  }
  return { notesByChannel };
}

function peekMeta(body) {
  let p = 0, out = {};
  while (p < body.length) {
    let delta, mlen;
    try { [delta, p] = vlq(body, p); } catch { break; }
    const b = body[p];
    if (b === 0xff) {
      p++;
      const mtype = body[p]; p++;
      try { [mlen, p] = vlq(body, p); } catch { break; }
      const payload = body.subarray(p, p + mlen); p += mlen;
      if (mtype === 0x51 && payload.length === 3 && !out.tempo) {
        const us = payload.readUIntBE(0, 3);
        if (us) out.tempo = Math.round(60000000 / us * 10) / 10;
      } else if (mtype === 0x58 && payload.length >= 2 && !out.timeSig) {
        out.timeSig = payload[0] + "/" + (1 << payload[1]);
      } else if (mtype === 0x2f) break;
    } else if (b === 0xf0 || b === 0xf7) {
      p++;
      try { [mlen, p] = vlq(body, p); p += mlen; } catch { break; }
    } else if (b & 0x80) {
      p++;
      p += ((b & 0xf0) === 0xc0 || (b & 0xf0) === 0xd0) ? 1 : 2;
    } else p += 2;
  }
  return out;
}

// --- analysis -------------------------------------------------------------

// GM map to simplified kit instruments — same buckets as drum's app rows
// so consumers can use them directly (kick snare hatC hatO ride crash
// tomH tomM tomL).
const GM_MAP = {
  35: "kick", 36: "kick",
  38: "snare", 40: "snare", 37: "snare", 39: "snare",
  42: "hatC", 44: "hatC",
  46: "hatO", 26: "hatO",
  51: "ride", 53: "ride", 59: "ride",
  49: "crash", 57: "crash", 55: "crash", 52: "crash",
  48: "tomH", 50: "tomH", 47: "tomM", 45: "tomM", 43: "tomL", 41: "tomL",
};
const GROOVE_INSTR = ["kick", "snare", "hatC", "hatO", "ride", "crash"];
const SWING_KEYS = new Set([42, 44, 46, 51, 53, 59,
  // EZ low/tight hat articulations (see EZ_MAP) — swing detection must
  // see them or EZ-mapped grooves all read as straight.
  21, 22, 23, 24, 25, 60, 61, 62, 63, 64]);
const TICKS_PER_BAR = 384, TICKS_PER_STEP = 24; // normalized 4/4 grid

// EZdrummer/Toontrack default articulation map (drumverter.com
// /engines/ezdrummer1), VALIDATED against the corpus's timing profiles
// (2026-11-28, 1500-file sample): 21/22/23 = hat pedal/closed-edge/
// pedal-splash (8.5k/3k hits on hat positions), 24 = hat loose, 25/26/60
// = open hats, 27-32 = crashes, 33 = ghost snare, 34 = kick, 61-64 =
// closed/tight hats (12k hits). Crash MUTES (54/58), cowbell (56) and
// generic perc (65) are deliberately NOT mapped — no groove content.
// Packs also show stray articulations at 12-17 (512+ hits on key 17):
// accepted by the range check, dropped at note stage (unmapped).
const EZ_MAP = {
  21: "hatC", 22: "hatC", 23: "hatC",
  24: "hatO", 25: "hatO", 60: "hatO",
  27: "crash", 28: "crash", 29: "crash", 30: "crash", 31: "crash", 32: "crash",
  33: "snare", 34: "kick",
  61: "hatC", 62: "hatC", 63: "hatC", 64: "hatC",
};
const NOTE_MAP = { ...GM_MAP, ...EZ_MAP };

function looksLikeDrums(notes) {
  if (!notes.length) return false;
  // 12 floor (was 27, then 24): kit maps sit far lower than GM
  // percussion — key 26 is GM_MAP'd as hatO, the EZdrummer map starts
  // at 21 and packs show articulations down to 12. The ≥50% known gate
  // (NOTE_MAP = GM ∪ EZ) still keeps melodic material out.
  const inRange = notes.filter((n) => n.key >= 12 && n.key <= 87).length;
  const known = notes.filter((n) => NOTE_MAP[n.key]).length;
  return inRange === notes.length && known >= notes.length * 0.5;
}

function tempoFromFilename(filename) {
  const m = /(?:^|[_\-\s])(\d{2,3})(?:[_\-\s]|bpm|$)/i.exec(filename);
  if (m) {
    const bpm = parseInt(m[1], 10);
    if (bpm >= 40 && bpm <= 300) return bpm;
  }
  return null;
}

const nearMultiple = (len, div, tol = 0.5) => {
  const r = len % div;
  return r < tol || r > div - tol;
};

function detectTimeSig(beats, stated) {
  if (beats <= 0) return "unknown";
  stated = stated || "4/4";
  if (stated === "3/4" && nearMultiple(beats, 3)) return "3/4";
  if ((stated === "6/8" || stated === "6/4") && nearMultiple(beats, 6)) return stated;
  if ((stated === "5/4" || stated === "5/8") && nearMultiple(beats, 2.5)) return "5/4";
  if (stated === "7/8" && nearMultiple(beats, 3.5)) return "7/8";
  if (nearMultiple(beats, 3) && !nearMultiple(beats, 4) && beats <= 6.5) return "3/4";
  if (nearMultiple(beats, 6) && !nearMultiple(beats, 4)) return "6/8";
  return stated;
}

function detectSwing(rawNotes, division) {
  const timings = rawNotes.filter((n) => SWING_KEYS.has(n.key))
    .map((n) => n.tick).sort((a, b) => a - b);
  if (timings.length < 3) return 1.0;
  const eighth = division / 2;
  const intervals = [];
  for (let i = 1; i < timings.length; i++) {
    const gap = timings[i] - timings[i - 1];
    if (gap > eighth * 0.3 && gap < eighth * 2.5) intervals.push(gap);
  }
  if (intervals.length < 2) return 1.0;
  const ratios = [];
  for (let i = 0; i < intervals.length - 1; i += 2) {
    const short = Math.min(intervals[i], intervals[i + 1]);
    if (short > 0) ratios.push(Math.max(intervals[i], intervals[i + 1]) / short);
  }
  if (!ratios.length) return 1.0;
  return Math.round(Math.max(1, Math.min(3, ratios.reduce((a, b) => a + b) / ratios.length)) * 1000) / 1000;
}

// One .mid → indexable row (or null). Mirrors drum's analyze(): pick the
// drum track (ch 10 first, else looks-like-drums), normalize to the
// 384/bar grid, count instruments + first-bar groove masks.
function analyzeFile(filepath, archiveRoot) {
  let data;
  try { data = fs.readFileSync(filepath); } catch { return null; }
  let parsed;
  try { parsed = parseMidi(data); } catch { return null; }
  if (!parsed) return null;
  let drumNotes = null;
  outer: for (const t of parsed.tracks) {
    const chans = Object.keys(t.notesByChannel).map(Number).sort((a, b) => (a === 9 ? -1 : b === 9 ? 1 : a - b));
    for (const ch of chans) {
      const notes = t.notesByChannel[ch];
      if (ch === 9 || looksLikeDrums(notes)) { drumNotes = notes; break outer; }
    }
  }
  if (!drumNotes || !drumNotes.length) return null;

  const rel = path.relative(archiveRoot, filepath);
  const filename = path.basename(filepath);
  const scale = TICKS_PER_BAR / (4 * parsed.division);
  let first = Infinity;
  for (const n of drumNotes) if (n.tick < first) first = n.tick;
  const shift = Math.floor((first * scale) / TICKS_PER_BAR) * TICKS_PER_BAR;

  const instrHits = {}, groove = {};
  let lastX = 0;
  for (const n of drumNotes) {
    const instr = NOTE_MAP[n.key];
    if (!instr) continue;
    instrHits[instr] = (instrHits[instr] || 0) + 1;
    const x = Math.round(((n.tick * scale - shift) / TICKS_PER_STEP)) * TICKS_PER_STEP;
    if (x < 0) continue;
    lastX = Math.max(lastX, x);
    if (GROOVE_INSTR.includes(instr)) {
      const slot = Math.floor(x / TICKS_PER_STEP);
      if (slot < 16) groove[instr] = (groove[instr] || 0) | (1 << slot);
    }
  }
  if (!Object.keys(instrHits).length) return null;
  const bars = Math.max(1, Math.ceil(lastX / TICKS_PER_BAR) || 1);
  const relLower = rel.toLowerCase();

  return {
    path: rel.split(path.sep).join("/"),
    filename, folder: rel.includes(path.sep) ? rel.split(path.sep)[0] : "",
    size: data.length, bars,
    tempo: tempoFromFilename(filename) || parsed.tempo,
    time_sig: detectTimeSig(bars * 4, parsed.timeSig),
    swing: detectSwing(drumNotes, parsed.division),
    density: Math.round(Object.values(instrHits).reduce((a, b) => a + b, 0) / bars * 100) / 100,
    is_fill: /fill|brk|break|flam/.test(relLower) ? 1 : 0,
    num_notes: Object.values(instrHits).reduce((a, b) => a + b, 0),
    instruments: instrHits, groove,
  };
}

// --- index (MySQL: patterns / pattern_instr / pattern_blobs) ---------------

function collectMidiFiles(root, folders) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === "__MACOSX") continue;
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full);
      const top = rel.includes(path.sep) ? rel.split(path.sep)[0] : "";
      if (e.isDirectory()) {
        if (folders && top && !folders.includes(top)) continue;
        walk(full);
      } else if (/\.(mid|midi)$/i.test(e.name)) {
        out.push(full);
        if (top && folders && !folders.includes(top)) { /* keep file even at root */ }
      }
    }
  };
  walk(root);
  return out;
}

async function scan(root, folders = null, limit = 0, log = () => {}) {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory())
    throw new Error(`not a directory: ${root}`);
  const files = [];
  for (const f of collectMidiFiles(root, folders)) {
    files.push(f);
    if (limit && files.length >= limit) break;
  }
  const done = new Set((await rows("SELECT path FROM patterns")).map((r) => r.path));
  const todo = files.filter((f) => !done.has(path.relative(root, f).split(path.sep).join("/")));
  log(`library scan: ${files.length} files, ${todo.length} new`);
  let indexed = 0, unusable = 0, batch = 0;
  for (const f of todo) {
    const r = analyzeFile(f, root);
    if (!r) { unusable++; continue; }
    try {
      const [info] = await q(
        "INSERT IGNORE INTO patterns(path, filename, folder, size, bars, tempo, " +
        "time_sig, swing, density, is_fill, num_notes, added_at, root) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [r.path, r.filename, r.folder, r.size, r.bars, r.tempo,
         r.time_sig, r.swing, r.density, r.is_fill, r.num_notes,
         new Date().toISOString().slice(0, 16).replace("T", " "), root]);
      const fid = info.insertId;
      if (fid) {
        // merged instr+groove rows (identical keys in the SQLite layout)
        const seen = new Set();
        for (const [i, h] of Object.entries(r.instruments)) {
          await q("INSERT IGNORE INTO pattern_instr (file_id, instr, hits, mask) VALUES (?,?,?,?)",
            [fid, i, h, r.groove[i] != null ? r.groove[i] : null]);
          seen.add(i);
        }
        for (const [i, m] of Object.entries(r.groove)) {
          if (!seen.has(i)) {
            await q("INSERT IGNORE INTO pattern_instr (file_id, instr, hits, mask) VALUES (?,?,?,?)",
              [fid, i, 0, m]);
          }
        }
        // raw bytes into the blob store
        try {
          await q("INSERT IGNORE INTO pattern_blobs (pattern_id, data) VALUES (?,?)",
            [fid, fs.readFileSync(f)]);
        } catch (e) {
          log(`blob skipped ${r.path}: ${e.message}`);
        }
        indexed++;
      }
    } catch (e) {
      log(`insert failed ${f}: ${e.message}`);
    }
    if (++batch >= 500) { batch = 0; log(`… ${indexed} indexed so far`); }
  }
  const total = (await one("SELECT COUNT(*) c FROM patterns")).c;
  return { scanned: files.length, new: todo.length, indexed, unusable, total };
}

async function stats() {
  const folders = await rows(
    "SELECT folder, COUNT(*) patterns FROM patterns GROUP BY folder ORDER BY COUNT(*) DESC");
  const total = (await one("SELECT COUNT(*) c FROM patterns")).c;
  return { total, folders };
}

async function search(qs) {
  const where = [], params = [];
  if (qs.q) { where.push("(filename LIKE ? OR path LIKE ?)"); params.push(`%${qs.q}%`, `%${qs.q}%`); }
  if (qs.folder) { where.push("folder = ?"); params.push(qs.folder); }
  if (+qs.bpmMin) { where.push("tempo >= ?"); params.push(+qs.bpmMin); }
  if (+qs.bpmMax) { where.push("tempo <= ?"); params.push(+qs.bpmMax); }
  if (qs.sig) { where.push("time_sig = ?"); params.push(qs.sig); }
  if (qs.swing === "swing") where.push("swing >= 1.25");
  else if (qs.swing === "straight") where.push("swing < 1.25");
  if (qs.fill === "fill") where.push("is_fill = 1");
  else if (qs.fill === "groove") where.push("is_fill = 0");
  for (const i of [].concat(qs.instr || [])) {
    where.push("id IN (SELECT file_id FROM pattern_instr WHERE instr = ?)"); params.push(i);
  }
  for (const i of [].concat(qs.noinstr || [])) {
    where.push("id NOT IN (SELECT file_id FROM pattern_instr WHERE instr = ?)"); params.push(i);
  }
  for (const instr of GROOVE_INSTR) {
    const bits = +qs["mask_" + instr];
    if (!bits) continue;
    where.push(qs.exact
      ? "id IN (SELECT file_id FROM pattern_instr WHERE instr = ? AND mask = ?)"
      : "id IN (SELECT file_id FROM pattern_instr WHERE instr = ? AND (mask & ?) = ?)");
    if (qs.exact) params.push(instr, bits);
    else params.push(instr, bits, bits);
  }
  const clause = where.length ? "WHERE " + where.join(" AND ") : "";
  const total = (await one(`SELECT COUNT(*) c FROM patterns ${clause}`, params)).c;
  const rws = await rows(
    `SELECT id, path, folder, bars, tempo, time_sig, swing, density, is_fill, num_notes
     FROM patterns ${clause} ORDER BY folder, path LIMIT ? OFFSET ?`,
    [...params, Math.min(200, +qs.limit || 60), +qs.offset || 0]);
  const items = [];
  for (const r of rws) {
    const instrs = await rows(
      "SELECT instr, hits, mask FROM pattern_instr WHERE file_id = ? ORDER BY hits DESC", [r.id]);
    items.push({
      ...r, timeSig: r.time_sig, isFill: r.is_fill, numNotes: r.num_notes,
      instruments: instrs.map((x) => x.instr),
      groove: Object.fromEntries(
        instrs.filter((x) => x.mask != null).map((x) => [x.instr, x.mask])),
    });
  }
  return { total, items };
}

// Raw source bytes of an item: blob store first, disk fallback.
async function itemBytes(id) {
  const row = await one("SELECT data FROM pattern_blobs WHERE pattern_id = ?", [id]);
  if (row && row.data) return Buffer.from(row.data);
  const disk = await itemPath(id);
  return fs.readFileSync(disk);
}

// Absolute path of an indexed item (root stored per row — corpora coexist).
async function itemPath(id) {
  const row = await one("SELECT path, root FROM patterns WHERE id = ?", [id]);
  if (!row || !row.root) throw new Error(`no library item ${id} (or no root — rescan)`);
  return path.join(row.root, row.path);
}

// Item bytes as ONE format-0 GM-ch10 file. Full songs often split the kit
// across several ch-10 tracks (Kick/Snare/OH/…) — merge every drum track
// so consumers get the whole kit in one channel. Fixed 16th durations
// (consumers clamp anyway).
async function itemMidi(id) {
  const parsed = parseMidi(await itemBytes(id));
  if (!parsed) throw new Error("cannot re-parse item");
  const notes = [];
  for (const t of parsed.tracks)
    for (const n of t.notesByChannel[9] || []) notes.push(n);
  if (!notes.length) throw new Error("no ch-10 notes in item");
  notes.sort((a, b) => a.tick - b.tick);

  const division = parsed.division;
  const dur = Math.max(1, Math.round(division / 4));
  const events = [];
  const tempoUs = Math.round(60000000 / parsed.tempo);
  events.push([0, 0, Buffer.from([0xff, 0x51, 0x03,
    (tempoUs >> 16) & 0xff, (tempoUs >> 8) & 0xff, tempoUs & 0xff])]);
  events.push([0, 1, Buffer.from([0xff, 0x58, 0x04, 4, 2, 24, 8])]); // keep 4/4 grid
  for (const n of notes) {
    const key = Math.max(0, Math.min(127, n.key));
    const vel = Math.max(1, Math.min(127, n.vel || 96));
    events.push([n.tick, 2, Buffer.from([0x99, key, vel])]);
    events.push([n.tick + dur, 1, Buffer.from([0x89, key, 0])]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  let last = 0;
  for (const [tick, , msg] of events) {
    let d = tick - last;
    const bytes = [];
    bytes.unshift(d & 0x7f); d >>= 7;
    while (d) { bytes.unshift(0x80 | (d & 0x7f)); d >>= 7; }
    out.push(Buffer.from(bytes), msg);
    last = tick;
  }
  out.push(Buffer.from([0x00, 0xff, 0x2f, 0x00]));
  const track = Buffer.concat(out);
  return Buffer.concat([
    Buffer.from("MThd"), Buffer.from([0, 0, 0, 6, 0, 0, 0, 1,
      (division >> 8) & 0xff, division & 0xff]),
    Buffer.from("MTrk"),
    Buffer.from(track.length.toString(16).padStart(8, "0"), "hex"),
    track,
  ]);
}

// Normalized notes of an item for remote consumers (iOS patterns sheet
// S172): the drum track (ch 10 first, else looks-like-drums — the same
// rule as analyzeFile) re-parsed and snapped to the 384-tick bar grid.
// x = ticks (multiples of TICKS_PER_STEP), i = GM_MAP bucket (the app's
// abstract kit vocabulary), v = velocity 1-127. Bar-shifted so x=0 is
// the groove's first sounding bar — same alignment as the groove masks.
// Capped at 16 bars to bound the JSON (consumers loop ≤4 bars anyway).
async function itemNotes(id) {
  const parsed = parseMidi(await itemBytes(id));
  if (!parsed) throw new Error("cannot re-parse item");
  let drumNotes = null;
  outer: for (const t of parsed.tracks) {
    const chans = Object.keys(t.notesByChannel).map(Number)
      .sort((a, b) => (a === 9 ? -1 : b === 9 ? 1 : a - b));
    for (const ch of chans) {
      const notes = t.notesByChannel[ch];
      if (ch === 9 || looksLikeDrums(notes)) { drumNotes = notes; break outer; }
    }
  }
  if (!drumNotes || !drumNotes.length) throw new Error("no drum notes in item");
  const scale = TICKS_PER_BAR / (4 * parsed.division);
  let first = Infinity;
  for (const n of drumNotes) if (n.tick < first) first = n.tick;
  const shift = Math.floor((first * scale) / TICKS_PER_BAR) * TICKS_PER_BAR;
  const capX = TICKS_PER_BAR * 16;
  const notes = [];
  let lastX = 0;
  for (const n of drumNotes) {
    const instr = NOTE_MAP[n.key];
    if (!instr) continue;
    const x = Math.round(((n.tick * scale - shift) / TICKS_PER_STEP)) * TICKS_PER_STEP;
    if (x < 0 || x >= capX) continue;
    lastX = Math.max(lastX, x);
    notes.push({ i: instr, x, v: Math.max(1, Math.min(127, n.vel || 96)) });
  }
  if (!notes.length) throw new Error("no mapped drum notes in item");
  const bars = Math.max(1, Math.ceil(lastX / TICKS_PER_BAR) || 1);
  notes.sort((a, b) => a.x - b.x || (a.i < b.i ? -1 : a.i > b.i ? 1 : 0));
  return { bars, notes };
}

module.exports = { scan, stats, search, itemPath, itemBytes, itemMidi, itemNotes, GROOVE_INSTR };
