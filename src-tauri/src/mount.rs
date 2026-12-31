//! Making VPK mods visible to the game.
//!
//! TF2 mounts each folder and each `.vpk` sitting *directly* in `tf/custom`. A
//! `.vpk` inside one of those folders is never opened. ModFortress keeps one
//! folder per mod (so the manifest, ordering and uninstall all have a home), so a
//! VPK has to be unpacked into that folder for the game to see its contents.
//!
//! Many uploads ship several VPKs that are alternatives to each other ("All",
//! "Particles only"), so which ones are unpacked is a choice, recorded in
//! [`STATE_FILE`]. The archives stay in the folder, which makes switching free.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::vpk;

pub const STATE_FILE: &str = ".modfortress-vpk.json";
const STAGING_DIR: &str = ".mf-unpack";

#[derive(Debug, Default, Serialize, Deserialize)]
struct State {
    active: Vec<String>,
    /// Every file unpacking created, relative to the mod folder. Only these are
    /// removed on a switch, so the author's loose files are never touched.
    files: Vec<String>,
}

fn read_state(dir: &Path) -> State {
    fs::read_to_string(dir.join(STATE_FILE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// The VPKs at the top of a mod folder. Numbered data parts (`x_000.vpk`) belong
/// to their `x_dir.vpk` and are not listed on their own.
pub fn list_vpks(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().is_file())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.to_ascii_lowercase().ends_with(".vpk"))
        .collect();
    let lower: HashSet<String> = names.iter().map(|name| name.to_ascii_lowercase()).collect();

    let mut listed: Vec<String> = names
        .into_iter()
        .filter(|name| {
            let name = name.to_ascii_lowercase();
            let stem = name.trim_end_matches(".vpk");
            match stem.rsplit_once('_') {
                Some((base, part))
                    if part.len() == 3 && part.bytes().all(|byte| byte.is_ascii_digit()) =>
                {
                    !lower.contains(&format!("{base}_dir.vpk"))
                }
                _ => true,
            }
        })
        .collect();
    listed.sort_by_key(|name| name.to_ascii_lowercase());
    listed
}

/// The VPKs whose contents are currently unpacked.
pub fn active_vpks(dir: &Path) -> Vec<String> {
    read_state(dir).active
}

/// Which VPK to unpack when nobody has chosen: the biggest one, since "All" is
/// the superset of its "X only" siblings.
fn default_choice(dir: &Path, vpks: &[String]) -> Option<String> {
    vpks.iter()
        .max_by_key(|name| fs::metadata(dir.join(name)).map(|meta| meta.len()).unwrap_or(0))
        .cloned()
}

/// Unpack a sensible default if the folder has VPKs and none is active yet.
/// Returns whether anything changed.
pub fn activate_default(dir: &Path) -> Result<bool, AppError> {
    let vpks = list_vpks(dir);
    if vpks.is_empty() || !active_vpks(dir).is_empty() {
        return Ok(false);
    }
    let Some(choice) = default_choice(dir, &vpks) else {
        return Ok(false);
    };
    activate(dir, &[choice])?;
    Ok(true)
}

/// Make exactly `names` the unpacked VPKs of this mod.
///
/// Everything is unpacked to a staging folder first, so an unreadable archive
/// fails before the working copy is touched. On overlap the first name wins, and
/// a loose file shipped by the author always wins.
pub fn activate(dir: &Path, names: &[String]) -> Result<(), AppError> {
    let available = list_vpks(dir);
    if let Some(unknown) = names.iter().find(|name| !available.contains(name)) {
        return Err(AppError::NotFound(format!("{unknown} is not part of this mod")));
    }

    let staging = dir.join(STAGING_DIR);
    let _ = fs::remove_dir_all(&staging);
    let staged = stage(dir, &staging, names);
    let files = match staged {
        Ok(files) => files,
        Err(err) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(err);
        }
    };

    for file in read_state(dir).files {
        let path = dir.join(&file);
        let _ = fs::remove_file(&path);
        remove_empty_parents(dir, &path);
    }

    let mut state = State {
        active: names.to_vec(),
        files: Vec::new(),
    };
    let mut failure = None;
    for file in files {
        let target = dir.join(&file);
        if target.exists() {
            continue;
        }
        let moved = target
            .parent()
            .map_or(Ok(()), fs::create_dir_all)
            .and_then(|_| fs::rename(staging.join(&file), &target));
        match moved {
            Ok(()) => state.files.push(file),
            Err(err) => {
                failure = Some(AppError::Io(format!("could not write {file}: {err}")));
                break;
            }
        }
    }
    let _ = fs::remove_dir_all(&staging);
    // TF2 generates this listing per folder; a stale one can hide new sounds.
    let _ = fs::remove_file(dir.join("sound").join("sound.cache"));

    if failure.is_some() {
        state.active.clear();
    }
    let body = serde_json::to_string(&state)
        .map_err(|err| AppError::Other(format!("could not record the unpacked files: {err}")))?;
    fs::write(dir.join(STATE_FILE), body)?;
    failure.map_or(Ok(()), Err)
}

