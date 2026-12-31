//! Saved mod profiles: capture the current enabled set + load order and apply it later.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::install;
use crate::steam;
use crate::util;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileEntry {
    /// Stable identity, see [`entry_key`]. Older files hold `gamebanana:<modId>`.
    pub key: String,
    pub order: u32,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub entries: Vec<ProfileEntry>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProfilesFile {
    pub profiles: Vec<Profile>,
}

fn file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("profiles.json")
}

pub fn load(data_dir: &Path) -> ProfilesFile {
    let Ok(text) = fs::read_to_string(file_path(data_dir)) else {
        return ProfilesFile::default();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn save(data_dir: &Path, file: &ProfilesFile) -> Result<(), AppError> {
    fs::create_dir_all(data_dir)?;
    let path = file_path(data_dir);
    let temporary = path.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(file)
        .map_err(|err| AppError::Other(format!("could not serialize profiles: {err}")))?;
    fs::write(&temporary, body)?;
    fs::rename(&temporary, &path)?;
    Ok(())
}

/// Stable key for a mod across reorders. The folder's base name is part of it
/// because one submission can be installed twice (two of its files).
pub fn entry_key(entry: &steam::InstalledEntry) -> String {
    let base = steam::base_name(&entry.name);
    match &entry.manifest {
        Some(manifest) if manifest.mod_id > 0 => {
            format!("gamebanana:{}:{base}", manifest.mod_id)
        }
        _ => format!("folder:{base}"),
    }
}

/// The part of a key that survives a reinstall under another folder name.
/// Local imports have no id; old profiles stored all of them as id 0.
fn loose_key(key: &str) -> Option<&str> {
    let id = key.strip_prefix("gamebanana:")?;
    Some(id.split(':').next().unwrap_or(id))
}

fn entry_id(entry: &steam::InstalledEntry) -> Option<String> {
    entry.manifest.as_ref().map(|manifest| manifest.mod_id.to_string())
}

pub fn save_current(
    data_dir: &Path,
    name: &str,
    custom: &Path,
    stash: &Path,
) -> Result<Profile, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput("profile name cannot be empty".into()));
    }

    let mut entries: Vec<ProfileEntry> = Vec::new();
    let mut order = 0u32;

    for entry in steam::scan_custom(custom)? {
        entries.push(ProfileEntry {
            key: entry_key(&entry),
            order,
            enabled: true,
        });
        order += 1;
    }
    for entry in steam::scan_stash(stash)? {
        entries.push(ProfileEntry {
            key: entry_key(&entry),
            order: 0,
            enabled: false,
        });
    }

    let mut file = load(data_dir);
    let stem = format!("profile-{}", util::now_unix());
    let mut id = stem.clone();
    let mut suffix = 2;
    while file.profiles.iter().any(|profile| profile.id == id) {
        id = format!("{stem}-{suffix}");
        suffix += 1;
    }
    let profile = Profile {
        id,
        name: name.to_string(),
        created_at: util::now_unix(),
        entries,
    };
    file.profiles.push(profile.clone());
    save(data_dir, &file)?;
    Ok(profile)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyReport {
    pub enabled: usize,
    pub disabled: usize,
    pub missing: usize,
}

pub fn apply(
    data_dir: &Path,
    profile_id: &str,
    custom: &Path,
    stash: &Path,
) -> Result<ApplyReport, AppError> {
    let file = load(data_dir);
    let profile = file
        .profiles
        .iter()
        .find(|profile| profile.id == profile_id)
        .ok_or_else(|| AppError::NotFound("profile not found".into()))?;

    fs::create_dir_all(stash)?;

    let mut current = steam::scan_custom(custom)?;
    current.extend(steam::scan_stash(stash)?);

    // Exact matches first, so a loose match never takes a mod another entry names.
    let mut wanted: Vec<&ProfileEntry> =
        profile.entries.iter().filter(|entry| entry.enabled).collect();
    wanted.sort_by_key(|entry| entry.order);
    let mut chosen: Vec<Option<steam::InstalledEntry>> = wanted
        .iter()
        .map(|want| {
            let found = current.iter().position(|entry| entry_key(entry) == want.key)?;
            Some(current.remove(found))
        })
        .collect();
    for (slot, want) in chosen.iter_mut().zip(&wanted) {
        if slot.is_none() {
            let found = loose_key(&want.key).and_then(|id| {
                current.iter().position(|entry| entry_id(entry).as_deref() == Some(id))
            });
            *slot = found.map(|index| current.remove(index));
        }
    }
    let missing = chosen.iter().filter(|slot| slot.is_none()).count();
    let chosen: Vec<steam::InstalledEntry> = chosen.into_iter().flatten().collect();

    let mut moves: Vec<(PathBuf, PathBuf)> = Vec::new();
    for entry in current.iter().filter(|entry| entry.enabled) {
        let path = PathBuf::from(&entry.path);
        moves.push((path.clone(), stash.join(folder_name(&path)?)));
    }
    let disabled = moves.len();
    let mut ordered: Vec<PathBuf> = Vec::new();
    for entry in &chosen {
        let path = PathBuf::from(&entry.path);
        if entry.enabled {
            ordered.push(path);
        } else {
            let target = custom.join(folder_name(&path)?);
            moves.push((path, target.clone()));
            ordered.push(target);
        }
    }

    let mut done: Vec<&(PathBuf, PathBuf)> = Vec::new();
    let mut result = Ok(());
    for step in &moves {
        let (from, to) = step;
        result = if to.exists() {
            Err(AppError::Other(format!("{} already exists", to.display())))
        } else {
            install::move_entry(from, to)
        };
        if result.is_err() {
            break;
        }
        done.push(step);
    }
    if result.is_ok() {
        result = install::apply_order(custom, &ordered).map(|_| ());
    }
    if let Err(err) = result {
        // Half a profile is nobody's setup: go back to what was there.
        for (from, to) in done.into_iter().rev() {
            let _ = install::move_entry(to, from);
        }
        return Err(err);
    }

    Ok(ApplyReport {
        enabled: chosen.len(),
        disabled,
        missing,
    })
}

