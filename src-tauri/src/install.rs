//! Install pipeline: download a GameBanana file, verify it, extract it safely
//! and mount it inside `tf/custom/<order>_<slug>/` with a manifest.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::error::AppError;
use crate::gamebanana::{self, GameBanana};
use crate::models;
use crate::steam;
use crate::util;

/// Refuse absurd downloads / expansions rather than filling the disk.
const MAX_DOWNLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_EXTRACT_BYTES: u64 = 4 * 1024 * 1024 * 1024;

const ENGINE_DIRS: [&str; 10] = [
    "materials", "models", "sound", "resource", "scripts", "particles", "maps", "scenes", "cfg",
    "bin",
];

const JUNK: [&str; 5] = ["__MACOSX", ".DS_Store", "Thumbs.db", "desktop.ini", ".git"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallProgress {
    pub job_id: String,
    pub phase: String,
    pub received: u64,
    pub total: u64,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallReport {
    pub folder_name: String,
    pub path: String,
    pub kind: String,
    pub bytes: u64,
    pub mod_id: i64,
    pub mod_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub schema: u32,
    pub source: String,
    pub section: String,
    pub mod_id: i64,
    pub mod_name: String,
    pub file_id: i64,
    pub file_name: String,
    pub md5: Option<String>,
    pub profile_url: Option<String>,
    pub category_id: Option<i64>,
    pub category_name: Option<String>,
    pub thumbnail: Option<String>,
    pub classes: Vec<String>,
    pub installed_at: i64,
    pub order: u32,
    pub kind: String,
}

pub struct InstallRequest {
    pub job_id: String,
    pub section: String,
    pub mod_id: i64,
    pub file_id: i64,
}

pub async fn install(
    app: &AppHandle,
    gb: &GameBanana,
    custom_dir: &Path,
    request: InstallRequest,
) -> Result<InstallReport, AppError> {
    let job = request.job_id.clone();
    let result = run_install(app, gb, custom_dir, &request).await;
    if let Err(err) = &result {
        emit(app, &job, "error", 0, 0, Some(err.to_string()));
    }
    result
}

async fn run_install(
    app: &AppHandle,
    gb: &GameBanana,
    custom_dir: &Path,
    request: &InstallRequest,
) -> Result<InstallReport, AppError> {
    if request.mod_id <= 0 || request.file_id <= 0 {
        return Err(AppError::InvalidInput("invalid mod or file id".into()));
    }
    if !custom_dir.is_dir() {
        return Err(AppError::Other(format!(
            "tf/custom does not exist yet: {}",
            custom_dir.display()
        )));
    }

    // Resolve the exact file from the API so the frontend can't spoof checksums.
    let detail_url = gamebanana::detail_url(&request.section, request.mod_id)?;
    let value = gb.get_json(&detail_url).await?;
    let detail = models::parse_detail(&value, &request.section, request.mod_id)
        .ok_or_else(|| AppError::NotFound(format!("mod {} not found", request.mod_id)))?;
    let file = detail
        .files
        .iter()
        .find(|file| file.id == request.file_id)
        .ok_or_else(|| AppError::NotFound(format!("file {} not found", request.file_id)))?;
    let download_url = file
        .download_url
        .clone()
        .ok_or_else(|| AppError::Other("this file has no download URL".into()))?;

    let staging = std::env::temp_dir().join(format!("modfortress-{}", sanitize_component(&request.job_id)));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging)?;
    let archive_path = staging.join("download.bin");

    let downloaded = download(app, gb, &request.job_id, &download_url, &archive_path).await?;

    emit(app, &request.job_id, "verifying", downloaded, downloaded, None);
    if let Some(expected) = file.md5.as_deref().filter(|value| !value.is_empty()) {
        let actual = file_md5(&archive_path)?;
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_dir_all(&staging);
            return Err(AppError::Other(format!(
                "checksum mismatch: expected {expected}, got {actual}"
            )));
        }
    }

    emit(app, &request.job_id, "extracting", downloaded, downloaded, None);
    let archive_kind = sniff(&archive_path)?;
    let extract_dir = staging.join("payload");
    fs::create_dir_all(&extract_dir)?;

    let payload = match archive_kind {
        ArchiveKind::Vpk => Payload {
            root: staging.clone(),
            kind: "vpk".to_string(),
            single_file: Some(archive_path.clone()),
        },
        ArchiveKind::Zip => {
            extract_zip(&archive_path, &extract_dir)?;
            detect_payload(&extract_dir)
        }
        ArchiveKind::SevenZip => {
            extract_7z(&archive_path, &extract_dir)?;
            detect_payload(&extract_dir)
        }
        ArchiveKind::Rar => {
            let _ = fs::remove_dir_all(&staging);
            return Err(AppError::Other(
                "RAR archives are not supported yet — download this one manually".into(),
            ));
        }
    };

    emit(app, &request.job_id, "installing", downloaded, downloaded, None);

    let prefix = next_order_prefix(custom_dir);
    let slug = slugify(&detail.summary.name);
    let mut folder_name = format!("{prefix:02}_{slug}");
    let mut target = custom_dir.join(&folder_name);
    let mut duplicate = 2;
    while target.exists() {
        folder_name = format!("{prefix:02}_{slug}-{duplicate}");
        target = custom_dir.join(&folder_name);
        duplicate += 1;
    }
    fs::create_dir_all(&target)?;

    if let Some(single) = payload.single_file.as_ref() {
        let name = format!("{}.vpk", slug);
        fs::copy(single, target.join(name))?;
    } else {
        copy_dir_all(&payload.root, &target)?;
    }

    let classes = steam::detect_classes(&target, &detail.summary.name, "folder");
    let manifest = Manifest {
        schema: 1,
        source: "gamebanana".to_string(),
        section: request.section.clone(),
        mod_id: request.mod_id,
        mod_name: detail.summary.name.clone(),
        file_id: request.file_id,
        file_name: file.file_name.clone(),
        md5: file.md5.clone(),
        profile_url: Some(detail.summary.profile_url.clone()),
        category_id: detail.summary.category.as_ref().and_then(|category| category.id),
        category_name: detail.summary.category.as_ref().map(|category| category.name.clone()),
        thumbnail: detail
            .summary
            .thumbnail
            .as_ref()
            .and_then(|image| image.medium.clone().or_else(|| image.large.clone())),
        classes,
        installed_at: util::now_unix(),
        order: prefix,
        kind: payload.kind.clone(),
    };
    let manifest_json = serde_json::to_string_pretty(&manifest)
        .map_err(|err| AppError::Other(format!("could not write manifest: {err}")))?;
    fs::write(target.join("manifest.json"), manifest_json)?;

    let _ = fs::remove_dir_all(&staging);

    emit(app, &request.job_id, "done", downloaded, downloaded, None);

    Ok(InstallReport {
        folder_name,
        path: steam::path_string(&target),
        kind: payload.kind,
        bytes: downloaded,
        mod_id: request.mod_id,
        mod_name: detail.summary.name,
    })
}

