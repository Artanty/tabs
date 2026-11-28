// One-time migration: SQLite (tabs.db + data/library.db) → MySQL.
// Gentle on the shared-hosting DB per requirement:
//   - relational rows in chunks of 200, ~150 ms pause between chunks;
//   - .mid blobs in chunks of 20 files, ~500 ms pause (≈15–20 min total).
// Idempotent: INSERT IGNORE + explicit ids, safe to re-run after interruption.

const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { applySchema, one, q, rows } = require("../db");

const ROOT_DIR = path.join(__dirname, "..", "..");
const TABS_DB = path.join(ROOT_DIR, "tabs.db");
const LIB_DB = path.join(ROOT_DIR, "data", "library.db");
const MAX_BLOB = 16 * 1024 * 1024; // typical hosting max_allowed_packet

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function copyTable(name, sql, map, chunk = 200, pause = 150) {
  const src = new DatabaseSync(TABS_DB, { readOnly: true });
  const data = src.prepare(sql).all().map(map);
  src.close();
  let n = 0;
  for (let i = 0; i < data.length; i += chunk) {
    const slice = data.slice(i, i + chunk);
    if (slice.length) await q(`INSERT IGNORE INTO ${name} VALUES ?`, [slice]);
    n += slice.length;
    await sleep(pause);
  }
  console.log(`[migrate] ${name}: ${n} rows`);
  return n;
}

async function migrateRelational() {
  await copyTable("artists", "SELECT * FROM artists", (r) => [r.id, r.name, r.slug]);
  await copyTable("songs", "SELECT * FROM songs", (r) => [r.id, r.artist_id, r.title]);
  await copyTable("files", "SELECT * FROM files",
    (r) => [r.id, r.sha256, r.filename, r.ext, r.path, r.size, r.status, r.error ?? null, r.created_at]);
  await copyTable("tabs", "SELECT * FROM tabs",
    (r) => [r.id, r.file_id, r.song_id, r.title ?? null, r.album ?? null, r.tempo ?? null,
            r.gp_version ?? null, r.measures ?? null, r.capo ?? null,
            r.tunings ?? null, r.tracks ?? null, r.created_at]);
  await copyTable("ug_tabs", "SELECT * FROM ug_tabs",
    (r) => [r.id, r.ug_id, r.song_id, r.title ?? null, r.ug_type, r.rating ?? null,
            r.votes ?? null, r.version ?? null, r.difficulty ?? null, r.url, r.content, r.created_at]);
  await copyTable("folders", "SELECT * FROM folders", (r) => [r.id, r.name, r.created_at]);
  await copyTable("folder_items", "SELECT * FROM folder_items",
    (r) => [r.folder_id, r.kind, r.tab_id, r.created_at]);
  await copyTable("favorites", "SELECT * FROM favorites",
    (r) => [r.id, r.kind, r.ref_id, r.tab_kind, r.created_at]);

  // chords: no explicit id needed to be stable, but keep it anyway
  await copyTable("chords", "SELECT * FROM chords",
    (r) => [r.id, r.root, r.quality, r.name, r.notes, r.base_fret, r.frets]);

  // rebuild search index rows from tabs + relations
  const src = new DatabaseSync(TABS_DB, { readOnly: true });
  const fts = src.prepare(`
    SELECT t.id, t.title, a.name AS artist, t.album
    FROM tabs t JOIN songs s ON s.id = t.song_id JOIN artists a ON a.id = s.artist_id
  `).all();
  src.close();
  let n = 0;
  for (let i = 0; i < fts.length; i += 200) {
    const slice = fts.slice(i, i + 200)
      .map((r) => [r.id, r.title ?? "", r.artist ?? "", r.album ?? ""]);
    if (slice.length) await q("INSERT IGNORE INTO tabs_search VALUES ?", [slice]);
    n += slice.length;
    await sleep(150);
  }
  console.log(`[migrate] tabs_search: ${n} rows`);
}

