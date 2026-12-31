//! Install pipeline: download a GameBanana file, verify it, extract it safely
//! and mount it inside `tf/custom/<order>_<slug>/` with a manifest.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::error::AppError;
use crate::gamebanana::{self, GameBanana};
use crate::models;
use crate::mount;
use crate::steam;
use crate::util;

/// Refuse absurd downloads / expansions rather than filling the disk.
const MAX_DOWNLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_EXTRACT_BYTES: u64 = 4 * 1024 * 1024 * 1024;

const ENGINE_DIRS: [&str; 10] = [
    "materials", "models", "sound", "resource", "scripts", "particles", "maps", "scenes", "cfg",
    "bin",
];

/// Names used while a folder is mid-operation: `<marker><original name>`. The
/// original name is kept so [`recover_interrupted`] can undo a crash.
const RETIRED_MARK: &str = ".mf-retired~";
const REORDER_MARK: &str = ".mf-reorder~";
const MOVING_MARK: &str = ".mf-moving~";

/// Two downloads finishing together must not pick the same folder.
static PLACING: Mutex<()> = Mutex::new(());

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
    /// Set for sources that ship versions (mastercomfig), so updates can be detected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub addons: Vec<String>,
}

pub struct InstallRequest {
    pub job_id: String,
    pub section: String,
    pub mod_id: i64,
    pub file_id: i64,
}

/// Everything written into `manifest.json` that differs between a GameBanana
/// download and a locally dropped archive.
pub struct InstallMeta {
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
    pub version: Option<String>,
    pub preset: Option<String>,
    pub addons: Vec<String>,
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

    let staging = std::env::temp_dir().join(format!("modfortress-{}", sanitize_component(&request.job_id)));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging)?;

    let fetched = match fetch_payload(app, gb, request, &staging).await {
        Ok(fetched) => fetched,
        Err(err) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(err);
        }
    };

    let result = place_payload(
        app,
        &request.job_id,
        custom_dir,
        fetched.payload,
        fetched.meta,
        fetched.bytes,
    );
    let _ = fs::remove_dir_all(&staging);
    result
}

/// A downloaded, verified and unpacked file, ready to be placed in `tf/custom`.
struct Fetched {
    payload: Payload,
    meta: InstallMeta,
    bytes: u64,
}

/// Resolve the file from the API (so the frontend can't spoof checksums),
/// download it, verify its MD5 and unpack it into `staging`.
async fn fetch_payload(
    app: &AppHandle,
    gb: &GameBanana,
    request: &InstallRequest,
    staging: &Path,
) -> Result<Fetched, AppError> {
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

    let archive_path = staging.join("download.bin");
    let downloaded = download(app, gb, &request.job_id, &download_url, &archive_path).await?;

    emit(app, &request.job_id, "verifying", downloaded, downloaded, None);
    if let Some(expected) = file.md5.as_deref().filter(|value| !value.is_empty()) {
        let actual = file_md5(&archive_path)?;
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(AppError::Other(format!(
                "checksum mismatch: expected {expected}, got {actual}"
            )));
        }
    }

    emit(app, &request.job_id, "extracting", downloaded, downloaded, None);
    let payload = extract_archive(&archive_path, staging)?;

    emit(app, &request.job_id, "installing", downloaded, downloaded, None);

    let meta = InstallMeta {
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
        version: None,
        preset: None,
        addons: Vec::new(),
    };

    Ok(Fetched {
        payload,
        meta,
        bytes: downloaded,
    })
}

pub struct UpdateRequest {
    pub job_id: String,
    pub section: String,
    pub mod_id: i64,
    pub file_id: i64,
    /// The `tf/custom` folder to replace; its order prefix is preserved.
    pub folder_name: String,
}

/// Replace an installed mod's payload with a newer upload.
///
/// The folder name is kept so the load-order prefix, profiles and the enabled
/// state are untouched. The old payload is moved aside first and only deleted
/// once the new one is in place, so a failed update leaves the mod working.
pub async fn update(
    app: &AppHandle,
    gb: &GameBanana,
    custom_dir: &Path,
    request: UpdateRequest,
) -> Result<InstallReport, AppError> {
    let result = run_update(app, gb, custom_dir, &request).await;
    if let Err(err) = &result {
        emit(app, &request.job_id, "error", 0, 0, Some(err.to_string()));
    }
    result
}