fn emit(app: &AppHandle, job_id: &str, phase: &str, received: u64, total: u64, message: Option<String>) {
    let _ = app.emit(
        "install-progress",
        InstallProgress {
            job_id: job_id.to_string(),
            phase: phase.to_string(),
            received,
            total,
            message,
        },
    );
}

async fn download(
    app: &AppHandle,
    gb: &GameBanana,
    job_id: &str,
    url: &str,
    destination: &Path,
) -> Result<u64, AppError> {
    let mut response = gb.get_response(url).await?;
    let total = response.content_length().unwrap_or(0);
    if total > MAX_DOWNLOAD_BYTES {
        return Err(AppError::Other(format!(
            "download is too large ({total} bytes)"
        )));
    }

    let mut file = fs::File::create(destination)?;
    let mut received: u64 = 0;
    let mut last_emit: u64 = 0;
    emit(app, job_id, "downloading", 0, total, None);

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| AppError::Network(err.to_string()))?
    {
        file.write_all(&chunk)?;
        received += chunk.len() as u64;
        if received > MAX_DOWNLOAD_BYTES {
            return Err(AppError::Other("download exceeded the size limit".into()));
        }
        if received - last_emit >= 512 * 1024 || received == total {
            last_emit = received;
            emit(app, job_id, "downloading", received, total, None);
        }
    }

    file.flush()?;
    Ok(received)
}

enum ArchiveKind {
    Zip,
    SevenZip,
    Rar,
    Vpk,
}

fn sniff(path: &Path) -> Result<ArchiveKind, AppError> {
    let mut file = fs::File::open(path)?;
    let mut header = [0u8; 8];
    let read = file.read(&mut header)?;
    let header = &header[..read];

    if header.starts_with(b"PK\x03\x04") || header.starts_with(b"PK\x05\x06") {
        return Ok(ArchiveKind::Zip);
    }
    if header.starts_with(b"7z\xBC\xAF\x27\x1C") {
        return Ok(ArchiveKind::SevenZip);
    }
    if header.starts_with(b"Rar!\x1A\x07") {
        return Ok(ArchiveKind::Rar);
    }
    if header.starts_with(&[0x34, 0x12, 0xAA, 0x55]) {
        return Ok(ArchiveKind::Vpk);
    }

    Err(AppError::Other(
        "unrecognised archive format — only .zip, .7z and .vpk are supported right now".into(),
    ))
}

