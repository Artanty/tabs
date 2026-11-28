const { importer, Settings } = require("@coderline/alphatab");
const { one, q } = require("./db");

const ScoreLoader = importer.ScoreLoader;

function detectGpVersion(bytes) {
  const head = Buffer.from(bytes.slice(0, 80)).toString("latin1");
  const m = /FICHIER GUITAR PRO v(\d+\.\d+)/i.exec(head);
  if (m) return "gp" + m[1];
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const zipName = /[ -~]*(?:\.gpx|\.gp)[ -~]*/.exec(head);
    return zipName && zipName[0] ? "gp6+" : "gp7/8";
  }
  return null;
}

function parseScore(bytes) {
  return ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes), new Settings());
}

function extractMetadata(bytes) {
  const score = parseScore(bytes);
  const tracks = score.tracks.map((t) => {
    const staves = t.staves || [];
    const tunings = staves
      .filter((s) => !s.isPercussion)
      .map((s) => (s.tuning ? Array.from(s.tuning) : []));
    const capo = staves.length ? staves[0].capo || 0 : 0;
    return {
      name: t.name,
      shortName: t.shortName,
      program: t.playbackInfo ? t.playbackInfo.program : undefined,
      isPercussion: staves.some((s) => s.isPercussion),
      tunings,
      capo,
    };
  });
  const mb = score.masterBars || [];
  const tempo =
    mb[0] && mb[0].tempoAutomations && mb[0].tempoAutomations.length
      ? mb[0].tempoAutomations[0].value
      : score.tempo;
  return {
    title: score.title || null,
    artist: score.artist || null,
    album: score.album || null,
    tempo: tempo || null,
    measures: mb.length,
    tracks,
    capo: tracks.length ? Math.max(...tracks.map((t) => t.capo)) : 0,
  };
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function upsertArtist(name) {
  const clean = String(name || "Unknown Artist").trim();
  const slug = slugify(clean) || "unknown-artist";
  await q("INSERT IGNORE INTO artists (name, slug) VALUES (?, ?)", [clean, slug]);
  return (await one("SELECT id FROM artists WHERE slug = ?", [slug])).id;
}

async function upsertSong(artistId, title) {
  const clean = String(title || "Untitled").trim();
  await q("INSERT IGNORE INTO songs (artist_id, title) VALUES (?, ?)", [artistId, clean]);
  return (await one("SELECT id FROM songs WHERE artist_id = ? AND title = ?", [artistId, clean])).id;
}

async function indexFile(fileRow, bytes) {
  const meta = extractMetadata(bytes);
  const artistId = await upsertArtist(meta.artist);
  const songId = await upsertSong(artistId, meta.title);

  await q(
    `INSERT IGNORE INTO tabs
      (file_id, song_id, title, album, tempo, gp_version, measures, capo, tunings, tracks)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [fileRow.id, songId, meta.title, meta.album, meta.tempo, detectGpVersion(bytes),
     meta.measures, meta.capo,
     JSON.stringify(meta.tracks.map((t) => t.tunings)), JSON.stringify(meta.tracks)]
  );

  const { id: tabId } = await one("SELECT id FROM tabs WHERE file_id = ?", [fileRow.id]);
  await q(
    `INSERT IGNORE INTO tabs_search (tab_id, title, artist, album) VALUES (?, ?, ?, ?)`,
    [tabId, meta.title || "", meta.artist || "", meta.album || ""]
  );

  await q("UPDATE files SET status = 'indexed', error = NULL WHERE id = ?", [fileRow.id]);
  return { tabId, meta };
}

module.exports = { extractMetadata, detectGpVersion, indexFile, upsertArtist, upsertSong, slugify, parseScore };
