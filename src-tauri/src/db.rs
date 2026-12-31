//! SQLite store: response cache plus the schema for the local catalog mirror.

use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::error::AppError;
use crate::util;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS kv_cache (
    key        TEXT PRIMARY KEY,
    body       TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kv_cache_expires ON kv_cache(expires_at);

CREATE TABLE IF NOT EXISTS category_tree_cache (
    section    TEXT PRIMARY KEY,
    body       TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);

-- Local catalog mirror. Populated incrementally by the sync engine (v0.2);
-- browse and search read from the live API until a sync has run.
CREATE TABLE IF NOT EXISTS catalog_items (
    section             TEXT NOT NULL,
    id                  INTEGER NOT NULL,
    name                TEXT NOT NULL,
    profile_url         TEXT,
    category_id         INTEGER,
    category_name       TEXT,
    root_category_id    INTEGER,
    root_category_name  TEXT,
    thumb_url           TEXT,
    date_added          INTEGER,
    date_modified       INTEGER,
    version             TEXT,
    submitter_name      TEXT,
    like_count          INTEGER,
    download_count      INTEGER,
    is_nsfw             INTEGER,
    has_content_ratings INTEGER,
    has_files           INTEGER,
    is_obsolete         INTEGER,
    synced_at           INTEGER NOT NULL,
    PRIMARY KEY (section, id)
);
CREATE INDEX IF NOT EXISTS idx_catalog_root_category
    ON catalog_items(section, root_category_id);
CREATE INDEX IF NOT EXISTS idx_catalog_date_added
    ON catalog_items(section, date_added DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS catalog_fts USING fts5(
    name,
    content='catalog_items',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS sync_state (
    section        TEXT PRIMARY KEY,
    next_page      INTEGER NOT NULL DEFAULT 1,
    total_records  INTEGER,
    last_synced_at INTEGER
);

-- Per-mod file index used for load-order conflict detection.
CREATE TABLE IF NOT EXISTS mod_files (
    mod_path  TEXT NOT NULL,
    file_path TEXT NOT NULL,
    PRIMARY KEY (mod_path, file_path)
);
CREATE INDEX IF NOT EXISTS idx_mod_files_path ON mod_files(file_path);

CREATE TABLE IF NOT EXISTS mod_index_meta (
    mod_path   TEXT PRIMARY KEY,
    signature  TEXT NOT NULL,
    indexed_at INTEGER NOT NULL
);
"#;

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> Result<Self, AppError> {
        let conn = Connection::open(path)?;
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.execute_batch(SCHEMA)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn cache_get(&self, key: &str) -> Option<String> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT body FROM kv_cache WHERE key = ?1 AND expires_at > ?2",
            params![key, util::now_unix()],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn cache_put(&self, key: &str, body: &str, ttl_seconds: i64) {
        let now = util::now_unix();
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            "INSERT INTO kv_cache (key, body, fetched_at, expires_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(key) DO UPDATE SET
                 body = excluded.body,
                 fetched_at = excluded.fetched_at,
                 expires_at = excluded.expires_at",
            params![key, body, now, now + ttl_seconds],
        );
    }

    pub fn cache_remove(&self, key: &str) {
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute("DELETE FROM kv_cache WHERE key = ?1", params![key]);
    }

    pub fn cache_clear(&self) {
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute("DELETE FROM kv_cache", []);
    }

    pub fn category_tree_get(&self, section: &str, max_age_seconds: i64) -> Option<String> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT body FROM category_tree_cache WHERE section = ?1 AND fetched_at > ?2",
            params![section, util::now_unix() - max_age_seconds],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn category_tree_put(&self, section: &str, body: &str) {
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            "INSERT INTO category_tree_cache (section, body, fetched_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(section) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at",
            params![section, body, util::now_unix()],
        );
    }

    #[cfg(test)]
    pub fn catalog_count(&self) -> i64 {
        let conn = self.conn.lock().unwrap();
        conn.query_row("SELECT COUNT(*) FROM catalog_items", [], |row| row.get(0))
            .unwrap_or(0)
    }

    /// Signature of the currently indexed copy of a mod, if any.
    pub fn index_signature(&self, mod_path: &str) -> Option<String> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT signature FROM mod_index_meta WHERE mod_path = ?1",
            params![mod_path],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
    }

    /// Replace the indexed file list for one mod.
    pub fn replace_mod_files(
        &self,
        mod_path: &str,
        signature: &str,
        files: &[String],
    ) -> Result<(), AppError> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM mod_files WHERE mod_path = ?1", params![mod_path])?;
        {
            let mut insert =
                tx.prepare("INSERT OR IGNORE INTO mod_files (mod_path, file_path) VALUES (?1, ?2)")?;
            for file in files {
                insert.execute(params![mod_path, file])?;
            }
        }
        tx.execute(
            "INSERT INTO mod_index_meta (mod_path, signature, indexed_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(mod_path) DO UPDATE SET signature = excluded.signature, indexed_at = excluded.indexed_at",
            params![mod_path, signature, util::now_unix()],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Drop index rows for mods that are no longer enabled/present.
    pub fn prune_mod_index(&self, keep: &[String]) -> Result<(), AppError> {
        let conn = self.conn.lock().unwrap();
        if keep.is_empty() {
            conn.execute("DELETE FROM mod_files", [])?;
            conn.execute("DELETE FROM mod_index_meta", [])?;
            return Ok(());
        }
        let mut statement = conn.prepare("SELECT DISTINCT mod_path FROM mod_files")?;
        let known: Vec<String> = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .filter_map(Result::ok)
            .filter(|path| !keep.iter().any(|keep| keep == path))
            .collect();
        for path in known {
            conn.execute("DELETE FROM mod_files WHERE mod_path = ?1", params![path])?;
            conn.execute("DELETE FROM mod_index_meta WHERE mod_path = ?1", params![path])?;
        }
        Ok(())
    }

    /// Files claimed by more than one enabled mod.
    pub fn conflict_groups(&self) -> Vec<crate::db::ConflictGroup> {
        let conn = self.conn.lock().unwrap();
        let Ok(mut statement) =
            conn.prepare("SELECT file_path, mod_path FROM mod_files ORDER BY file_path, mod_path")
        else {
            return Vec::new();
        };
        let Ok(rows) = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        }) else {
            return Vec::new();
        };

        let mut groups: Vec<ConflictGroup> = Vec::new();
        for (file, mod_path) in rows.flatten() {
            match groups.last_mut() {
                Some(last) if last.file == file => last.mods.push(mod_path),
                _ => groups.push(ConflictGroup {
                    file,
                    mods: vec![mod_path],
                }),
            }
        }
        groups.retain(|group| group.mods.len() > 1);
        groups
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictGroup {
    pub file: String,
    pub mods: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> (Db, tempdir::TempDirGuard) {
        let guard = tempdir::TempDirGuard::new();
        let db = Db::open(&guard.path()).expect("open db");
        (db, guard)
    }

    #[test]
    fn cache_round_trip_respects_ttl() {
        let (db, _guard) = temp_db();
        db.cache_put("k", "{\"a\":1}", 60);
        assert_eq!(db.cache_get("k").as_deref(), Some("{\"a\":1}"));

        db.cache_put("expired", "{}", -1);
        assert_eq!(db.cache_get("expired"), None);
    }

    #[test]
    fn category_tree_round_trip() {
        let (db, _guard) = temp_db();
        db.category_tree_put("Mod", "[]");
        assert_eq!(db.category_tree_get("Mod", 3600).as_deref(), Some("[]"));
        assert_eq!(db.category_tree_get("Mod", -1), None);
    }

    #[test]
    fn catalog_schema_is_usable() {
        let (db, _guard) = temp_db();
        assert_eq!(db.catalog_count(), 0);
    }

    #[test]
    fn indexes_files_and_finds_conflicts() {
        let (db, _guard) = temp_db();
        db.replace_mod_files(
            "C:/tf/custom/10_a",
            "sig-a",
            &["models/player/scout.mdl".into(), "materials/skin.vmt".into()],
        )
        .unwrap();
        db.replace_mod_files(
            "C:/tf/custom/20_b",
            "sig-b",
            &["materials/skin.vmt".into()],
        )
        .unwrap();

        let groups = db.conflict_groups();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].file, "materials/skin.vmt");
        assert_eq!(groups[0].mods.len(), 2);

        // Re-indexing one mod replaces its rows rather than duplicating them.
        db.replace_mod_files("C:/tf/custom/20_b", "sig-b2", &["other/file.txt".into()])
            .unwrap();
        assert!(db.conflict_groups().is_empty());

        db.prune_mod_index(&["C:/tf/custom/10_a".to_string()]).unwrap();
        assert!(db.index_signature("C:/tf/custom/20_b").is_none());
    }

    /// Tiny tempdir helper to avoid pulling in the `tempfile` crate.
    mod tempdir {
        use std::path::{Path, PathBuf};

        pub struct TempDirGuard {
            path: PathBuf,
        }

        impl TempDirGuard {
            pub fn new() -> Self {
                let unique = format!(
                    "modfortress-test-{}-{}",
                    std::process::id(),
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_nanos())
                        .unwrap_or(0)
                );
                let path = std::env::temp_dir().join(unique);
                std::fs::create_dir_all(&path).expect("create temp dir");
                Self { path }
            }

            pub fn path(&self) -> PathBuf {
                self.path.join("catalog.db")
            }
        }

        impl Drop for TempDirGuard {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.path);
            }
        }

        #[allow(dead_code)]
        pub fn assert_exists(path: &Path) {
            assert!(path.exists());
        }
    }
}
