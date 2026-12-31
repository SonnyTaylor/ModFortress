//! Update detection for installed GameBanana mods.
//!
//! The manifest records exactly which file was installed (id + MD5). Comparing
//! that against the mod's current file list is enough to answer "is this out of
//! date?" without storing extra state: if the file id vanished, the upload was
//! superseded; if the id is still there but the checksum changed, it was
//! re-uploaded in place.

use std::fs;
use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use crate::error::AppError;
use crate::models::ModFile;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateReason {
    /// The installed file is no longer listed — it was replaced or withdrawn.
    MissingFile,
    /// Same file id, different checksum: it was re-uploaded in place.
    ChecksumChanged,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub file_id: i64,
    pub file_name: String,
    pub size: Option<i64>,
    pub md5: Option<String>,
    pub reason: UpdateReason,
}

/// An installed mod that ModFortress manages (so it can be updated in place).
#[derive(Debug, Clone)]
pub struct ManagedMod {
    pub folder: String,
    pub path: String,
    pub section: String,
    pub mod_id: i64,
    pub mod_name: String,
    pub file_id: i64,
    pub md5: Option<String>,
}

impl ManagedMod {
    /// `section` + `mod_id` identify the mod on GameBanana.
    pub fn remote_id(&self) -> (String, i64) {
        (self.section.clone(), self.mod_id)
    }
}

/// Every ModFortress-managed GameBanana mod in a folder (`tf/custom` or the stash).
///
/// Locally imported archives and mastercomfig are deliberately skipped: neither
/// has a GameBanana file to compare against.
pub fn managed_mods(custom_dir: &Path) -> Vec<ManagedMod> {
    let Ok(entries) = fs::read_dir(custom_dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| read_manifest_at(&entry.path()).ok())
        .collect()
}

/// Read one mod's manifest. Errors when the folder is not a managed GameBanana mod.
pub fn read_manifest_at(folder: &Path) -> Result<ManagedMod, AppError> {
    let text = fs::read_to_string(folder.join("manifest.json"))
        .map_err(|_| AppError::NotFound(format!("{} has no manifest", folder.display())))?;
    let value: Value = serde_json::from_str(&text)
        .map_err(|err| AppError::Other(format!("invalid manifest: {err}")))?;

    if value.get("source").and_then(Value::as_str) != Some("gamebanana") {
        return Err(AppError::InvalidInput(
            "this mod was not installed from GameBanana".to_string(),
        ));
    }

    let mod_id = value.get("modId").and_then(Value::as_i64).unwrap_or(0);
    let file_id = value.get("fileId").and_then(Value::as_i64).unwrap_or(0);
    if mod_id <= 0 || file_id <= 0 {
        return Err(AppError::InvalidInput(
            "this mod's manifest has no GameBanana file".to_string(),
        ));
    }

    Ok(ManagedMod {
        folder: folder
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default(),
        path: crate::steam::path_string(folder),
        section: value
            .get("section")
            .and_then(Value::as_str)
            .unwrap_or("Mod")
            .to_string(),
        mod_id,
        mod_name: value
            .get("modName")
            .and_then(Value::as_str)
            .unwrap_or("Unknown mod")
            .to_string(),
        file_id,
        md5: value
            .get("md5")
            .and_then(Value::as_str)
            .map(str::to_string),
    })
}

