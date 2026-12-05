//! Steam / Team Fortress 2 detection and scanning of `tf/custom`.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use std::{collections::BTreeSet, fs::File};

use serde::{Deserialize, Serialize};

use crate::vdf;

pub const TF2_APP_ID: u32 = 440;
const TF2_FOLDER_NAME: &str = "Team Fortress 2";

/// Class tokens used to attribute installed content to a class.
const CLASS_NAMES: [&str; 9] = [
    "scout", "soldier", "pyro", "demoman", "heavy", "engineer", "medic", "sniper", "spy",
];

const CLASS_TOKENS: [(&str, &str); 11] = [
    ("scout", "scout"),
    ("soldier", "soldier"),
    ("pyro", "pyro"),
    ("demoman", "demoman"),
    ("demo", "demoman"),
    ("heavy", "heavy"),
    ("engineer", "engineer"),
    ("engie", "engineer"),
    ("medic", "medic"),
    ("sniper", "sniper"),
    ("spy", "spy"),
];

/// Manifest fields surfaced to the UI (the full manifest stays on disk).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestSummary {
    pub mod_id: i64,
    pub section: String,
    pub mod_name: String,
    pub thumbnail: Option<String>,
    pub order: Option<u32>,
    pub profile_url: Option<String>,
    pub installed_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub size_bytes: Option<u64>,
    pub modified: Option<i64>,
    pub managed: bool,
    pub enabled: bool,
    /// Best-effort class attribution (folder/file names + `models/player/<class>` paths).
    pub classes: Vec<String>,
    /// Parsed `manifest.json` when the mod was installed by ModFortress.
    pub manifest: Option<ManifestSummary>,
    /// Number of files this mod shares with other enabled mods.
    #[serde(default)]
    pub conflict_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tf2State {
    pub steam_found: bool,
    pub steam_path: Option<String>,
    pub libraries: Vec<String>,
    pub tf2_path: Option<String>,
    pub custom_path: Option<String>,
    pub custom_entry_count: usize,
    /// "auto", "override" or "none".
    pub source: String,
    pub issues: Vec<String>,
}

impl Tf2State {
    pub fn detect(override_path: Option<&str>) -> Self {
        let mut issues = Vec::new();
        let steam_path = steam_install_path();
        if steam_path.is_none() {
            issues.push("Steam installation was not found in the registry or default paths".into());
        }

        let libraries = steam_path
            .as_deref()
            .map(library_folders)
            .unwrap_or_default();

        if let Some(raw) = override_path.filter(|path| !path.trim().is_empty()) {
            match normalize_game_root(raw) {
                Some(root) => {
                    return Self::build(steam_path, libraries, Some(root), "override", issues)
                }
                None => issues.push(format!(
                    "The configured TF2 path does not contain tf/gameinfo.txt: {raw}"
                )),
            }
        }

        for library in &libraries {
            let candidate = library
                .join("steamapps")
                .join("common")
                .join(TF2_FOLDER_NAME);
            if is_tf2_root(&candidate) {
                return Self::build(steam_path, libraries, Some(candidate), "auto", issues);
            }
        }

        issues.push(format!(
            "Team Fortress 2 (app {TF2_APP_ID}) was not found in any Steam library"
        ));
        Self::build(steam_path, libraries, None, "none", issues)
    }

    fn build(
        steam_path: Option<PathBuf>,
        libraries: Vec<PathBuf>,
        root: Option<PathBuf>,
        source: &str,
        mut issues: Vec<String>,
    ) -> Self {
        let custom = root.as_ref().map(|root| root.join("tf").join("custom"));
        let custom_entry_count = custom
            .as_deref()
            .map(count_custom_entries)
            .unwrap_or_default();

        if let Some(custom) = custom.as_deref() {
            if !custom.exists() {
                issues.push(format!(
                    "tf/custom does not exist yet (it is created on first launch): {}",
                    custom.display()
                ));
            }
        }

        Self {
            steam_found: steam_path.is_some(),
            steam_path: steam_path.map(path_string),
            libraries: libraries.into_iter().map(path_string).collect(),
            tf2_path: root.as_ref().map(path_string),
            custom_path: custom.map(path_string),
            custom_entry_count,
            source: source.to_string(),
            issues,
        }
    }
}

