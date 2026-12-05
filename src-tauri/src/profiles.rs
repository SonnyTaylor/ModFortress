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
    /// Stable identity: `gamebanana:<modId>` when managed, else `folder:<base>`.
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

/// Stable key for a mod across renames/reorders.
pub fn entry_key(entry: &steam::InstalledEntry) -> String {
    match &entry.manifest {
        Some(manifest) => format!("gamebanana:{}", manifest.mod_id),
        None => format!("folder:{}", steam::base_name(&entry.name)),
    }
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
    let profile = Profile {
        id: format!("profile-{}", util::now_unix()),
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

    // Map every known mod by stable key, along with whether it is currently enabled.
    let mut current: std::collections::HashMap<String, (PathBuf, bool)> =
        std::collections::HashMap::new();
    for entry in steam::scan_custom(custom)? {
        current.insert(entry_key(&entry), (PathBuf::from(&entry.path), true));
    }
    for entry in steam::scan_stash(stash)? {
        current.insert(entry_key(&entry), (PathBuf::from(&entry.path), false));
    }

    let mut to_enable: Vec<(u32, PathBuf)> = Vec::new();
    let mut report = ApplyReport {
        enabled: 0,
        disabled: 0,
        missing: 0,
    };

    for wanted in profile.entries.iter().filter(|entry| entry.enabled) {
        match current.remove(&wanted.key) {
            Some((path, false)) => {
                let name = folder_name(&path)?;
                let target = custom.join(name);
                if target.exists() {
                    return Err(AppError::Other(format!(
                        "cannot enable {}: {} already exists",
                        wanted.key,
                        target.display()
                    )));
                }
                install::move_entry(&path, &target)?;
                to_enable.push((wanted.order, target));
                report.enabled += 1;
            }
            Some((path, true)) => {
                to_enable.push((wanted.order, path));
                report.enabled += 1;
            }
            None => report.missing += 1,
        }
    }

    // Anything not enabled by the profile is disabled.
    for (_, (path, enabled)) in current {
        if enabled {
            let name = folder_name(&path)?;
            let target = stash.join(name);
            if target.exists() {
                return Err(AppError::Other(format!(
                    "cannot disable {}: {} already exists",
                    path.display(),
                    target.display()
                )));
            }
            install::move_entry(&path, &target)?;
            report.disabled += 1;
        }
    }

    to_enable.sort_by_key(|(order, _)| *order);
    let ordered: Vec<PathBuf> = to_enable.into_iter().map(|(_, path)| path).collect();
    install::apply_order(custom, &ordered)?;

    Ok(report)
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