async fn run_update(
    app: &AppHandle,
    gb: &GameBanana,
    custom_dir: &Path,
    request: &UpdateRequest,
) -> Result<InstallReport, AppError> {
    if request.mod_id <= 0 || request.file_id <= 0 {
        return Err(AppError::InvalidInput("invalid mod or file id".into()));
    }
    let target = custom_dir.join(&request.folder_name);
    if !target.is_dir() {
        return Err(AppError::NotFound(format!(
            "{} is no longer installed",
            request.folder_name
        )));
    }

    let staging = std::env::temp_dir().join(format!(
        "modfortress-update-{}",
        sanitize_component(&request.job_id)
    ));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging)?;

    let install_request = InstallRequest {
        job_id: request.job_id.clone(),
        section: request.section.clone(),
        mod_id: request.mod_id,
        file_id: request.file_id,
    };
    let fetched = match fetch_payload(app, gb, &install_request, &staging).await {
        Ok(fetched) => fetched,
        Err(err) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(err);
        }
    };

    let placed = replace_payload(
        custom_dir,
        &request.folder_name,
        &request.folder_name,
        &fetched.payload,
        &fetched.meta,
    );
    let _ = fs::remove_dir_all(&staging);
    let (folder_name, new_target) = placed?;
    emit(app, &request.job_id, "done", fetched.bytes, fetched.bytes, None);

    Ok(InstallReport {
        folder_name,
        path: steam::path_string(&new_target),
        kind: fetched.payload.kind,
        bytes: fetched.bytes,
        mod_id: request.mod_id,
        mod_name: fetched.meta.mod_name,
    })
}

/// Swap an installed mod's folder for a new payload, undoing it on failure.
///
/// The VPK variants the user had chosen carry over when the new upload still
/// ships them.
pub(crate) fn replace_payload(
    custom_dir: &Path,
    old_name: &str,
    new_name: &str,
    payload: &Payload,
    meta: &InstallMeta,
) -> Result<(String, PathBuf), AppError> {
    let current = custom_dir.join(old_name);
    if !current.is_dir() {
        return Err(AppError::NotFound(format!("{old_name} is no longer installed")));
    }
    let chosen = mount::active_vpks(&current);
    let retired = custom_dir.join(format!("{RETIRED_MARK}{old_name}"));
    let _ = fs::remove_dir_all(&retired);
    fs::rename(&current, &retired)?;

    match install_payload(custom_dir, payload, meta, Some(new_name)) {
        Ok((name, target)) => {
            let available = mount::list_vpks(&target);
            if !chosen.is_empty()
                && chosen != mount::active_vpks(&target)
                && chosen.iter().all(|vpk| available.contains(vpk))
            {
                mount::activate(&target, &chosen)?;
            }
            let _ = fs::remove_dir_all(&retired);
            Ok((name, target))
        }
        Err(err) => {
            fs::rename(&retired, &current)?;
            Err(err)
        }
    }
}

/// Install a local archive (dropped onto the window) through the same extraction
/// and payload pipeline as a downloaded mod.
///
/// There is no API call and no expected checksum — the file is what the user handed
/// us — but the resulting folder and manifest are identical in shape, so ordering,
/// conflicts, profiles and uninstall all keep working.
pub fn import_archive(
    app: &AppHandle,
    custom_dir: &Path,
    job_id: &str,
    archive: &Path,
) -> Result<InstallReport, AppError> {
    let result = run_import(app, custom_dir, job_id, archive);
    if let Err(err) = &result {
        emit(app, job_id, "error", 0, 0, Some(err.to_string()));
    }
    result
}