pub fn path_string(path: impl AsRef<Path>) -> String {
    path.as_ref().to_string_lossy().replace('\\', "/")
}

/// Strip the Windows extended-length prefix (`\\?\`) that `canonicalize` adds.
pub fn tidy_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    let trimmed = text
        .strip_prefix(r"\\?\")
        .or_else(|| text.strip_prefix("//?/"))
        .unwrap_or(&text);
    PathBuf::from(trimmed)
}

/// Folder name without the numeric load-order prefix (`10_`, `20_`, …).
pub fn base_name(folder: &str) -> String {
    let digits = folder.trim_start_matches(|ch: char| ch.is_ascii_digit());
    if digits.len() != folder.len() {
        if let Some(rest) = digits.strip_prefix('_') {
            return rest.to_string();
        }
    }
    folder.to_string()
}

fn normalize_game_root(raw: &str) -> Option<PathBuf> {
    let path = PathBuf::from(raw.trim().trim_matches('"'));
    if is_tf2_root(&path) {
        return Some(path);
    }
    // Accept the `tf` folder itself, or a path below the game root.
    if path.is_dir() {
        let is_tf_folder = path
            .file_name()
            .map(|name| name.to_string_lossy().eq_ignore_ascii_case("tf"))
            .unwrap_or(false);
        if is_tf_folder && path.join("gameinfo.txt").exists() {
            return path.parent().map(Path::to_path_buf);
        }
        if path.join("tf").join("gameinfo.txt").exists() {
            return Some(path);
        }
    }
    None
}

pub fn is_tf2_root(path: &Path) -> bool {
    path.join("tf").join("gameinfo.txt").exists()
}

fn count_custom_entries(custom: &Path) -> usize {
    fs::read_dir(custom)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .filter(|entry| {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    !name.starts_with('.') && name != "workshop"
                })
                .count()
        })
        .unwrap_or_default()
}

fn steam_install_path() -> Option<PathBuf> {
    #[cfg(windows)]
    if let Some(path) = windows_steam_path() {
        return Some(path);
    }

    for candidate in default_steam_paths() {
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    None
}

#[cfg(windows)]
fn windows_steam_path() -> Option<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(key) = hkcu.open_subkey_with_flags(r"Software\Valve\Steam", KEY_READ) {
        if let Ok(value) = key.get_value::<String, _>("SteamPath") {
            let path = PathBuf::from(value.replace('/', "\\"));
            if path.is_dir() {
                return Some(path);
            }
        }
    }

    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    if let Ok(key) = hklm.open_subkey_with_flags(r"SOFTWARE\WOW6432Node\Valve\Steam", KEY_READ) {
        if let Ok(value) = key.get_value::<String, _>("InstallPath") {
            let path = PathBuf::from(value.replace('/', "\\"));
            if path.is_dir() {
                return Some(path);
            }
        }
    }
    None
}

fn default_steam_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        let home = PathBuf::from(home);
        paths.push(home.join(".steam").join("steam"));
        paths.push(home.join(".local").join("share").join("Steam"));
        paths.push(home.join("Library").join("Application Support").join("Steam"));
        #[cfg(target_os = "linux")]
        paths.push(home.join(".var").join("app").join("com.valvesoftware.Steam").join("data").join("Steam"));
    }
    if let Some(program_files) = std::env::var_os("ProgramFiles(x86)") {
        paths.push(PathBuf::from(program_files).join("Steam"));
    }
    paths
}

fn library_folders(steam: &Path) -> Vec<PathBuf> {
    let mut libraries: Vec<PathBuf> = vec![steam.to_path_buf()];

    let vdf_path = steam.join("steamapps").join("libraryfolders.vdf");
    if let Ok(text) = fs::read_to_string(&vdf_path) {
        if let Ok(root) = vdf::parse(&text) {
            let mut paths = Vec::new();
            vdf::collect_paths(&root, &mut paths);
            for path in paths {
                let path = PathBuf::from(path);
                if !libraries.iter().any(|known| same_path(known, &path)) {
                    libraries.push(path);
                }
            }
        }
    }

    libraries.retain(|library| library.is_dir());
    libraries
}

fn same_path(a: &Path, b: &Path) -> bool {
    let normalize = |path: &Path| {
        path.to_string_lossy()
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_ascii_lowercase()
    };
    normalize(a) == normalize(b)
}