pub fn delete(data_dir: &Path, profile_id: &str) -> Result<(), AppError> {
    let mut file = load(data_dir);
    let before = file.profiles.len();
    file.profiles.retain(|profile| profile.id != profile_id);
    if file.profiles.len() == before {
        return Err(AppError::NotFound("profile not found".into()));
    }
    save(data_dir, &file)
}

fn folder_name(path: &Path) -> Result<std::ffi::OsString, AppError> {
    path.file_name()
        .map(|name| name.to_os_string())
        .ok_or_else(|| AppError::InvalidInput("invalid mod path".to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Setup {
        root: PathBuf,
        custom: PathBuf,
        stash: PathBuf,
    }

    fn setup(tag: &str) -> Setup {
        let root = std::env::temp_dir().join(format!("mf-profiles-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (custom, stash) = (root.join("custom"), root.join("stash"));
        fs::create_dir_all(&custom).unwrap();
        fs::create_dir_all(&stash).unwrap();
        Setup { root, custom, stash }
    }

    fn install_fake(dir: &Path, name: &str, mod_id: i64) {
        fs::create_dir_all(dir.join(name)).unwrap();
        fs::write(
            dir.join(name).join("manifest.json"),
            serde_json::json!({"modId": mod_id, "section": "Mod", "modName": name}).to_string(),
        )
        .unwrap();
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn keeps_local_mods_apart_and_restores_order() {
        let s = setup("local");
        install_fake(&s.custom, "010_aaa", 0);
        install_fake(&s.custom, "020_bbb", 0);
        let profile = save_current(&s.root, "both", &s.custom, &s.stash).unwrap();

        fs::rename(s.custom.join("010_aaa"), s.stash.join("010_aaa")).unwrap();
        fs::rename(s.custom.join("020_bbb"), s.custom.join("010_bbb")).unwrap();
        install_fake(&s.custom, "030_extra", 7);

        let report = apply(&s.root, &profile.id, &s.custom, &s.stash).unwrap();
        assert_eq!((report.enabled, report.disabled, report.missing), (2, 1, 0));
        assert_eq!(names(&s.custom), vec!["010_aaa", "020_bbb"]);
        assert_eq!(names(&s.stash), vec!["030_extra"]);
        let _ = fs::remove_dir_all(&s.root);
    }

    #[test]
    fn still_reads_profiles_saved_by_older_versions() {
        let s = setup("legacy");
        install_fake(&s.stash, "50_skin", 42);
        let entries = vec![ProfileEntry {
            key: "gamebanana:42".to_string(),
            order: 0,
            enabled: true,
        }];
        let profile = Profile {
            id: "old".to_string(),
            name: "old".to_string(),
            created_at: 0,
            entries,
        };
        save(&s.root, &ProfilesFile { profiles: vec![profile] }).unwrap();
        assert_eq!(apply(&s.root, "old", &s.custom, &s.stash).unwrap().missing, 0);
        assert_eq!(names(&s.custom), vec!["010_skin"]);
        let _ = fs::remove_dir_all(&s.root);
    }

    #[test]
    fn a_failed_apply_changes_nothing() {
        let s = setup("atomic");
        install_fake(&s.custom, "010_aaa", 1);
        let profile = save_current(&s.root, "a", &s.custom, &s.stash).unwrap();
        fs::rename(s.custom.join("010_aaa"), s.stash.join("010_aaa")).unwrap();
        install_fake(&s.custom, "020_bbb", 2);
        install_fake(&s.custom, "030_ccc", 3);
        // Same folder name already stashed: disabling 030_ccc cannot work.
        install_fake(&s.stash, "030_ccc", 4);

        assert!(apply(&s.root, &profile.id, &s.custom, &s.stash).is_err());
        assert_eq!(names(&s.custom), vec!["020_bbb", "030_ccc"]);
        assert_eq!(names(&s.stash), vec!["010_aaa", "030_ccc"]);
        let _ = fs::remove_dir_all(&s.root);
    }
}