fn extract_zip(archive: &Path, destination: &Path) -> Result<(), AppError> {
    let file = fs::File::open(archive)?;
    let mut zip =
        zip::ZipArchive::new(file).map_err(|err| AppError::Other(format!("invalid zip: {err}")))?;
    let mut extracted: u64 = 0;

    for index in 0..zip.len() {
        let mut entry = zip
            .by_index(index)
            .map_err(|err| AppError::Other(format!("invalid zip entry: {err}")))?;
        if entry.is_dir() {
            continue;
        }
        let Some(relative) = sanitize_relative_path(entry.name()) else {
            continue;
        };
        extracted = extracted.saturating_add(entry.size());
        if extracted > MAX_EXTRACT_BYTES {
            return Err(AppError::Other("archive expands beyond the size limit".into()));
        }
        let out_path = destination.join(relative);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = fs::File::create(&out_path)?;
        std::io::copy(&mut entry, &mut out)?;
    }
    Ok(())
}

fn extract_7z(archive: &Path, destination: &Path) -> Result<(), AppError> {
    use sevenz_rust::Password;

    let mut reader = sevenz_rust::SevenZReader::open(archive, Password::empty())
        .map_err(|err| AppError::Other(format!("invalid 7z: {err}")))?;
    let mut failure: Option<String> = None;
    let mut extracted: u64 = 0;

    reader
        .for_each_entries(|entry, input| {
            if entry.is_directory() {
                return Ok(true);
            }
            let Some(relative) = sanitize_relative_path(entry.name()) else {
                return Ok(true);
            };
            extracted = extracted.saturating_add(entry.size());
            if extracted > MAX_EXTRACT_BYTES {
                failure = Some("archive expands beyond the size limit".to_string());
                return Ok(false);
            }
            let out_path = destination.join(relative);
            let result = (|| -> std::io::Result<()> {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut out = fs::File::create(&out_path)?;
                std::io::copy(input, &mut out)?;
                Ok(())
            })();
            match result {
                Ok(()) => Ok(true),
                Err(err) => {
                    failure = Some(format!("could not extract {}: {err}", entry.name()));
                    Ok(false)
                }
            }
        })
        .map_err(|err| AppError::Other(format!("invalid 7z: {err}")))?;

    if let Some(message) = failure {
        return Err(AppError::Other(message));
    }
    Ok(())
}

/// Reject absolute paths, drive letters and `..` segments.
fn sanitize_relative_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.starts_with('/') || trimmed.starts_with('\\') || trimmed.contains(':') {
        return None;
    }
    let normalized = trimmed.replace('\\', "/");
    let mut out = PathBuf::new();
    for segment in normalized.split('/') {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." {
            return None;
        }
        out.push(segment);
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

struct Payload {
    root: PathBuf,
    kind: String,
    /// Set when the payload is the downloaded file itself (a bare VPK).
    single_file: Option<PathBuf>,
}

fn detect_payload(staging: &Path) -> Payload {
    let mut current = staging.to_path_buf();

    for _ in 0..5 {
        // Some archives ship a full `tf/` tree or `tf/custom/<mod>/`.
        let tf = current.join("tf");
        if tf.join("custom").is_dir() {
            current = tf.join("custom");
            continue;
        }
        if tf.is_dir() && engine_content(&tf) {
            current = tf;
            continue;
        }
        if engine_content(&current) {
            break;
        }

        let dirs = meaningful_dirs(&current);
        if dirs.len() == 1 {
            current = dirs[0].clone();
            continue;
        }
        if let Some(found) = dirs.iter().find(|dir| engine_content(dir)) {
            current = found.clone();
            break;
        }
        break;
    }

    let kind = if has_vpk(&current) && !has_engine_dirs(&current) {
        "vpk".to_string()
    } else {
        "loose-tree".to_string()
    };

    Payload {
        root: current,
        kind,
        single_file: None,
    }
}

fn engine_content(dir: &Path) -> bool {
    has_engine_dirs(dir) || has_vpk(dir)
}

fn has_engine_dirs(dir: &Path) -> bool {
    ENGINE_DIRS.iter().any(|name| dir.join(name).is_dir())
}

fn has_vpk(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        entry
            .path()
            .extension()
            .map(|ext| ext.eq_ignore_ascii_case("vpk"))
            .unwrap_or(false)
    })
}

fn meaningful_dirs(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            !JUNK.iter().any(|junk| junk.eq_ignore_ascii_case(&name))
        })
        .map(|entry| entry.path())
        .collect()
}