/// Entries directly inside `tf/custom` — folders and `.vpk` files.
pub fn scan_custom(custom: &Path) -> Result<Vec<InstalledEntry>, std::io::Error> {
    scan_entries(custom, true)
}

/// Entries in the local stash (mods the user disabled).
pub fn scan_stash(stash: &Path) -> Result<Vec<InstalledEntry>, std::io::Error> {
    scan_entries(stash, false)
}

fn scan_entries(root: &Path, enabled: bool) -> Result<Vec<InstalledEntry>, std::io::Error> {
    let mut entries = Vec::new();
    let read_dir = match fs::read_dir(root) {
        Ok(read_dir) => read_dir,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(entries),
        Err(err) => return Err(err),
    };

    for entry in read_dir {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        // `workshop/` is TF2's own subscribed-content cache, not a user mod.
        if name.starts_with('.') || name.eq_ignore_ascii_case("workshop") {
            continue;
        }
        let path = entry.path();
        let metadata = entry.metadata()?;
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs() as i64);

        if metadata.is_dir() {
            let manifest = read_manifest(&path);
            entries.push(InstalledEntry {
                managed: manifest.is_some(),
                manifest,
                enabled,
                classes: detect_classes(&path, &name, "folder"),
                name,
                path: path_string(&path),
                kind: "folder".to_string(),
                size_bytes: Some(dir_size(&path, 0)),
                modified,
                conflict_count: 0,
            });
        } else if metadata.is_file()
            && path
                .extension()
                .map(|ext| ext.to_string_lossy().eq_ignore_ascii_case("vpk"))
                .unwrap_or(false)
        {
            entries.push(InstalledEntry {
                managed: false,
                manifest: None,
                enabled,
                classes: detect_classes(&path, &name, "vpk"),
                name,
                path: path_string(&path),
                kind: "vpk".to_string(),
                size_bytes: Some(metadata.len()),
                modified,
                conflict_count: 0,
            });
        }
    }

    entries.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
    Ok(entries)
}

fn read_manifest(dir: &Path) -> Option<ManifestSummary> {
    let text = fs::read_to_string(dir.join("manifest.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    Some(ManifestSummary {
        mod_id: value.get("modId")?.as_i64()?,
        section: value.get("section")?.as_str()?.to_string(),
        mod_name: value.get("modName")?.as_str()?.to_string(),
        thumbnail: value
            .get("thumbnail")
            .and_then(|item| item.as_str())
            .map(str::to_string),
        order: value.get("order").and_then(|item| item.as_u64()).map(|value| value as u32),
        profile_url: value
            .get("profileUrl")
            .and_then(|item| item.as_str())
            .map(str::to_string),
        installed_at: value.get("installedAt").and_then(|item| item.as_i64()),
    })
}

/// Every file path this mod contributes (lowercased, forward slashes).
pub fn list_mod_files(entry: &InstalledEntry) -> Vec<String> {
    let path = Path::new(&entry.path);
    if entry.kind == "vpk" {
        return crate::vpk::list_entries(path).unwrap_or_default();
    }

    let mut files = Vec::new();
    let mut budget = 20_000usize;
    walk_files(path, path, &mut files, &mut budget, 0);
    files.sort();
    files.dedup();
    files
}

/// Cheap change detector for the file index.
pub fn mod_signature(entry: &InstalledEntry) -> String {
    format!(
        "{}:{}:{}",
        entry.kind,
        entry.size_bytes.unwrap_or(0),
        entry.modified.unwrap_or(0)
    )
}

fn walk_files(root: &Path, dir: &Path, out: &mut Vec<String>, budget: &mut usize, depth: u32) {
    if depth > 16 || *budget == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if *budget == 0 {
            return;
        }
        *budget -= 1;
        let path = entry.path();
        if path.is_dir() {
            walk_files(root, &path, out, budget, depth + 1);
            continue;
        }
        if entry
            .file_name()
            .to_string_lossy()
            .eq_ignore_ascii_case("manifest.json")
        {
            continue;
        }
        if let Ok(relative) = path.strip_prefix(root) {
            out.push(relative.to_string_lossy().replace('\\', "/").to_ascii_lowercase());
        }
    }
}