fn stage(dir: &Path, staging: &Path, names: &[String]) -> Result<Vec<String>, AppError> {
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    for name in names {
        let unpacked = vpk::extract(&dir.join(name), staging, &mut |path| {
            seen.insert(path.to_string())
        })
        .map_err(|err| AppError::Other(format!("could not unpack {name}: {err}")))?;
        files.extend(unpacked);
    }
    Ok(files)
}

fn remove_empty_parents(root: &Path, file: &Path) {
    let mut current: Option<PathBuf> = file.parent().map(Path::to_path_buf);
    while let Some(dir) = current {
        // `remove_dir` refuses non-empty folders, which is exactly the stop condition.
        if dir == root || !dir.starts_with(root) || fs::remove_dir(&dir).is_err() {
            return;
        }
        current = dir.parent().map(Path::to_path_buf);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vpk::tests::build_vpk_with_data;

    fn temp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mf-mount-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn unpacks_the_biggest_variant_and_switches_cleanly() {
        let dir = temp("switch");
        fs::write(
            dir.join("All.vpk"),
            build_vpk_with_data(&[
                ("pcf", "particles", "impact", b"all-impact"),
                ("vmt", "materials/decals", "hole", b"all-hole"),
            ]),
        )
        .unwrap();
        fs::write(
            dir.join("Only.vpk"),
            build_vpk_with_data(&[("pcf", "particles", "impact", b"only")]),
        )
        .unwrap();

        assert!(activate_default(&dir).unwrap());
        assert_eq!(active_vpks(&dir), vec!["All.vpk"]);
        assert_eq!(fs::read(dir.join("particles/impact.pcf")).unwrap(), b"all-impact");
        assert!(dir.join("materials/decals/hole.vmt").is_file());
        // Already active: nothing to do.
        assert!(!activate_default(&dir).unwrap());

        activate(&dir, &["Only.vpk".to_string()]).unwrap();
        assert_eq!(fs::read(dir.join("particles/impact.pcf")).unwrap(), b"only");
        assert!(!dir.join("materials").exists(), "old files and folders are gone");
        assert!(dir.join("All.vpk").is_file(), "archives stay for switching back");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn never_replaces_or_deletes_the_authors_loose_files() {
        let dir = temp("loose");
        fs::create_dir_all(dir.join("particles")).unwrap();
        fs::write(dir.join("particles/impact.pcf"), b"loose").unwrap();
        fs::write(
            dir.join("a.vpk"),
            build_vpk_with_data(&[("pcf", "particles", "impact", b"vpk")]),
        )
        .unwrap();
        activate_default(&dir).unwrap();
        assert_eq!(fs::read(dir.join("particles/impact.pcf")).unwrap(), b"loose");
        activate(&dir, &[]).unwrap();
        assert!(dir.join("particles/impact.pcf").is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_broken_archive_leaves_the_working_one_in_place() {
        let dir = temp("broken");
        fs::write(
            dir.join("good.vpk"),
            build_vpk_with_data(&[("pcf", "particles", "impact", b"good")]),
        )
        .unwrap();
        activate_default(&dir).unwrap();
        fs::write(dir.join("bad.vpk"), b"nonsense").unwrap();
        assert!(activate(&dir, &["bad.vpk".to_string()]).is_err());
        assert_eq!(active_vpks(&dir), vec!["good.vpk"]);
        assert!(dir.join("particles/impact.pcf").is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hides_numbered_parts_of_a_split_set() {
        let dir = temp("split");
        for name in ["hud_dir.vpk", "hud_000.vpk", "hud_001.vpk", "solo_123.vpk"] {
            fs::write(dir.join(name), b"x").unwrap();
        }
        assert_eq!(list_vpks(&dir), vec!["hud_dir.vpk", "solo_123.vpk"]);
        let _ = fs::remove_dir_all(&dir);
    }
}
