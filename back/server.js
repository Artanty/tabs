const express = require("express");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { indexFile, upsertArtist, upsertSong } = require("./indexer");
const gpDrums = require("./gpDrums");
const library = require("./library");
const { renderTextTab } = require("./textTab");
const { searchUg, fetchUgTab } = require("./ug");
const { seedChords } = require("./chord-data");
const { applySchema, one, q, rows } = require("./db");

const PORT = process.env.HST_PORT || process.env.PORT || 3042; // safe api-v2 first
const ROOT_DIR = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const BATCH_SIZE = parseInt(process.env.INDEX_BATCH || "200", 10);

const EXTS = [".gp", ".gp3", ".gp4", ".gp5", ".gpx", ".gpif", ".capx", ".musicxml", ".mxl"];

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// mysql2 returns JSON columns as strings in some versions — normalize
function parseJsonField(v) {
  if (v == null) return [];
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return []; } }
  return v;
}

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    console.log(`[req] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`);
  });
  next();
});

const upload = multer({ storage: multer.memoryStorage() });

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

async function attachTabFlags(items) {
  if (!items || !items.length) return items || [];
  const folderMap = await rows(
    `SELECT fi.kind, fi.tab_id, f.id, f.name
     FROM folder_items fi
     JOIN folders f ON f.id = fi.folder_id`
  );
  const favs = await rows(
    `SELECT ref_id AS tab_id, tab_kind AS kind FROM favorites WHERE kind = 'tab'`
  );
  return items.map((it) => ({
    ...it,
    folders: folderMap
      .filter((f) => f.kind === it.kind && f.tab_id === it.id)
      .map((f) => ({ id: f.id, name: f.name })),
    favorited: favs.some((f) => f.kind === it.kind && f.tab_id === it.id),
  }));
}

const TAB_ITEM_SQL = (gpWhere, ugWhere) => `
  SELECT t.id, 'gp' AS kind, t.title, a.name AS artist, a.id AS artist_id,
         s.id AS song_id, s.title AS song_title, t.album, t.tempo,
         t.gp_version, t.measures, NULL AS ug_type, NULL AS rating, NULL AS votes
  FROM tabs t
  JOIN songs s ON s.id = t.song_id
  JOIN artists a ON a.id = s.artist_id
  ${gpWhere || ""}
  UNION ALL
  SELECT u.id, 'ug' AS kind, u.title, a.name AS artist, a.id AS artist_id,
         s.id AS song_id, s.title AS song_title, NULL AS album, NULL AS tempo,
         NULL AS gp_version, NULL AS measures, u.ug_type, u.rating, u.votes
  FROM ug_tabs u
  JOIN songs s ON s.id = u.song_id
  JOIN artists a ON a.id = s.artist_id
  ${ugWhere || ""}`;

async function fetchAllTabItems() {
  const items = await rows(TAB_ITEM_SQL("", ""));
  return attachTabFlags(items);
}

async function fetchFolderTabItems(folderId) {
  const gpWhere = "WHERE EXISTS (SELECT 1 FROM folder_items fi WHERE fi.folder_id = ? AND fi.kind = 'gp' AND fi.tab_id = t.id)";
  const ugWhere = "WHERE EXISTS (SELECT 1 FROM folder_items fi WHERE fi.folder_id = ? AND fi.kind = 'ug' AND fi.tab_id = u.id)";
  const items = await rows(TAB_ITEM_SQL(gpWhere, ugWhere), [folderId, folderId]);
  return attachTabFlags(items);
}

async function fetchFavoriteTabItems() {
  const gpWhere = "WHERE EXISTS (SELECT 1 FROM favorites f WHERE f.kind = 'tab' AND f.tab_kind = 'gp' AND f.ref_id = t.id)";
  const ugWhere = "WHERE EXISTS (SELECT 1 FROM favorites f WHERE f.kind = 'tab' AND f.tab_kind = 'ug' AND f.ref_id = u.id)";
  const items = await rows(TAB_ITEM_SQL(gpWhere, ugWhere));
  return attachTabFlags(items);
}

function isTabExt(name) {
  return EXTS.includes(path.extname(name).toLowerCase());
}

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (isTabExt(entry.name)) out.push(full);
  }
  return out;
}