fn dir_size(path: &Path, depth: u32) -> u64 {
    if depth > 32 {
        return 0;
    }
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    entries
        .filter_map(Result::ok)
        .map(|entry| {
            let Ok(metadata) = entry.metadata() else {
                return 0;
            };
            if metadata.is_dir() {
                dir_size(&entry.path(), depth + 1)
            } else {
                metadata.len()
            }
        })
        .sum()
}

/// Best-effort class attribution for an installed mod.
///
/// Looks at the entry name first (cheap), then for folders walks a bounded
/// number of files looking for `models/player/<class>` style paths, and for
/// VPKs scans the first few MB — the VPK tree lives right after the header, so
/// the class paths are almost certainly in that window.
pub fn detect_classes(path: &Path, name: &str, kind: &str) -> Vec<String> {
    let mut found = BTreeSet::new();
    let lower_name = name.to_ascii_lowercase();
    for (token, class) in CLASS_TOKENS {
        if lower_name.contains(token) {
            found.insert(class.to_string());
        }
    }

    match kind {
        "folder" => {
            let mut budget = 2_000usize;
            scan_folder_classes(path, &mut found, &mut budget);
        }
        "vpk" => scan_vpk_classes(path, &mut found),
        _ => {}
    }

    found.into_iter().collect()
}

fn scan_folder_classes(root: &Path, found: &mut BTreeSet<String>, budget: &mut usize) {
    if *budget == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };

    for entry in entries.flatten() {
        if *budget == 0 {
            return;
        }
        *budget -= 1;

        let path = entry.path();
        let normalized = format!(
            "/{}/",
            path.to_string_lossy().replace('\\', "/").to_ascii_lowercase()
        );
        for class in CLASS_NAMES {
            if normalized.contains(&format!("/player/{class}"))
                || normalized.contains(&format!("/player/{class}."))
            {
                found.insert(class.to_string());
            }
        }

        if path.is_dir() {
            scan_folder_classes(&path, found, budget);
        }
    }
}

fn scan_vpk_classes(path: &Path, found: &mut BTreeSet<String>) {
    const VPK_SCAN_BYTES: u64 = 4 * 1024 * 1024;

    let Ok(mut file) = File::open(path) else {
        return;
    };
    let mut buffer = vec![0u8; VPK_SCAN_BYTES as usize];
    let Ok(read) = file.read(&mut buffer) else {
        return;
    };
    let bytes = &buffer[..read];

    for class in CLASS_NAMES {
        let needle = format!("player/{class}");
        if bytes
            .windows(needle.len())
            .any(|window| window.eq_ignore_ascii_case(needle.as_bytes()))
        {
            found.insert(class.to_string());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_tf2_root_or_tf_folder() {
        let root = std::env::temp_dir().join(format!("mf-steam-test-{}", std::process::id()));
        let tf = root.join("tf");
        std::fs::create_dir_all(&tf).unwrap();
        std::fs::write(tf.join("gameinfo.txt"), "x").unwrap();

        assert!(is_tf2_root(&root));
        assert_eq!(
            normalize_game_root(root.to_str().unwrap()).as_deref(),
            Some(root.as_path())
        );
        assert_eq!(
            normalize_game_root(tf.to_str().unwrap()).as_deref(),
            Some(root.as_path())
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_non_tf2_paths() {
        assert!(normalize_game_root("C:/definitely/not/here").is_none());
    }

    #[test]
    fn attributes_classes_from_entry_name() {
        let classes = detect_classes(Path::new("C:/nope"), "Femscout Renovation", "folder");
        assert_eq!(classes, vec!["scout"]);

        let classes = detect_classes(Path::new("C:/nope"), "demo & spy pack", "vpk");
        assert_eq!(classes, vec!["demoman", "spy"]);
    }

    #[test]
    fn attributes_classes_from_model_paths() {
        let root = std::env::temp_dir().join(format!("mf-classes-{}", std::process::id()));
        let player = root.join("models").join("player");
        std::fs::create_dir_all(&player).unwrap();
        std::fs::write(player.join("soldier.mdl"), b"x").unwrap();

        let classes = detect_classes(&root, "some unnamed folder", "folder");
        assert_eq!(classes, vec!["soldier"]);

        let _ = std::fs::remove_dir_all(&root);
    }
}