fn copy_dir_all(source: &Path, destination: &Path) -> Result<(), AppError> {    fs::create_dir_all(destination)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let name = entry.file_name();
        if JUNK.iter().any(|junk| junk.eq_ignore_ascii_case(&name.to_string_lossy())) {
            continue;
        }
        let target = destination.join(&name);
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

pub fn move_entry(source: &Path, destination: &Path) -> Result<(), AppError> {
    if fs::rename(source, destination).is_ok() {
        return Ok(());
    }
    // Cross-volume move: copy then delete the source.
    if source.is_dir() {
        copy_dir_all(source, destination)?;
        fs::remove_dir_all(source)?;
    } else {
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(source, destination)?;
        fs::remove_file(source)?;
    }
    Ok(())
}

/// Rename the given entries in the given order to `10_`, `20_`, … prefixes.
/// Two-phase temp renames make swaps safe.
pub fn apply_order(custom_dir: &Path, ordered: &[PathBuf]) -> Result<Vec<String>, AppError> {
    if ordered.is_empty() {
        return Ok(Vec::new());
    }

    let mut items: Vec<(PathBuf, String)> = Vec::new();
    for path in ordered {
        let name = path
            .file_name()
            .ok_or_else(|| AppError::InvalidInput("invalid mod path".to_string()))?
            .to_string_lossy()
            .to_string();
        items.push((path.clone(), steam::base_name(&name)));
    }

    let mut temps: Vec<PathBuf> = Vec::new();
    for (index, (path, _)) in items.iter().enumerate() {
        let temp = custom_dir.join(format!(".mf-reorder-{index}"));
        if temp.exists() {
            let _ = fs::remove_dir_all(&temp);
        }
        fs::rename(path, &temp)?;
        temps.push(temp);
    }

    let mut result = Vec::new();
    for (index, ((_, base), temp)) in items.into_iter().zip(temps).enumerate() {
        let prefix = 10 + (index as u32) * 10;
        let base = if base.is_empty() { "mod".to_string() } else { base };
        let target = custom_dir.join(format!("{prefix:02}_{base}"));
        fs::rename(&temp, &target)?;
        result.push(steam::path_string(steam::tidy_path(&target)));
    }

    Ok(result)
}

fn next_order_prefix(custom_dir: &Path) -> u32 {
    let mut max = 0u32;
    if let Ok(entries) = fs::read_dir(custom_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some((prefix, _)) = name.split_once('_') {
                if let Ok(value) = prefix.parse::<u32>() {
                    max = max.max(value);
                }
            }
        }
    }
    if max == 0 {
        10
    } else {
        max + 10
    }
}

fn slugify(name: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in name.chars().flat_map(char::to_lowercase) {
        if ch.is_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
        if out.len() >= 40 {
            break;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "mod".to_string()
    } else {
        out
    }
}

fn sanitize_component(value: &str) -> String {
    value
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-')
        .collect()
}

fn file_md5(path: &Path) -> Result<String, AppError> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Md5::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_and_absolute_paths() {
        assert_eq!(sanitize_relative_path("materials/models/player/scout/.vmt"), Some(PathBuf::from("materials/models/player/scout/.vmt")));
        assert_eq!(sanitize_relative_path("../../evil.exe"), None);
        assert_eq!(sanitize_relative_path("C:/Windows/system32/evil.dll"), None);
        assert_eq!(sanitize_relative_path("a/../../b"), None);
        assert_eq!(sanitize_relative_path("\\\\server\\share\\x"), None);
        assert_eq!(sanitize_relative_path(""), None);
    }

    #[test]
    fn slugifies_mod_names() {
        assert_eq!(slugify("Femscout Renovation v3.2!"), "femscout-renovation-v3-2");
        assert_eq!(slugify("   "), "mod");
        assert_eq!(slugify("Ünïcode ✨"), "ünïcode");
    }

    #[test]
    fn finds_payload_behind_wrapper_folder() {
        let root = std::env::temp_dir().join(format!("mf-payload-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let inner = root.join("Femscout_Pack");
        fs::create_dir_all(inner.join("models").join("player")).unwrap();
        fs::write(inner.join("models").join("player").join("scout.mdl"), b"x").unwrap();

        let payload = detect_payload(&root);
        assert_eq!(payload.kind, "loose-tree");
        assert_eq!(payload.root, inner);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn detects_bare_vpk_payload() {
        let root = std::env::temp_dir().join(format!("mf-vpk-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("mod.vpk"), b"fake").unwrap();

        let payload = detect_payload(&root);
        assert_eq!(payload.kind, "vpk");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn orders_installs_in_tens() {
        let root = std::env::temp_dir().join(format!("mf-order-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("10_first")).unwrap();
        fs::create_dir_all(root.join("30_third")).unwrap();
        assert_eq!(next_order_prefix(&root), 40);
        let _ = fs::remove_dir_all(&root);
    }
}