async function registerFile(absPath, filename) {
  const ext = path.extname(filename).toLowerCase();
  const size = fs.statSync(absPath).size;
  const digest = sha256(fs.readFileSync(absPath));
  const rel = path.relative(ROOT_DIR, absPath);
  const info = await one("SELECT id, status FROM files WHERE sha256 = ?", [digest]);
  if (info) return { id: info.id, status: info.status, duplicate: true };
  const [result] = await q(
    "INSERT INTO files (sha256, filename, ext, path, size, status) VALUES (?, ?, ?, ?, ?, 'pending')",
    [digest, filename, ext, rel, size]
  );
  return { id: result.insertId, status: "pending", duplicate: false };
}

app.get("/api/artists", async (req, res) => {
  try {
    const qv = (req.query.q || "").trim();
    const items = qv
      ? await rows(
          `SELECT a.id, a.name, a.slug, COUNT(DISTINCT s.id) AS song_count
           FROM artists a
           JOIN songs s ON s.artist_id = a.id
           WHERE a.name LIKE ?
           GROUP BY a.id
           ORDER BY a.name`,
          [`%${qv}%`]
        )
      : await rows(
          `SELECT a.id, a.name, a.slug, COUNT(DISTINCT s.id) AS song_count
           FROM artists a
           JOIN songs s ON s.artist_id = a.id
           GROUP BY a.id
           ORDER BY a.name`
        );
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/artists/:id/songs", async (req, res) => {
  try {
    const artist = await one("SELECT id, name FROM artists WHERE id = ?", [req.params.id]);
    if (!artist) return res.status(404).json({ error: "artist not found" });
    const songs = await rows(
      `SELECT s.id, s.title,
              (SELECT COUNT(*) FROM tabs t WHERE t.song_id = s.id) +
              (SELECT COUNT(*) FROM ug_tabs u WHERE u.song_id = s.id) AS tab_count,
              MIN(t.tempo) AS tempo
       FROM songs s
       LEFT JOIN tabs t ON t.song_id = s.id
       WHERE s.artist_id = ?
       GROUP BY s.id
       ORDER BY s.title`,
      [req.params.id]
    );
    console.log(`[artist-songs] id=${req.params.id} artist=${JSON.stringify(artist)} -> ${songs.length} songs`);
    const artistFavorited = !!(await one(
      "SELECT id FROM favorites WHERE kind = 'artist' AND ref_id = ? AND tab_kind = ''",
      [artist.id]
    ));
    const favSongs = new Set(
      (await rows("SELECT ref_id FROM favorites WHERE kind = 'song'")).map((r) => r.ref_id)
    );
    res.json({
      artist: { ...artist, favorited: artistFavorited },
      items: songs.map((s) => ({ ...s, favorited: favSongs.has(s.id) })),
    });
  } catch (err) {
    console.error(`[artist-songs] ERROR id=${req.params.id}: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/songs/:id", async (req, res) => {
  try {
    const song = await one(
      `SELECT s.id, s.title, a.id AS artist_id, a.name AS artist
       FROM songs s
       JOIN artists a ON a.id = s.artist_id
       WHERE s.id = ?`,
      [req.params.id]
    );
    if (!song) return res.status(404).json({ error: "song not found" });
    const tabs = (await rows(
      `SELECT t.id, t.title, t.album, t.tempo, t.gp_version, t.measures,
              t.capo, t.tunings, t.tracks, f.id AS file_id, f.filename,
              f.ext, f.size, 'gp' AS kind
       FROM tabs t
       JOIN files f ON f.id = t.file_id
       WHERE t.song_id = ?
       ORDER BY t.title`,
      [req.params.id]
    )).map((r) => ({
      ...r,
      tunings: parseJsonField(r.tunings),
      tracks: parseJsonField(r.tracks),
    }));
    const ugTabs = (await rows(
      `SELECT u.id, u.title, u.ug_type, u.rating, u.votes, u.version,
              u.difficulty, u.url, 'ug' AS kind
       FROM ug_tabs u
       WHERE u.song_id = ?
       ORDER BY u.rating DESC`,
      [req.params.id]
    )).map((r) => ({
      ...r,
      filename: null,
      ext: null,
      size: null,
      album: null,
      tempo: null,
      gp_version: null,
      measures: null,
      capo: 0,
      tunings: [],
      tracks: [],
    }));
    const favorited = !!(await one(
      "SELECT id FROM favorites WHERE kind = 'song' AND ref_id = ? AND tab_kind = ''",
      [song.id]
    ));
    res.json({ song: { ...song, favorited }, items: await attachTabFlags([...ugTabs, ...tabs]) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/tabs/all", async (_req, res) => {
  try {
    res.json({ items: await fetchAllTabItems() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/tabs/:id", async (req, res) => {
  try {
    const row = await one(
      `SELECT t.id, t.title, t.album, t.tempo, t.gp_version, t.measures,
              t.capo, t.tunings, t.tracks, t.created_at,
              f.id AS file_id, f.filename, f.ext, f.size, f.path,
              a.id AS artist_id, a.name AS artist,
              s.id AS song_id, s.title AS song_title
       FROM tabs t
       JOIN files f ON f.id = t.file_id
       JOIN songs s ON s.id = t.song_id
       JOIN artists a ON a.id = s.artist_id
       WHERE t.id = ?`,
      [req.params.id]
    );
    if (!row) return res.status(404).json({ error: "tab not found" });
    const flagged = (await attachTabFlags([
      {
        ...row,
        kind: "gp",
        tunings: parseJsonField(row.tunings),
        tracks: parseJsonField(row.tracks),
      },
    ]))[0];
    res.json(flagged);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/tabs/:id/file", async (req, res) => {
  try {
    const row = await one(
      "SELECT f.path, f.filename FROM tabs t JOIN files f ON f.id = t.file_id WHERE t.id = ?",
      [req.params.id]
    );
    if (!row || !row.path) return res.status(404).json({ error: "tab not found" });
    const full = path.join(ROOT_DIR, row.path);
    if (!fs.existsSync(full)) return res.status(404).json({ error: "file missing on disk" });
    res.download(full, row.filename);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/tabs/:id/text", async (req, res) => {
  try {
    const row = await one(
      "SELECT f.path FROM tabs t JOIN files f ON f.id = t.file_id WHERE t.id = ?",
      [req.params.id]
    );
    if (!row || !row.path) return res.status(404).json({ error: "tab not found" });
    const full = path.join(ROOT_DIR, row.path);
    if (!fs.existsSync(full)) return res.status(404).json({ error: "file missing on disk" });
    const { parseScore } = require("./indexer");
    const score = parseScore(fs.readFileSync(full));
    res.type("text/plain").send(renderTextTab(score));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GP drum bridge: drum-track candidates, and format-0 GM-ch10 MIDI export
// (feed the result straight into drum_web's import).
app.get("/api/tabs/:id/drums", async (req, res) => {
  try {
    const row = await one(
      "SELECT f.path, f.filename FROM tabs t JOIN files f ON f.id = t.file_id WHERE t.id = ?",
      [req.params.id]
    );
    if (!row || !row.path) return res.status(404).json({ error: "tab not found" });
    const full = path.join(ROOT_DIR, row.path);
    if (!fs.existsSync(full)) return res.status(404).json({ error: "file missing on disk" });
    const bytes = fs.readFileSync(full);
    const track = req.query.track;
    if (track == null) {
      res.json({ ok: true, candidates: gpDrums.drumCandidates(bytes) });
      return;
    }
    const { midi, trackName, noteCount } = gpDrums.scoreToDrumMidi(bytes, parseInt(track, 10));
    const base = path.basename(row.filename || "tab", path.extname(row.filename || "tab"));
    res.setHeader("Content-Type", "audio/midi");
    res.setHeader("Content-Disposition",
      `attachment; filename="${encodeURIComponent(base)} - drums.mid"`);
    res.send(midi);
    console.log(`gpDrums: tab ${req.params.id} track ${track} (${trackName}) → ${noteCount} notes`);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Same bridge for an uploaded GP file (no db round-trip) — drum_web's
// import page can POST here and pipe the reply into its /imp/upload.
app.options("/api/gp/drums", (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.end();
});
app.post("/api/gp/drums", upload.single("file"), (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: "file is required" });
    }
    const bytes = req.file.buffer;
    const track = req.query.track;
    if (track == null) {
      return res.json({ ok: true, candidates: gpDrums.drumCandidates(bytes) });
    }
    const { midi, trackName, noteCount } = gpDrums.scoreToDrumMidi(bytes, parseInt(track, 10));
    const base = path.basename(req.file.originalname || "tab", path.extname(req.file.originalname || "tab"));
    res.setHeader("Content-Type", "audio/midi");
    res.setHeader("Content-Disposition",
      `attachment; filename="${encodeURIComponent(base)} - drums.mid"`);
    res.send(midi);
    console.log(`gpDrums: upload ${base} track ${track} (${trackName}) → ${noteCount} notes`);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/ug/search", async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const result = await searchUg(req.query.q || "", page);
    const ugIds = result.items.map((i) => i.id).filter((id) => id != null);
    const importedIds = new Map();
    if (ugIds.length) {
      // mysql2 expands JS arrays into a parenthesized VALUES list
      const found = await rows("SELECT ug_id, id FROM ug_tabs WHERE ug_id IN (?)", [ugIds]);
      for (const r of found) importedIds.set(Number(r.ug_id), r.id);
    }
    result.items = result.items.map((i) => ({
      ...i,
      imported: i.id != null && importedIds.has(Number(i.id)),
      importedTabId: i.id != null ? importedIds.get(Number(i.id)) || null : null,
    }));
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post("/api/ug/import", async (req, res) => {
  try {
    const url = (req.body && req.body.url || "").trim();
    if (!url) return res.status(400).json({ error: "url is required" });
    const ug = await fetchUgTab(url);
    const artistId = await upsertArtist(ug.artist);
    const songId = await upsertSong(artistId, ug.song);
    const existing = await one("SELECT id FROM ug_tabs WHERE ug_id = ?", [ug.id]);
    if (existing) {
      return res.json({ id: existing.id, kind: "ug", duplicate: true, song_id: songId });
    }
    const [result] = await q(
      `INSERT INTO ug_tabs (ug_id, song_id, title, ug_type, rating, votes, version, difficulty, url, content)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [ug.id, songId, ug.title, ug.type, ug.rating, ug.votes, ug.version, ug.difficulty, ug.url, ug.content]
    );
    res.json({ id: result.insertId, kind: "ug", duplicate: false, song_id: songId });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get("/api/ug/tabs/:id", async (req, res) => {
  try {
    const row = await one(
      `SELECT u.id, u.title, u.ug_type, u.rating, u.votes, u.version,
              u.difficulty, u.url, u.content, u.created_at,
              a.id AS artist_id, a.name AS artist,
              s.id AS song_id, s.title AS song_title
       FROM ug_tabs u
       JOIN songs s ON s.id = u.song_id
       JOIN artists a ON a.id = s.artist_id
       WHERE u.id = ?`,
      [req.params.id]
    );
    if (!row) return res.status(404).json({ error: "tab not found" });
    res.json((await attachTabFlags([{ ...row, kind: "ug" }]))[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/ug/tabs/:id/text", async (req, res) => {
  try {
    const row = await one("SELECT content FROM ug_tabs WHERE id = ?", [req.params.id]);
    if (!row) return res.status(404).json({ error: "tab not found" });
    res.type("text/plain").send(row.content);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/folders", async (_req, res) => {
  try {
    const items = await rows(
      `SELECT f.id, f.name,
              (SELECT COUNT(*) FROM folder_items fi WHERE fi.folder_id = f.id) AS tab_count
       FROM folders f
       ORDER BY f.name`
    );
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/folders", async (req, res) => {
  try {
    const name = String((req.body && req.body.name) || "").trim();
    if (!name) return res.status(400).json({ error: "name is required" });
    const existing = await one("SELECT id FROM folders WHERE name = ?", [name]);
    if (existing) return res.status(409).json({ error: "folder already exists" });
    const [result] = await q("INSERT INTO folders (name) VALUES (?)", [name]);
    res.json({ id: result.insertId, name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/folders/:id", async (req, res) => {
  try {
    const name = String((req.body && req.body.name) || "").trim();
    if (!name) return res.status(400).json({ error: "name is required" });
    const folder = await one("SELECT id FROM folders WHERE id = ?", [req.params.id]);
    if (!folder) return res.status(404).json({ error: "folder not found" });
    const clash = await one("SELECT id FROM folders WHERE name = ? AND id != ?", [name, folder.id]);
    if (clash) return res.status(409).json({ error: "folder already exists" });
    await q("UPDATE folders SET name = ? WHERE id = ?", [name, folder.id]);
    res.json({ id: Number(folder.id), name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/folders/:id", async (req, res) => {
  try {
    const [result] = await q("DELETE FROM folders WHERE id = ?", [req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ error: "folder not found" });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/folders/:id", async (req, res) => {
  try {
    const folder = await one(
      `SELECT f.id, f.name,
              (SELECT COUNT(*) FROM folder_items fi WHERE fi.folder_id = f.id) AS tab_count
       FROM folders f WHERE f.id = ?`,
      [req.params.id]
    );
    if (!folder) return res.status(404).json({ error: "folder not found" });
    res.json({ folder, items: await fetchFolderTabItems(folder.id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/folders/:id/items", async (req, res) => {
  try {
    const folder = await one("SELECT id FROM folders WHERE id = ?", [req.params.id]);
    if (!folder) return res.status(404).json({ error: "folder not found" });
    const kind = req.body && req.body.kind === "ug" ? "ug" : "gp";
    const tabId = Number(req.body && req.body.tab_id);
    if (!tabId) return res.status(400).json({ error: "tab_id is required" });
    await q("INSERT IGNORE INTO folder_items (folder_id, kind, tab_id) VALUES (?, ?, ?)",
      [folder.id, kind, tabId]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/folders/:id/items/:kind/:tabId", async (req, res) => {
  try {
    const kind = req.params.kind === "ug" ? "ug" : "gp";
    await q("DELETE FROM folder_items WHERE folder_id = ? AND kind = ? AND tab_id = ?",
      [req.params.id, kind, Number(req.params.tabId)]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/favorites", async (_req, res) => {
  try {
    const artists = await rows(
      `SELECT a.id, a.name
       FROM favorites f JOIN artists a ON a.id = f.ref_id
       WHERE f.kind = 'artist'
       ORDER BY a.name`
    );
    const songs = (await rows(
      `SELECT s.id, s.title, a.id AS artist_id, a.name AS artist,
              (SELECT GROUP_CONCAT(f.name SEPARATOR '||') FROM (
                 SELECT DISTINCT f2.name AS name FROM folders f2
                 WHERE EXISTS (
                   SELECT 1 FROM folder_items fi
                   WHERE fi.folder_id = f2.id AND fi.kind = 'gp'
                     AND fi.tab_id IN (SELECT t.id FROM tabs t WHERE t.song_id = s.id)
                 )
                 OR EXISTS (
                   SELECT 1 FROM folder_items fi
                   WHERE fi.folder_id = f2.id AND fi.kind = 'ug'
                     AND fi.tab_id IN (SELECT u.id FROM ug_tabs u WHERE u.song_id = s.id)
                 )
               ) f) AS folders
       FROM favorites fv
       JOIN songs s ON s.id = fv.ref_id
       JOIN artists a ON a.id = s.artist_id
       WHERE fv.kind = 'song'
       ORDER BY a.name, s.title`
    )).map((r) => ({
      ...r,
      folders: r.folders ? r.folders.split("||") : [],
    }));
    res.json({ artists, songs, tabs: await fetchFavoriteTabItems() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/favorites", async (req, res) => {
  try {
    const kind = req.body && req.body.kind;
    if (!["artist", "song", "tab"].includes(kind)) {
      return res.status(400).json({ error: "kind must be artist, song or tab" });
    }
    const refId = Number(req.body && req.body.ref_id);
    if (!refId) return res.status(400).json({ error: "ref_id is required" });
    const tabKind = kind === "tab" ? (req.body.tab_kind === "ug" ? "ug" : "gp") : "";
    const existing = await one(
      "SELECT id FROM favorites WHERE kind = ? AND ref_id = ? AND tab_kind = ?",
      [kind, refId, tabKind]
    );
    if (existing) {
      await q("DELETE FROM favorites WHERE id = ?", [existing.id]);
      return res.json({ active: false });
    }
    await q("INSERT INTO favorites (kind, ref_id, tab_kind) VALUES (?, ?, ?)",
      [kind, refId, tabKind]);
    res.json({ active: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/favorites/ids", async (_req, res) => {
  try {
    const all = await rows("SELECT kind, ref_id, tab_kind FROM favorites");
    const artists = all.filter((r) => r.kind === "artist").map((r) => r.ref_id);
    const songs = all.filter((r) => r.kind === "song").map((r) => r.ref_id);
    const tabs = all
      .filter((r) => r.kind === "tab")
      .map((r) => ({ id: r.ref_id, kind: r.tab_kind }));
    res.json({ artists, songs, tabs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/search", async (req, res) => {
  try {
    const qv = (req.query.q || "").trim();
    if (!qv) return res.json({ items: [] });
    const tokens = qv.replace(/["+\-*<>()~]/g, " ").split(/\s+/).filter(Boolean);
    const allLong = tokens.length > 0 && tokens.every((t) => t.length >= 4);
    let items = [];
    if (allLong) {
      // InnoDB FULLTEXT: prefix-match each token in boolean mode
      const match = tokens.map((t) => `+${t}*`).join(" ");
      items = await rows(
        `SELECT t.id, t.title, a.name AS artist, t.album, a.id AS artist_id,
                a.slug AS artist_slug, s.id AS song_id,
                MATCH(f.title, f.artist, f.album) AGAINST (? IN BOOLEAN MODE) AS score
         FROM tabs_search f
         JOIN tabs t ON t.id = f.tab_id
         JOIN songs s ON s.id = t.song_id
         JOIN artists a ON a.id = s.artist_id
         WHERE MATCH(f.title, f.artist, f.album) AGAINST (? IN BOOLEAN MODE)
         ORDER BY score DESC
         LIMIT 50`,
        [match, match]
      );
    } else {
      // short tokens: InnoDB ignores <4-char words — plain LIKE fallback
      items = await rows(
        `SELECT t.id, t.title, a.name AS artist, t.album, a.id AS artist_id,
                a.slug AS artist_slug, s.id AS song_id
         FROM tabs t
         JOIN songs s ON s.id = t.song_id
         JOIN artists a ON a.id = s.artist_id
         WHERE t.title LIKE ? OR a.name LIKE ? OR t.album LIKE ?
         ORDER BY t.title
         LIMIT 50`,
        [`%${qv}%`, `%${qv}%`, `%${qv}%`]
      );
    }
    const ugRows = (await rows(
      `SELECT u.id, u.title, u.ug_type, u.rating, u.votes,
              a.name AS artist, a.id AS artist_id, s.id AS song_id
       FROM ug_tabs u
       JOIN songs s ON s.id = u.song_id
       JOIN artists a ON a.id = s.artist_id
       WHERE s.title LIKE ? OR a.name LIKE ?
       LIMIT 20`,
      [`%${qv}%`, `%${qv}%`]
    )).map((r) => ({
      id: r.id,
      title: r.title,
      artist: r.artist,
      album: r.ug_type,
      rank: 0,
      artist_id: r.artist_id,
      artist_slug: "",
      song_id: r.song_id,
      kind: "ug",
      ug_rating: r.rating,
      ug_votes: r.votes,
    }));
    res.json({ items: [...ugRows, ...items] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/import/scan", async (req, res) => {
  try {
    const dir = (req.body.dir || "").trim();
    if (!dir) return res.status(400).json({ error: "dir is required" });
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      return res.status(400).json({ error: "dir is not a valid directory" });
    }
    const files = walk(dir, []);
    let added = 0;
    let duplicates = 0;
    for (const f of files) {
      const result = await registerFile(f, path.basename(f));
      if (result.duplicate) duplicates++;
      else added++;
    }
    res.json({ scanned: files.length, added, duplicates });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/import/upload", upload.array("files"), async (req, res) => {
  try {
    const files = req.files || [];
    const results = [];
    for (const f of files) {
      if (!isTabExt(f.originalname)) continue;
      const safe = path.basename(f.originalname);
      const rel = path.join("data", "uploads", safe);
      const full = path.join(ROOT_DIR, rel);
      let n = 1;
      let target = full;
      while (fs.existsSync(target)) {
        const ext = path.extname(safe);
        target = path.join(ROOT_DIR, "data", "uploads", `${path.basename(safe, ext)} (${n})${ext}`);
        n++;
      }
      fs.writeFileSync(target, f.buffer);
      const digest = sha256(f.buffer);
      const existing = await one("SELECT id, status FROM files WHERE sha256 = ?", [digest]);
      if (existing) {
        fs.unlinkSync(target);
        results.push({ filename: safe, duplicate: true, status: existing.status });
        continue;
      }
      const relTarget = path.relative(ROOT_DIR, target);
      const [result] = await q(
        "INSERT INTO files (sha256, filename, ext, path, size, status) VALUES (?, ?, ?, ?, ?, 'pending')",
        [digest, safe, path.extname(safe), relTarget, f.size]
      );
      results.push({ filename: safe, id: result.insertId, status: "pending", duplicate: false });
    }
    res.json({ uploaded: results.length, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/import/index", async (req, res) => {
  try {
    const batch = req.body && req.body.limit ? Math.min(parseInt(req.body.limit, 10), 5000) : BATCH_SIZE;
    const folderId = req.body && req.body.folder_id ? Number(req.body.folder_id) : 0;
    if (folderId && !(await one("SELECT id FROM folders WHERE id = ?", [folderId]))) {
      return res.status(404).json({ error: "folder not found" });
    }
    const pending = await rows("SELECT * FROM files WHERE status = 'pending' LIMIT ?", [batch]);
    let ok = 0;
    let failed = 0;
    const errors = [];
    for (const fileRow of pending) {
      try {
        const full = path.join(ROOT_DIR, fileRow.path);
        if (!fs.existsSync(full)) throw new Error("file missing on disk");
        const indexed = await indexFile(fileRow, fs.readFileSync(full));
        if (folderId) {
          await q("INSERT IGNORE INTO folder_items (folder_id, kind, tab_id) VALUES (?, 'gp', ?)",
            [folderId, indexed.tabId]);
        }
        ok++;
      } catch (err) {
        failed++;
        errors.push({ filename: fileRow.filename, error: err.message });
        await q("UPDATE files SET status = 'error', error = ? WHERE id = ?",
          [err.message, fileRow.id]);
      }
    }
    const remaining = (await one("SELECT COUNT(*) AS c FROM files WHERE status = 'pending'")).c;
    res.json({ processed: pending.length, ok, failed, remaining, errors: errors.slice(0, 20) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/import/status", async (_req, res) => {
  try {
    const count = async (status) =>
      (await one("SELECT COUNT(*) AS c FROM files WHERE status = ?", [status])).c;
    res.json({
      pending: await count("pending"),
      indexed: await count("indexed"),
      error: await count("error"),
      total: (await one("SELECT COUNT(*) AS c FROM files")).c,
      artists: (await one("SELECT COUNT(*) AS c FROM artists")).c,
      songs: (await one("SELECT COUNT(*) AS c FROM songs")).c,
      tabs: (await one("SELECT COUNT(*) AS c FROM tabs")).c,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/health", (_req, res) => res.json({ ok: true }));

// --- Library (drum-pattern index; consumers: drum web /library, future iOS)
// CORS-open: the drum_web page (origin :8080) calls these directly.
app.use("/api/library", (req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    return res.end();
  }
  next();
});
app.get("/api/library/stats", async (_req, res) =>
  res.json({ ok: true, ...(await library.stats()) }));
app.get("/api/library/search", async (req, res) => {
  try {
    const qs = { ...req.query };
    for (const k of ["instr", "noinstr"]) qs[k] = [].concat(req.query[k] || []);
    res.json({ ok: true, ...(await library.search(qs)) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
app.get("/api/library/item/:id/midi", async (req, res) => {
  try {
    const midi = await library.itemMidi(parseInt(req.params.id, 10));
    res.setHeader("Content-Type", "audio/midi");
    res.send(midi);
  } catch (err) { res.status(404).json({ error: err.message }); }
});
app.get("/api/library/item/:id/notes", async (req, res) => {
  try {
    res.json({ ok: true,
      ...(await library.itemNotes(parseInt(req.params.id, 10))) });
  } catch (err) { res.status(404).json({ error: err.message }); }
});
app.post("/api/library/scan", async (req, res) => {
  try {
    const root = String(req.body.root || "").trim();
    const folders = Array.isArray(req.body.folders) && req.body.folders.length
      ? req.body.folders : null;
    const limit = parseInt(req.body.limit, 10) || 0;
    const stats = await library.scan(root, folders, limit,
      (m) => console.log("[library] " + m));
    res.json({ ok: true, stats, root });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get("/api/chords/qualities", async (_req, res) => {
  res.json((await rows(`SELECT DISTINCT quality FROM chords ORDER BY id`)).map((r) => r.quality));
});

app.get("/api/chords", async (req, res) => {
  const { q: qs, quality } = req.query;
  let sql = `SELECT id, root, quality, name, notes, base_fret, frets FROM chords WHERE 1=1`;
  const params = [];
  if (quality) {
    sql += ` AND quality = ?`;
    params.push(String(quality));
  }
  if (qs) {
    sql += ` AND (name LIKE ? OR notes LIKE ?)`;
    params.push(`%${qs}%`, `%${qs}%`);
  }
  sql += ` ORDER BY id`;
  res.json(await rows(sql, params));
});

// OpenAPI metadata (feat openapi v2 contract: handler.openapi on the route stack).
// Post-hoc table — route definitions above stay untouched; the openapi feature
// walks app._router.stack at request time, so this cannot drift from the routes.
app.set("openapi title", "tabs");
app.set("openapi version", "1.0.0");
const OPENAPI_DOCS = {
  "GET /api/artists": "List artists with song/tab counts",
  "GET /api/artists/:id/songs": "List an artist's songs",
  "GET /api/songs/:id": "Song detail with its tabs",
  "GET /api/tabs/all": "All tabs (id, song, artist) — no file bodies",
  "GET /api/tabs/:id": "Tab metadata",
  "GET /api/tabs/:id/file": "Download the tab source file (.gp* / text)",
  "GET /api/tabs/:id/text": "Tab rendered as plain text",
  "GET /api/tabs/:id/drums": "Drum-track summary extracted from the GP file",
  "POST /api/gp/drums": "Extract drums from an uploaded GP file (multipart)",
  "GET /api/ug/search": "Search Ultimate Guitar tabs",
  "POST /api/ug/import": "Import a tab from Ultimate Guitar",
  "GET /api/ug/tabs/:id": "UG tab metadata",
  "GET /api/ug/tabs/:id/text": "UG tab content as text",
  "GET /api/folders": "List folders",
  "POST /api/folders": "Create a folder",
  "PATCH /api/folders/:id": "Rename a folder",
  "DELETE /api/folders/:id": "Delete a folder",
  "GET /api/folders/:id": "Folder detail with items",
  "POST /api/folders/:id/items": "Add an item to a folder",
  "DELETE /api/folders/:id/items/:kind/:tabId": "Remove an item from a folder",
  "GET /api/favorites": "Favorite tabs with details",
  "POST /api/favorites": "Toggle a tab favorite",
  "GET /api/favorites/ids": "Favorite tab ids only",
  "GET /api/search": "Global search (artists, songs, tabs)",
  "POST /api/import/scan": "Scan the server folder for new tab files",
  "POST /api/import/upload": "Upload tab files for import (multipart)",
  "POST /api/import/index": "Index pending uploaded files",
  "GET /api/import/status": "Import queue status",
  "GET /api/health": "Liveness check",
  "GET /api/library/stats": "Pattern library stats (counts, kits)",
  "GET /api/library/search": "Search patterns (groove match or free query)",
  "GET /api/library/item/:id/midi": "Pattern MIDI (all ch-10 tracks merged)",
  "GET /api/library/item/:id/notes": "Pattern note data",
  "POST /api/library/scan": "Scan for new pattern corpora (post-deploy folders)",
  "GET /api/chords/qualities": "Chord quality catalog",
  "GET /api/chords": "Chord lookup from note sets",
};
for (const layer of app._router.stack) {
  if (!layer.route) continue;
  for (const method of Object.keys(layer.route.methods)) {
    const key = `${method.toUpperCase()} ${layer.route.path}`;
    const meta = OPENAPI_DOCS[key]
      || (layer.route.path instanceof RegExp ? "SPA fallback — serves index.html for non-/api paths" : null);
    const h = (layer.route.stack || [])[0];
    if (meta && h && h.handle) h.handle.openapi = { summary: meta };
  }
}

// Feature slots (feat backend-slots spec). WHO fills a slot is config
// (FEAT_<ID>_SLOT env rows — absent = dormant); WHERE slots sit is host code.
// The loader is ESM (CommonJS host → dynamic import); it vendors nothing else.
const mountFeatures = async () => {
  const { mountBackendFeatures } = await import("./features/loader.mjs");
  return mountBackendFeatures(app);
};

// Static SPA — serve the built Angular app (web/dist) from this same server,
// so production is ONE process. Dev keeps `ng serve` + proxy on :4200.
// Registered AFTER feature mounting so feat routes (e.g. /openapi.json)
// win over the SPA fallback.
const serveStatic = () => {
  const WEB_DIST = path.join(ROOT_DIR, "web", "dist", "tabs-web");
  const WEB_BROWSER = path.join(WEB_DIST, "browser"); // @angular/build layout
  const webRoot = fs.existsSync(WEB_BROWSER) ? WEB_BROWSER : WEB_DIST;
  if (fs.existsSync(path.join(webRoot, "index.html"))) {
    app.use(express.static(webRoot));
    // SPA fallback: everything not caught by an /api route serves index.html,
    // so Angular routes (/patterns, /tab/3, …) survive a page refresh.
    const spaFallback = (_req, res) => {
      res.sendFile(path.join(webRoot, "index.html"));
    };
    spaFallback.openapi = { summary: "SPA fallback — serves index.html for non-/api paths" };
    app.get(/^\/(?!api\/).*/, spaFallback);
  } else {
    console.log("[web] no build found in web/dist — serving API only (run `ng build` in web/)");
  }
};

applySchema()
  .then(() => seedChords())
  .then(mountFeatures)
  .then((mounted) => {
    if (mounted && mounted.length) console.log(`[feat] mounted: ${mounted.join(", ")}`);
    serveStatic();
    app.listen(PORT, () => {
      console.log(`Tabs API (MySQL) listening on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("[db] boot failed:", err.message);
    process.exit(1);
  });