fn run_import(
    app: &AppHandle,
    custom_dir: &Path,
    job_id: &str,
    archive: &Path,
) -> Result<InstallReport, AppError> {
    if !custom_dir.is_dir() {
        return Err(AppError::Other(format!(
            "tf/custom does not exist yet: {}",
            custom_dir.display()
        )));
    }

    let metadata = fs::metadata(archive).map_err(|_| {
        AppError::NotFound(format!("{} no longer exists", archive.display()))
    })?;
    if !metadata.is_file() {
        return Err(AppError::InvalidInput(
            "drop a .zip, .7z or .vpk file, not a folder".into(),
        ));
    }
    if metadata.len() > MAX_DOWNLOAD_BYTES {
        return Err(AppError::Other(format!(
            "that archive is too large ({} bytes)",
            metadata.len()
        )));
    }

    let bytes = metadata.len();
    let file_name = archive
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "archive".to_string());
    let mod_name = Path::new(&file_name)
        .file_stem()
        .map(|stem| stem.to_string_lossy().to_string())
        .filter(|stem| !stem.trim().is_empty())
        .unwrap_or_else(|| "local mod".to_string());

    emit(app, job_id, "verifying", bytes, bytes, Some("Reading the archive".into()));
    let md5 = file_md5(archive)?;

    let staging = std::env::temp_dir().join(format!(
        "modfortress-import-{}",
        sanitize_component(job_id)
    ));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging)?;

    emit(app, job_id, "extracting", bytes, bytes, None);
    let payload = match extract_archive(archive, &staging) {
        Ok(payload) => payload,
        Err(err) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(err);
        }
    };

    emit(app, job_id, "installing", bytes, bytes, None);
    let meta = InstallMeta {
        source: "local".to_string(),
        section: "Mod".to_string(),
        mod_id: 0,
        mod_name,
        file_id: 0,
        file_name,
        md5: Some(md5),
        profile_url: None,
        category_id: None,
        category_name: None,
        thumbnail: None,
        version: None,
        preset: None,
        addons: Vec::new(),
    };

    let result = place_payload(app, job_id, custom_dir, payload, meta, bytes);
    let _ = fs::remove_dir_all(&staging);
    result
}

/// Sniff and unpack an archive into `staging`, returning the payload to mount.
fn extract_archive(archive_path: &Path, staging: &Path) -> Result<Payload, AppError> {
    let kind = sniff(archive_path)?;
    let extract_dir = staging.join("payload");
    fs::create_dir_all(&extract_dir)?;

    match kind {
        ArchiveKind::Vpk => Ok(Payload {
            root: staging.to_path_buf(),
            kind: "vpk".to_string(),
            single_file: Some(archive_path.to_path_buf()),
        }),
        ArchiveKind::Zip => {
            extract_zip(archive_path, &extract_dir)?;
            Ok(detect_payload(&extract_dir))
        }
        ArchiveKind::SevenZip => {
            extract_7z(archive_path, &extract_dir)?;
            Ok(detect_payload(&extract_dir))
        }
        ArchiveKind::Rar => Err(AppError::Other(
            "RAR archives are not supported yet — download this one manually".into(),
        )),
    }
}

pub(crate) fn place_payload(
    app: &AppHandle,
    job_id: &str,
    custom_dir: &Path,
    payload: Payload,
    meta: InstallMeta,
    bytes: u64,
) -> Result<InstallReport, AppError> {
    let (folder_name, target) = install_payload(custom_dir, &payload, &meta, None)?;
    emit(app, job_id, "done", bytes, bytes, None);
    Ok(InstallReport {
        folder_name,
        path: steam::path_string(&target),
        kind: payload.kind,
        bytes,
        mod_id: meta.mod_id,
        mod_name: meta.mod_name,
    })
}

/// Copy the payload into `tf/custom/<prefix>_<slug>/` and write its manifest.
/// Split from [`place_payload`] so it can be tested without a Tauri handle.
///
/// `forced_name` replaces an existing folder in place (an update), keeping its
/// load-order prefix; the name must not already exist on disk.
fn install_payload(
    custom_dir: &Path,
    payload: &Payload,
    meta: &InstallMeta,
    forced_name: Option<&str>,
) -> Result<(String, PathBuf), AppError> {
    let _placing = PLACING.lock().unwrap_or_else(|err| err.into_inner());
    let slug = slugify(&meta.mod_name);
    let (prefix, folder_name, target) = match forced_name {
        Some(name) => {
            let target = custom_dir.join(name);
            if target.exists() {
                return Err(AppError::Other(format!(
                    "{name} already exists in tf/custom"
                )));
            }
            // Keep the order prefix the folder already carries.
            let prefix = steam::split_prefix(name)
                .map(|(order, _)| order)
                .unwrap_or_else(|| next_order_prefix(custom_dir));
            (prefix, name.to_string(), target)
        }
        None => {
            // A new mod goes last, which only works if every prefix sorts alike.
            pad_prefixes(custom_dir);
            let prefix = next_order_prefix(custom_dir);
            let mut folder_name = steam::padded_name(&format!("{prefix}_{slug}"));
            let mut target = custom_dir.join(&folder_name);
            let mut duplicate = 2;
            while target.exists() {
                folder_name = steam::padded_name(&format!("{prefix}_{slug}-{duplicate}"));
                target = custom_dir.join(&folder_name);
                duplicate += 1;
            }
            (prefix, folder_name, target)
        }
    };
    if let Err(err) = fill_folder(&target, &slug, prefix, payload, meta) {
        // Half a mod is worse than none: the game would mount it.
        let _ = fs::remove_dir_all(&target);
        return Err(err);
    }
    Ok((folder_name, target))
}