/// Compare the installed file against the mod's current file list.
///
/// Returns `None` when the installed upload is still the one being offered.
pub fn check(
    installed_file_id: i64,
    installed_md5: Option<&str>,
    files: &[ModFile],
) -> Option<Candidate> {
    let Some(current) = files.iter().find(|file| file.id == installed_file_id) else {
        // The exact upload is gone: offer the newest file still on offer.
        let newest = files
            .iter()
            .filter(|file| !file.is_archived)
            .max_by_key(|file| file.date_added.unwrap_or(0))?;
        return Some(Candidate {
            file_id: newest.id,
            file_name: newest.file_name.clone(),
            size: newest.size,
            md5: newest.md5.clone(),
            reason: UpdateReason::MissingFile,
        });
    };

    let changed = match (installed_md5, current.md5.as_deref()) {
        (Some(installed), Some(offered)) => {
            !installed.is_empty() && !installed.eq_ignore_ascii_case(offered)
        }
        // Without both checksums there is nothing trustworthy to compare.
        _ => false,
    };

    changed.then(|| Candidate {
        file_id: current.id,
        file_name: current.file_name.clone(),
        size: current.size,
        md5: current.md5.clone(),
        reason: UpdateReason::ChecksumChanged,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ModFile;

    fn file(id: i64, name: &str, md5: Option<&str>, added: i64, archived: bool) -> ModFile {
        ModFile {
            id,
            file_name: name.to_string(),
            size: Some(1000),
            date_added: Some(added),
            download_count: None,
            download_url: Some(format!("https://gamebanana.com/dl/{id}")),
            md5: md5.map(str::to_string),
            analysis_state: None,
            analysis_result: None,
            analysis_verbose: None,
            av_state: None,
            av_result: None,
            is_archived: archived,
            has_contents: true,
            warnings: Vec::new(),
        }
    }

    #[test]
    fn up_to_date_when_the_same_upload_is_still_offered() {
        let files = vec![file(10, "a.zip", Some("abc"), 100, false)];
        assert!(check(10, Some("abc"), &files).is_none());
        // Checksums compare case-insensitively.
        assert!(check(10, Some("ABC"), &files).is_none());
    }

    #[test]
    fn flags_a_reuploaded_file() {
        let files = vec![file(10, "a.zip", Some("def"), 100, false)];
        let candidate = check(10, Some("abc"), &files).expect("update");
        assert_eq!(candidate.reason, UpdateReason::ChecksumChanged);
        assert_eq!(candidate.file_id, 10);
    }

    #[test]
    fn flags_a_missing_file_and_offers_the_newest() {
        let files = vec![
            file(11, "old.zip", Some("x"), 100, false),
            file(12, "new.zip", Some("y"), 300, false),
            file(13, "newest-but-archived.zip", Some("z"), 900, true),
        ];
        let candidate = check(99, Some("gone"), &files).expect("update");
        assert_eq!(candidate.reason, UpdateReason::MissingFile);
        assert_eq!(candidate.file_id, 12);
        assert_eq!(candidate.file_name, "new.zip");
    }

    #[test]
    fn stays_quiet_without_checksums_to_compare() {
        let files = vec![file(10, "a.zip", None, 100, false)];
        assert!(check(10, Some("abc"), &files).is_none());
        assert!(check(10, None, &files).is_none());
    }

    #[test]
    fn finds_managed_mods_and_skips_everything_else() {
        let root = std::env::temp_dir().join(format!("mf-updates-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);

        let managed = root.join("10_managed");
        fs::create_dir_all(&managed).unwrap();
        fs::write(
            managed.join("manifest.json"),
            serde_json::json!({
                "schema": 1, "source": "gamebanana", "section": "Mod",
                "modId": 671637, "modName": "Femscout", "fileId": 1918738, "md5": "abc"
            })
            .to_string(),
        )
        .unwrap();

        // A local import: no GameBanana file to compare.
        let local = root.join("20_local");
        fs::create_dir_all(&local).unwrap();
        fs::write(
            local.join("manifest.json"),
            serde_json::json!({"schema": 1, "source": "local", "modId": 0, "fileId": 0}).to_string(),
        )
        .unwrap();

        // An unmanaged folder with no manifest at all.
        fs::create_dir_all(root.join("30_manual")).unwrap();

        let found = managed_mods(&root);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].folder, "10_managed");
        assert_eq!(found[0].mod_id, 671_637);
        assert_eq!(found[0].file_id, 1_918_738);
        assert_eq!(found[0].md5.as_deref(), Some("abc"));
        assert_eq!(found[0].remote_id(), ("Mod".to_string(), 671_637));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_to_treat_a_local_import_as_updatable() {
        let root = std::env::temp_dir().join(format!("mf-updates-local-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        fs::write(
            root.join("manifest.json"),
            serde_json::json!({"schema": 1, "source": "local", "modId": 0, "fileId": 0}).to_string(),
        )
        .unwrap();
        assert!(read_manifest_at(&root).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