async function migratePatterns() {
  if (!fs.existsSync(LIB_DB)) { console.log("[migrate] no library.db — skipping patterns"); return; }
  const src = new DatabaseSync(LIB_DB, { readOnly: true });
  const files = src.prepare("SELECT * FROM files").all();
  const instr = src.prepare("SELECT * FROM file_instr").all();
  const groove = src.prepare("SELECT * FROM groove").all();
  src.close();
  const instrBy = new Map();
  for (const r of instr) (instrBy.get(r.file_id) ?? instrBy.set(r.file_id, []).get(r.file_id)).push(r);
  const grooveBy = new Map();
  for (const r of groove) (grooveBy.get(r.file_id) ?? grooveBy.set(r.file_id, []).get(r.file_id)).push(r);

  let n = 0;
  for (let i = 0; i < files.length; i += 200) {
    const slice = files.slice(i, i + 200).map((r) => [
      r.id, r.path, r.filename ?? null, r.folder ?? null, r.size ?? null, r.bars ?? null,
      r.tempo ?? null, r.time_sig ?? null, r.swing ?? null, r.density ?? null,
      r.is_fill ?? 0, r.num_notes ?? null, r.added_at ?? null, r.root ?? null,
    ]);
    if (slice.length) await q("INSERT IGNORE INTO patterns VALUES ?", [slice]);
    n += slice.length;
    await sleep(150);
  }
  console.log(`[migrate] patterns: ${n} rows`);

  // merged pattern_instr (file_instr.hits + groove.mask share the key)
  const merged = new Map(); // fid+instr -> [fid, instr, hits, mask]
  for (const r of instr) merged.set(`${r.file_id}:${r.instr}`, [r.file_id, r.instr, r.hits, null]);
  for (const r of groove) {
    const k = `${r.file_id}:${r.instr}`;
    const cur = merged.get(k);
    if (cur) cur[3] = r.mask; else merged.set(k, [r.file_id, r.instr, 0, r.mask]);
  }
  const mrows = [...merged.values()];
  let m = 0;
  for (let i = 0; i < mrows.length; i += 200) {
    const slice = mrows.slice(i, i + 200);
    if (slice.length) await q("INSERT IGNORE INTO pattern_instr VALUES ?", [slice]);
    m += slice.length;
    await sleep(150);
  }
  console.log(`[migrate] pattern_instr: ${m} rows`);
}

async function migrateBlobs() {
  const src = new DatabaseSync(LIB_DB, { readOnly: true });
  const files = src.prepare("SELECT id, path, root FROM files").all();
  src.close();
  const done = new Set((await rows("SELECT pattern_id FROM pattern_blobs")).map((r) => r.pattern_id));
  const todo = files.filter((r) => !done.has(r.id));
  console.log(`[migrate] blobs: ${todo.length} to upload (${done.size} already there)`);
  const skipped = [];
  let n = 0, bytes = 0;
  const CHUNK = 20, PAUSE = 500;
  for (let i = 0; i < todo.length; i += CHUNK) {
    for (const r of todo.slice(i, i + CHUNK)) {
      const full = path.join(r.root || "", r.path);
      let data;
      try { data = fs.readFileSync(full); } catch { skipped.push(r.path); continue; }
      if (data.length > MAX_BLOB) { skipped.push(`${r.path} (${(data.length / 1048576).toFixed(1)}MB)`); continue; }
      try {
        await q("INSERT IGNORE INTO pattern_blobs (pattern_id, data) VALUES (?,?)", [r.id, data]);
        n++; bytes += data.length;
      } catch (e) {
        skipped.push(`${r.path}: ${e.message}`);
      }
    }
    if ((i / CHUNK) % 10 === 0) {
      console.log(`[migrate] blobs: ${n}/${todo.length} (${(bytes / 1048576).toFixed(0)} MB)`);
    }
    await sleep(PAUSE);
  }
  console.log(`[migrate] blobs done: ${n} uploaded, ${(bytes / 1048576).toFixed(0)} MB`);
  if (skipped.length) {
    console.log(`[migrate] SKIPPED ${skipped.length}:`);
    for (const s of skipped.slice(0, 30)) console.log("  - " + s);
  }
}

async function verify() {
  const counts = {};
  for (const t of ["artists", "songs", "files", "tabs", "ug_tabs", "folders", "folder_items",
                   "favorites", "chords", "tabs_search", "patterns", "pattern_instr", "pattern_blobs"]) {
    counts[t] = (await one(`SELECT COUNT(*) c FROM ${t}`)).c;
  }
  console.log("[verify] MySQL counts:", JSON.stringify(counts, null, 1));

  const src = new DatabaseSync(TABS_DB, { readOnly: true });
  for (const t of ["artists", "songs", "files", "tabs", "ug_tabs", "favorites"]) {
    const c = src.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
    if (c !== counts[t]) console.warn(`[verify] MISMATCH ${t}: sqlite=${c} mysql=${counts[t]}`);
  }
  src.close();
}

(async () => {
  console.log("[migrate] applying schema…");
  await applySchema();
  await migrateRelational();
  await migratePatterns();
  await migrateBlobs();
  await verify();
  const { pool } = require("../db");
  await pool.end();
  console.log("[migrate] all done");
})().catch((e) => { console.error("[migrate] FAILED:", e); process.exit(1); });