fn fill_folder(
    target: &Path,
    slug: &str,
    prefix: u32,
    payload: &Payload,
    meta: &InstallMeta,
) -> Result<(), AppError> {
    fs::create_dir_all(target)?;

    if let Some(single) = payload.single_file.as_ref() {
        let name = format!("{}.vpk", slug);
        fs::copy(single, target.join(name))?;
    } else {
        copy_dir_all(&payload.root, target)?;
    }
    mount::activate_default(target)?;

    let manifest = Manifest {
        schema: 1,
        source: meta.source.clone(),
        section: meta.section.clone(),
        mod_id: meta.mod_id,
        mod_name: meta.mod_name.clone(),
        file_id: meta.file_id,
        file_name: meta.file_name.clone(),
        md5: meta.md5.clone(),
        profile_url: meta.profile_url.clone(),
        category_id: meta.category_id,
        category_name: meta.category_name.clone(),
        thumbnail: meta.thumbnail.clone(),
        classes: steam::detect_classes(target, &meta.mod_name, "folder"),
        installed_at: util::now_unix(),
        order: prefix,
        kind: payload.kind.clone(),
        version: meta.version.clone(),
        preset: meta.preset.clone(),
        addons: meta.addons.clone(),
    };
    let manifest_json = serde_json::to_string_pretty(&manifest)
        .map_err(|err| AppError::Other(format!("could not write manifest: {err}")))?;
    fs::write(target.join("manifest.json"), manifest_json)?;
    Ok(())
}

