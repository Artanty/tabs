-- tabs — MySQL 5.7 schema (was SQLite tabs.db + data/library.db).
-- InnoDB, utf8mb4. Applied idempotently on boot (CREATE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS artists (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  slug VARCHAR(255) NOT NULL UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS songs (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  artist_id INT UNSIGNED NOT NULL,
  title VARCHAR(500) NOT NULL,
  -- prefix unique: utf8mb4 composite keys capped at 3072 bytes on MySQL 5.7
  UNIQUE KEY uq_songs_artist_title (artist_id, title(255)),
  CONSTRAINT fk_songs_artist FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS files (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sha256 CHAR(64) NOT NULL UNIQUE,
  filename VARCHAR(500) NOT NULL,
  ext VARCHAR(16) NOT NULL,
  path VARCHAR(1000) NOT NULL,
  size BIGINT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',  -- pending | indexed | error
  error TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_files_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tabs (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  file_id INT UNSIGNED NOT NULL UNIQUE,
  song_id INT UNSIGNED NOT NULL,
  title VARCHAR(500) NULL,
  album VARCHAR(500) NULL,
  tempo INT NULL,
  gp_version VARCHAR(16) NULL,
  measures INT NULL,
  capo INT NULL,
  tunings JSON NULL,
  tracks JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_tabs_song (song_id),
  CONSTRAINT fk_tabs_file FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE,
  CONSTRAINT fk_tabs_song FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ug_tabs (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ug_id BIGINT NOT NULL UNIQUE,
  song_id INT UNSIGNED NOT NULL,
  title VARCHAR(500) NULL,
  ug_type VARCHAR(32) NOT NULL,
  rating DOUBLE NULL,
  votes INT NULL,
  version INT NULL,
  difficulty VARCHAR(16) NULL,
  url VARCHAR(1000) NOT NULL,
  content MEDIUMTEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ug_tabs_song (song_id),
  CONSTRAINT fk_ug_tabs_song FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS folders (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL UNIQUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS folder_items (
  folder_id INT UNSIGNED NOT NULL,
  kind VARCHAR(4) NOT NULL,               -- gp | ug (no FK: polymorphic target)
  tab_id INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (folder_id, kind, tab_id),
  KEY idx_folder_items_tab (kind, tab_id),
  CONSTRAINT fk_folder_items_folder FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS favorites (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(8) NOT NULL,               -- artist | song | tab
  ref_id INT UNSIGNED NOT NULL,
  tab_kind VARCHAR(4) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_favorites (kind, ref_id, tab_kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chords (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  root VARCHAR(8) NOT NULL,
  quality VARCHAR(32) NOT NULL,
  name VARCHAR(64) NOT NULL,
  notes VARCHAR(64) NOT NULL,
  base_fret INT NOT NULL DEFAULT 1,
  frets VARCHAR(64) NOT NULL,
  UNIQUE KEY uq_chords_root_quality (root, quality)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- FTS5 replacement: rows maintained manually on tab insert/delete
-- (same contentless pattern the SQLite code used).
CREATE TABLE IF NOT EXISTS tabs_search (
  tab_id INT UNSIGNED NOT NULL PRIMARY KEY,
  title VARCHAR(500) NULL,
  artist VARCHAR(255) NULL,
  album VARCHAR(500) NULL,
  CONSTRAINT fk_tabs_search_tab FOREIGN KEY (tab_id) REFERENCES tabs(id) ON DELETE CASCADE,
  FULLTEXT KEY ft_tabs_search (title, artist, album)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- pattern library (was data/library.db)
CREATE TABLE IF NOT EXISTS patterns (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  path VARCHAR(1000) NOT NULL,
  UNIQUE KEY uq_patterns_path (path(700)),
  filename VARCHAR(500) NULL,
  folder VARCHAR(255) NULL,
  size INT NULL,
  bars INT NULL,
  tempo DOUBLE NULL,
  time_sig VARCHAR(8) NULL,
  swing DOUBLE NULL,
  density DOUBLE NULL,
  is_fill TINYINT(1) NOT NULL DEFAULT 0,
  num_notes INT NULL,
  added_at DATETIME NULL,
  root VARCHAR(1000) NULL,
  KEY idx_patterns_folder (folder)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- merged from library.db file_instr + groove (identical keys, written together)
CREATE TABLE IF NOT EXISTS pattern_instr (
  file_id INT UNSIGNED NOT NULL,
  instr VARCHAR(8) NOT NULL,
  hits INT NULL,
  mask SMALLINT UNSIGNED NULL,
  PRIMARY KEY (file_id, instr),
  CONSTRAINT fk_pattern_instr_file FOREIGN KEY (file_id) REFERENCES patterns(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- raw .mid bytes (the 4.5 GB corpora); served by GET /api/library/item/:id/midi
CREATE TABLE IF NOT EXISTS pattern_blobs (
  pattern_id INT UNSIGNED NOT NULL PRIMARY KEY,
  data LONGBLOB NOT NULL,
  CONSTRAINT fk_pattern_blobs_pattern FOREIGN KEY (pattern_id) REFERENCES patterns(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