pub(crate) fn emit(app: &AppHandle, job_id: &str, phase: &str, received: u64, total: u64, message: Option<String>) {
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

pub(crate) fn extract_zip(archive: &Path, destination: &Path) -> Result<(), AppError> {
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

pub(crate) struct Payload {
    pub(crate) root: PathBuf,
    pub(crate) kind: String,
    /// Set when the payload is the downloaded file itself (a bare VPK).
    pub(crate) single_file: Option<PathBuf>,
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

pub(crate) fn copy_dir_all(source: &Path, destination: &Path) -> Result<(), AppError> {
    fs::create_dir_all(destination)?;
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

/// Move a mod between `tf/custom` and the stash.
///
/// Either the whole mod moves or nothing does. Across drives that takes a copy,
/// so the source is renamed first: if the game or an editor has a file open, that
/// fails straight away instead of leaving half a mod on each side.
pub fn move_entry(source: &Path, destination: &Path) -> Result<(), AppError> {
    let blocked = |err: std::io::Error| {
        AppError::Io(format!(
            "could not move {}: {err}. Close Team Fortress 2 and anything using the folder, then try again",
            source.file_name().unwrap_or_default().to_string_lossy()
        ))
    };
    match fs::rename(source, destination) {
        Ok(()) => return Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::CrossesDevices => {}
        Err(err) => return Err(blocked(err)),
    }

    let name = source.file_name().unwrap_or_default().to_string_lossy();
    let holding = source.with_file_name(format!("{MOVING_MARK}{name}"));
    fs::rename(source, &holding).map_err(blocked)?;

    let is_dir = holding.is_dir();
    let copied = if is_dir {
        copy_dir_all(&holding, destination)
    } else {
        fs::copy(&holding, destination).map(|_| ()).map_err(AppError::from)
    };
    if let Err(err) = copied {
        let _ = if is_dir {
            fs::remove_dir_all(destination)
        } else {
            fs::remove_file(destination)
        };
        fs::rename(&holding, source)?;
        return Err(err);
    }
    let _ = if is_dir {
        fs::remove_dir_all(&holding)
    } else {
        fs::remove_file(&holding)
    };
    Ok(())
}

/// Undo whatever a crash interrupted, so no mod is left under a hidden name.
pub fn recover_interrupted(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let hidden = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        if let Some(name) = hidden.strip_prefix(RETIRED_MARK) {
            let current = dir.join(name);
            // The manifest is written last, so it marks a finished replacement.
            if current.join("manifest.json").is_file() {
                let _ = fs::remove_dir_all(&path);
            } else {
                let _ = fs::remove_dir_all(&current);
                let _ = fs::rename(&path, &current);
            }
        } else if let Some(name) = hidden
            .strip_prefix(REORDER_MARK)
            .or_else(|| hidden.strip_prefix(MOVING_MARK))
        {
            let original = dir.join(name);
            if !original.exists() {
                let _ = fs::rename(&path, &original);
            }
        }
    }
}

/// How long a rename waits for a folder another program briefly holds open.
const RENAME_ATTEMPTS: u32 = 10;
const RENAME_PAUSE: std::time::Duration = std::time::Duration::from_millis(200);

/// Pad every load-order prefix to the same width. Returns how many changed and
/// a message for each folder that could not be renamed.
pub fn pad_prefixes(custom_dir: &Path) -> (usize, Vec<String>) {
    let mut renamed = 0;
    let mut failed = Vec::new();
    let names: Vec<String> = match fs::read_dir(custom_dir) {
        Ok(entries) => entries
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect(),
        Err(err) => return (0, vec![format!("could not read the mods folder: {err}")]),
    };
    for name in names {
        let padded = steam::padded_name(&name);
        if padded == name {
            continue;
        }
        let target = custom_dir.join(&padded);
        if target.exists() {
            failed.push(format!("{name}: {padded} already exists"));
            continue;
        }
        match rename_patiently(&custom_dir.join(&name), &target) {
            Ok(()) => renamed += 1,
            Err(err) => failed.push(format!("{name}: could not be renamed: {err}")),
        }
    }
    (renamed, failed)
}

/// Rename, retrying while virus scanners or file managers let go of the folder.
fn rename_patiently(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut attempt = 1;
    loop {
        match fs::rename(from, to) {
            Err(err)
                if attempt < RENAME_ATTEMPTS
                    && (err.kind() == std::io::ErrorKind::PermissionDenied
                        || err.raw_os_error() == Some(32)) =>
            {
                attempt += 1;
                std::thread::sleep(RENAME_PAUSE);
            }
            result => return result,
        }
    }
}

/// Rename the given entries in the given order to `010_`, `020_`, … prefixes.
/// Two-phase renames make swaps safe, and any failure puts every name back.
pub fn apply_order(custom_dir: &Path, ordered: &[PathBuf]) -> Result<Vec<String>, AppError> {
    let step = if ordered.len() > 99 { 1 } else { 10 };
    let mut plan: Vec<(PathBuf, PathBuf, PathBuf)> = Vec::new();
    for (index, path) in ordered.iter().enumerate() {
        let name = path
            .file_name()
            .ok_or_else(|| AppError::InvalidInput("invalid mod path".to_string()))?
            .to_string_lossy()
            .to_string();
        let base = steam::base_name(&name);
        let base = if base.is_empty() { "mod".to_string() } else { base };
        let prefix = (index as u32 + 1) * step;
        plan.push((
            path.clone(),
            custom_dir.join(format!("{REORDER_MARK}{name}")),
            custom_dir.join(steam::padded_name(&format!("{prefix}_{base}"))),
        ));
    }

    let mut done: Vec<(&Path, &Path)> = Vec::new();
    let first = plan.iter().map(|(from, temp, _)| (from.as_path(), temp.as_path()));
    let second = plan.iter().map(|(_, temp, to)| (temp.as_path(), to.as_path()));
    for (from, to) in first.chain(second) {
        let result = if to.exists() {
            Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                format!("{} already exists", to.display()),
            ))
        } else {
            rename_patiently(from, to)
        };
        if let Err(err) = result {
            for (from, to) in done.into_iter().rev() {
                let _ = fs::rename(to, from);
            }
            return Err(AppError::Io(format!("could not change the load order: {err}")));
        }
        done.push((from, to));
    }

    Ok(plan
        .iter()
        .map(|(_, _, to)| steam::path_string(steam::tidy_path(to)))
        .collect())
}

fn next_order_prefix(custom_dir: &Path) -> u32 {
    let max = fs::read_dir(custom_dir)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    steam::split_prefix(&name).map(|(order, _)| order)
                })
                .filter(|order| *order <= 999)
                .max()
                .unwrap_or(0)
        })
        .unwrap_or(0);
    if max + 10 <= 999 {
        max + 10
    } else {
        (max + 1).min(999)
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

    fn meta(name: &str) -> InstallMeta {
        InstallMeta {
            source: "local".to_string(),
            section: "Mod".to_string(),
            mod_id: 0,
            mod_name: name.to_string(),
            file_id: 0,
            file_name: String::new(),
            md5: None,
            profile_url: None,
            category_id: None,
            category_name: None,
            thumbnail: None,
            version: None,
            preset: None,
            addons: Vec::new(),
        }
    }

    fn temp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mf-install-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sorted_bases(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names.iter().map(|name| steam::base_name(name)).collect()
    }

    #[test]
    fn order_survives_past_nine_mods() {
        let custom = temp("many");
        let want: Vec<String> = (1..=12).map(|index| format!("mod{index:02}")).collect();
        let paths: Vec<PathBuf> = want.iter().map(|name| custom.join(name)).collect();
        for path in &paths {
            fs::create_dir_all(path).unwrap();
        }
        apply_order(&custom, &paths).unwrap();
        assert_eq!(sorted_bases(&custom), want);
        let _ = fs::remove_dir_all(&custom);
    }

    #[cfg(windows)]
    #[test]
    fn padding_waits_for_a_busy_folder_and_reports_a_stuck_one() {
        use std::os::windows::fs::OpenOptionsExt;
        let custom = std::env::temp_dir().join(format!("mf-pad-busy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&custom);
        for name in ["10_busy", "20_stuck"] {
            fs::create_dir_all(custom.join(name)).unwrap();
            fs::write(custom.join(name).join("a.txt"), "x").unwrap();
        }
        let hold = |name: &str| {
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(custom.join(name).join("a.txt"))
                .unwrap()
        };
        let (busy, stuck) = (hold("10_busy"), hold("20_stuck"));
        let release = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(500));
            drop(busy);
        });
        let (renamed, failed) = pad_prefixes(&custom);
        release.join().unwrap();
        assert_eq!(renamed, 1);
        assert!(custom.join("010_busy").exists());
        assert_eq!(failed.len(), 1, "{failed:?}");
        assert!(failed[0].starts_with("20_stuck"));
        drop(stuck);
        let _ = fs::remove_dir_all(&custom);
    }

    #[test]
    fn pads_folders_left_by_older_versions() {
        let custom = temp("pad");
        for name in ["10_a", "20_b", "100_c", "unordered"] {
            fs::create_dir_all(custom.join(name)).unwrap();
        }
        assert_eq!(pad_prefixes(&custom), (2, Vec::new()));
        assert_eq!(sorted_bases(&custom), vec!["a", "b", "c", "unordered"]);
        let _ = fs::remove_dir_all(&custom);
    }

    #[test]
    fn a_failed_reorder_puts_every_name_back() {
        let custom = temp("rollback");
        fs::create_dir_all(custom.join("010_a")).unwrap();
        let paths = vec![custom.join("010_a"), custom.join("020_missing")];
        assert!(apply_order(&custom, &paths).is_err());
        assert!(custom.join("010_a").is_dir());
        let _ = fs::remove_dir_all(&custom);
    }

    #[test]
    fn an_installed_vpk_is_unpacked_where_the_game_looks() {
        let root = temp("vpk-install");
        let custom = root.join("custom");
        fs::create_dir_all(&custom).unwrap();
        let archive = root.join("download.bin");
        fs::write(
            &archive,
            crate::vpk::tests::build_vpk_with_data(&[("mdl", "models/player", "demo", b"x")]),
        )
        .unwrap();
        let payload = extract_archive(&archive, &root.join("staging")).unwrap();
        let (_, target) = install_payload(&custom, &payload, &meta("Skin"), None).unwrap();
        assert!(target.join("models/player/demo.mdl").is_file());

        let entry = steam::scan_custom(&custom).unwrap().remove(0);
        assert_eq!(entry.active_vpks, vec!["skin.vpk"]);
        assert_eq!(entry.classes, vec!["demoman"]);
        assert_eq!(steam::list_mod_files(&entry), vec!["models/player/demo.mdl"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_failed_update_leaves_the_installed_mod_alone() {
        let root = temp("update");
        let custom = root.join("custom");
        fs::create_dir_all(custom.join("010_skin")).unwrap();
        fs::write(custom.join("010_skin/keep.txt"), b"x").unwrap();
        let bad = root.join("bad.vpk");
        fs::write(&bad, b"not a vpk").unwrap();
        let payload = Payload {
            root: root.clone(),
            kind: "vpk".to_string(),
            single_file: Some(bad),
        };
        assert!(replace_payload(&custom, "010_skin", "010_skin", &payload, &meta("Skin")).is_err());
        assert!(custom.join("010_skin/keep.txt").is_file());
        assert_eq!(fs::read_dir(&custom).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recovers_folders_a_crash_left_hidden() {
        let custom = temp("recover");
        fs::create_dir_all(custom.join(".mf-reorder~010_a")).unwrap();
        fs::create_dir_all(custom.join(".mf-retired~020_b")).unwrap();
        fs::write(custom.join(".mf-retired~020_b/keep.txt"), b"x").unwrap();
        fs::create_dir_all(custom.join("020_b/half-written")).unwrap();
        recover_interrupted(&custom);
        assert!(custom.join("010_a").is_dir());
        assert!(custom.join("020_b/keep.txt").is_file());
        assert_eq!(fs::read_dir(&custom).unwrap().count(), 2);
        let _ = fs::remove_dir_all(&custom);
    }

    #[test]
    fn installs_a_local_payload_with_a_manifest() {
        let root = std::env::temp_dir().join(format!("mf-local-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let custom = root.join("custom");
        fs::create_dir_all(&custom).unwrap();
        let payload_dir = root.join("payload");
        fs::create_dir_all(payload_dir.join("materials").join("models")).unwrap();
        fs::write(payload_dir.join("materials").join("models").join("skin.vmt"), b"x").unwrap();

        let meta = InstallMeta {
            source: "local".to_string(),
            section: "Mod".to_string(),
            mod_id: 0,
            mod_name: "Local Test Mod".to_string(),
            file_id: 0,
            file_name: "local test.zip".to_string(),
            md5: None,
            profile_url: None,
            category_id: None,
            category_name: None,
            thumbnail: None,
            version: None,
            preset: None,
            addons: Vec::new(),
        };
        let payload = Payload {
            root: payload_dir,
            kind: "loose-tree".to_string(),
            single_file: None,
        };

        let (folder, target) = install_payload(&custom, &payload, &meta, None).unwrap();
        assert_eq!(folder, "010_local-test-mod");
        assert!(target.join("materials").join("models").join("skin.vmt").is_file());
        let manifest = fs::read_to_string(target.join("manifest.json")).unwrap();
        assert!(manifest.contains("\"source\": \"local\""));

        // A second archive with the same name must not clobber the first.
        let (second, _) = install_payload(&custom, &payload, &meta, None).unwrap();
        assert_eq!(second, "020_local-test-mod");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn imports_a_real_zip_archive() {
        use std::io::Write as _;

        let root = std::env::temp_dir().join(format!("mf-zip-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let custom = root.join("custom");
        fs::create_dir_all(&custom).unwrap();

        // A wrapper folder around engine content is the common GameBanana shape.
        let archive = root.join("Fancy HUD.zip");
        let mut writer = zip::ZipWriter::new(fs::File::create(&archive).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        writer.start_file("FancyHUD/resource/ui/hudplayerhealth.res", options).unwrap();
        writer.write_all(b"Resource/").unwrap();
        writer.start_file("FancyHUD/../evil.txt", options).unwrap();
        writer.write_all(b"traversal").unwrap();
        writer.finish().unwrap();

        let staging = root.join("staging");
        fs::create_dir_all(&staging).unwrap();
        let payload = extract_archive(&archive, &staging).unwrap();
        assert_eq!(payload.kind, "loose-tree");
        // The wrapper folder is unwrapped down to the engine tree.
        assert!(payload.root.ends_with("FancyHUD"));

        let meta = InstallMeta {
            source: "local".to_string(),
            section: "Mod".to_string(),
            mod_id: 0,
            mod_name: "Fancy HUD".to_string(),
            file_id: 0,
            file_name: "Fancy HUD.zip".to_string(),
            md5: None,
            profile_url: None,
            category_id: None,
            category_name: None,
            thumbnail: None,
            version: None,
            preset: None,
            addons: Vec::new(),
        };
        let (folder, target) = install_payload(&custom, &payload, &meta, None).unwrap();
        assert_eq!(folder, "010_fancy-hud");
        assert!(target.join("resource").join("ui").join("hudplayerhealth.res").is_file());
        // A zip-slip entry must never land outside the mod folder.
        assert!(!root.join("evil.txt").exists());

        let _ = fs::remove_dir_all(&root);
    }
}
