//! mastercomfig source.
//!
//! mastercomfig ships as GitHub release assets: `mastercomfig.zip` contains
//! `presets/mastercomfig-base/` (the whole cfg tree) and `addons/*`, alongside
//! prebuilt VPKs. We install the **loose tree** rather than the VPK so our
//! override files sit in the same search path as the shipped cfgs instead of
//! depending on VPK-vs-folder precedence inside `tf/custom`.
//!
//! Customisation uses mastercomfig's own extension points:
//!   * `cfg/overrides/pre_init.cfg` → `preset=high` (exec'd before comfig.cfg)
//!   * `cfg/overrides/autoexec.cfg` → `exec addons/<id>.cfg` (exec'd after the
//!     app's addons slot, before finalize)

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

use crate::db::Db;
use crate::error::AppError;
use crate::gamebanana::GameBanana;
use crate::install;
use crate::steam;

pub const RELEASE_URL: &str =
    "https://api.github.com/repos/mastercomfig/mastercomfig/releases/latest";

const CACHE_KEY: &str = "mastercomfig:release";
const CACHE_TTL_SECONDS: i64 = 900;
const ARCHIVE_ASSET: &str = "mastercomfig.zip";
const BASE_DIR: &str = "presets/mastercomfig-base";
const ADDON_PREFIX: &str = "mastercomfig-addon-";
const MAX_ARCHIVE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseAsset {
    pub name: String,
    pub size: u64,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub tag: String,
    pub published: Option<String>,
    pub url: String,
    pub assets: Vec<ReleaseAsset>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: &'static str,
    pub name: &'static str,
    pub blurb: &'static str,
}

/// The five presets mastercomfig ships as `cfg/presets/<id>.cfg`.
pub const PRESETS: [Preset; 5] = [
    Preset {
        id: "destitute",
        name: "Destitute",
        blurb: "Absolute minimum. Last resort for very old hardware; some visuals break.",
    },
    Preset {
        id: "low",
        name: "Low",
        blurb: "Low quality across the board, built for maximum frame rate.",
    },
    Preset {
        id: "medium",
        name: "Medium",
        blurb: "Balanced quality and performance for average hardware.",
    },
    Preset {
        id: "high",
        name: "High",
        blurb: "High quality with sensible performance. The usual starting point.",
    },
    Preset {
        id: "ultra",
        name: "Ultra",
        blurb: "Maximum quality for hardware with headroom to spare.",
    },
];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Addon {
    pub id: String,
    pub name: String,
    pub asset: String,
    pub size: u64,
    /// Addons in the same group write the same root files, so only one can apply.
    pub exclusive_group: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub path: String,
    pub folder: String,
    pub version: Option<String>,
    pub preset: Option<String>,
    pub addons: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub release: Release,
    pub presets: Vec<Preset>,
    pub addons: Vec<Addon>,
    pub installed: Option<Installed>,
}

pub struct InstallRequest {
    pub job_id: String,
    pub preset: String,
    pub addons: Vec<String>,
}

/// Latest release, cached briefly so opening the page doesn't burn GitHub's
/// unauthenticated quota (60 requests/hour per IP).
pub async fn release(gb: &GameBanana, db: &Db, refresh: bool) -> Result<Release, AppError> {
    if !refresh {
        if let Some(body) = db.cache_get(CACHE_KEY) {
            if let Ok(cached) = serde_json::from_str::<Release>(&body) {
                return Ok(cached);
            }
        }
    }

    let value = gb.get_json_labeled(RELEASE_URL, "GitHub").await?;
    let release = parse_release(&value)?;
    if let Ok(body) = serde_json::to_string(&release) {
        db.cache_put(CACHE_KEY, &body, CACHE_TTL_SECONDS);
    }
    Ok(release)
}

pub fn parse_release(value: &Value) -> Result<Release, AppError> {
    let tag = value
        .get("tag_name")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Other("GitHub returned a release with no tag".to_string()))?
        .to_string();

    let assets = value
        .get("assets")
        .and_then(Value::as_array)
        .map(|rows| {
            rows.iter()
                .filter_map(|row| {
                    Some(ReleaseAsset {
                        name: row.get("name")?.as_str()?.to_string(),
                        size: row.get("size").and_then(Value::as_u64).unwrap_or(0),
                        url: row.get("browser_download_url")?.as_str()?.to_string(),
                    })
                })
                .collect::<Vec<ReleaseAsset>>()
        })
        .unwrap_or_default();

    if assets.is_empty() {
        return Err(AppError::Other(format!(
            "mastercomfig {tag} has no downloadable assets"
        )));
    }

    Ok(Release {
        tag,
        published: value
            .get("published_at")
            .and_then(Value::as_str)
            .map(str::to_string),
        url: value
            .get("html_url")
            .and_then(Value::as_str)
            .unwrap_or("https://github.com/mastercomfig/mastercomfig/releases")
            .to_string(),
        assets,
    })
}

/// Addons are the `mastercomfig-addon-<id>.vpk` assets.
pub fn addons_from(release: &Release) -> Vec<Addon> {
    let mut addons: Vec<Addon> = release
        .assets
        .iter()
        .filter_map(|asset| {
            let stem = asset.name.strip_suffix(".vpk")?;
            let id = stem.strip_prefix(ADDON_PREFIX)?;
            // `override-1/2/3` all ship a root `dxsupport_override.cfg`.
            let exclusive = if id.starts_with("override-") {
                Some("base-overrides".to_string())
            } else {
                None
            };
            Some(Addon {
                id: id.to_string(),
                name: humanize(id),
                asset: asset.name.clone(),
                size: asset.size,
                exclusive_group: exclusive,
            })
        })
        .collect();
    addons.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    addons
}

fn humanize(id: &str) -> String {
    let mut out = String::new();
    for (index, word) in id.split('-').enumerate() {
        if word.is_empty() {
            continue;
        }
        if index > 0 {
            out.push(' ');
        }
        let mut chars = word.chars();
        if let Some(first) = chars.next() {
            out.extend(first.to_uppercase());
            out.push_str(chars.as_str());
        }
    }
    out
}

pub fn catalog(release: Release, custom_dir: Option<&Path>) -> Catalog {
    Catalog {
        addons: addons_from(&release),
        presets: PRESETS.to_vec(),
        installed: custom_dir.and_then(installed),
        release,
    }
}

/// Find an installed mastercomfig folder by its manifest.
pub fn installed(custom_dir: &Path) -> Option<Installed> {
    let entries = fs::read_dir(custom_dir).ok()?;
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Ok(text) = fs::read_to_string(dir.join("manifest.json")) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        if value.get("source").and_then(Value::as_str) != Some("mastercomfig") {
            continue;
        }
        return Some(Installed {
            path: steam::path_string(&dir),
            folder: dir.file_name()?.to_string_lossy().to_string(),
            version: value
                .get("version")
                .and_then(Value::as_str)
                .map(str::to_string),
            preset: value
                .get("preset")
                .and_then(Value::as_str)
                .map(str::to_string),
            addons: value
                .get("addons")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|item| item.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default(),
        });
    }
    None
}

pub async fn install(
    app: &AppHandle,
    gb: &GameBanana,
    db: &Db,
    custom_dir: &Path,
    request: InstallRequest,
) -> Result<install::InstallReport, AppError> {
    let result = run_install(app, gb, db, custom_dir, &request).await;
    if let Err(err) = &result {
        install::emit(app, &request.job_id, "error", 0, 0, Some(err.to_string()));
    }
    result
}

async fn run_install(
    app: &AppHandle,
    gb: &GameBanana,
    db: &Db,
    custom_dir: &Path,
    request: &InstallRequest,
) -> Result<install::InstallReport, AppError> {
    if !custom_dir.is_dir() {
        return Err(AppError::Other(format!(
            "tf/custom does not exist yet: {}",
            custom_dir.display()
        )));
    }

    let release = release(gb, db, false).await?;
    let preset = PRESETS
        .iter()
        .find(|preset| preset.id == request.preset)
        .ok_or_else(|| {
            AppError::InvalidInput(format!("unknown mastercomfig preset '{}'", request.preset))
        })?;
    let available = addons_from(&release);
    let mut exclusive: Option<String> = None;
    for id in &request.addons {
        let addon = available
            .iter()
            .find(|addon| &addon.id == id)
            .ok_or_else(|| AppError::InvalidInput(format!("unknown addon '{id}'")))?;
        if let Some(group) = &addon.exclusive_group {
            if exclusive.as_deref() == Some(group.as_str()) {
                return Err(AppError::InvalidInput(
                    "only one Base Overrides addon can be installed at a time".to_string(),
                ));
            }
            exclusive = Some(group.clone());
        }
    }

    let asset = release
        .assets
        .iter()
        .find(|asset| asset.name == ARCHIVE_ASSET)
        .ok_or_else(|| {
            AppError::Other(format!(
                "mastercomfig {} does not ship {ARCHIVE_ASSET}",
                release.tag
            ))
        })?;

    let staging = std::env::temp_dir().join(format!(
        "modfortress-mastercomfig-{}",
        request.job_id.replace(|ch: char| !ch.is_ascii_alphanumeric(), "")
    ));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging)?;
    let result = build_and_place(app, gb, custom_dir, request, preset, &release, asset, &staging).await;
    let _ = fs::remove_dir_all(&staging);
    result
}

#[allow(clippy::too_many_arguments)]
async fn build_and_place(
    app: &AppHandle,
    gb: &GameBanana,
    custom_dir: &Path,
    request: &InstallRequest,
    preset: &Preset,
    release: &Release,
    asset: &ReleaseAsset,
    staging: &Path,
) -> Result<install::InstallReport, AppError> {

    let archive = staging.join(ARCHIVE_ASSET);
    install::emit(app, &request.job_id, "downloading", 0, asset.size, None);
    download(gb, &asset.url, &archive).await?;

    install::emit(app, &request.job_id, "extracting", asset.size, asset.size, None);
    let extract = staging.join("payload");
    fs::create_dir_all(&extract)?;
    install::extract_zip(&archive, &extract)?;

    let base = extract.join(BASE_DIR.replace('/', std::path::MAIN_SEPARATOR_STR));
    if !base.is_dir() {
        return Err(AppError::Other(format!(
            "mastercomfig.zip did not contain {BASE_DIR}"
        )));
    }

    // Addons merge their cfg/scripts trees into the base tree.
    for id in &request.addons {
        let addon_dir = extract.join("addons").join(format!("{ADDON_PREFIX}{id}"));
        if addon_dir.is_dir() {
            install::copy_dir_all(&addon_dir, &base)?;
        }
    }

    write_overrides(&base, preset.id, &request.addons)?;

    install::emit(app, &request.job_id, "installing", asset.size, asset.size, None);
    let payload = install::Payload {
        root: base,
        kind: "config".to_string(),
        single_file: None,
    };
    let meta = install::InstallMeta {
        source: "mastercomfig".to_string(),
        section: "Config".to_string(),
        mod_id: 0,
        mod_name: format!("mastercomfig {}", preset.name),
        file_id: 0,
        file_name: ARCHIVE_ASSET.to_string(),
        md5: None,
        profile_url: Some(release.url.clone()),
        category_id: None,
        category_name: Some("Config".to_string()),
        thumbnail: None,
        version: Some(release.tag.clone()),
        preset: Some(preset.id.to_string()),
        addons: request.addons.clone(),
    };

    // Two copies would fight over the same cfgs, so changing preset replaces the
    // installed one and keeps its place in the load order.
    let Some(existing) = installed(custom_dir) else {
        return install::place_payload(app, &request.job_id, custom_dir, payload, meta, asset.size);
    };
    let slug = format!("mastercomfig-{}", preset.id);
    let name = match steam::split_prefix(&existing.folder) {
        Some((order, _)) => steam::padded_name(&format!("{order}_{slug}")),
        None => slug,
    };
    let (folder_name, target) =
        install::replace_payload(custom_dir, &existing.folder, &name, &payload, &meta)?;
    install::emit(app, &request.job_id, "done", asset.size, asset.size, None);
    Ok(install::InstallReport {
        folder_name,
        path: steam::path_string(&target),
        kind: payload.kind,
        bytes: asset.size,
        mod_id: 0,
        mod_name: meta.mod_name,
    })
}

/// Write the files that select the preset and enable addons.
fn write_overrides(base: &Path, preset: &str, addons: &[String]) -> Result<(), AppError> {
    let overrides = base.join("cfg").join("overrides");
    fs::create_dir_all(&overrides)?;

    let pre_init = format!(
        "// Written by ModFortress — changing this folder by hand is fine.\npreset={preset}\n"
    );
    fs::write(overrides.join("pre_init.cfg"), pre_init)?;

    let mut autoexec = String::from("// Written by ModFortress — enabled addons.\n");
    for id in addons {
        if base.join("cfg").join("addons").join(format!("{id}.cfg")).is_file() {
            autoexec.push_str(&format!("exec addons/{id}.cfg\n"));
        }
    }
    fs::write(overrides.join("autoexec.cfg"), autoexec)?;
    Ok(())
}

async fn download(gb: &GameBanana, url: &str, destination: &Path) -> Result<u64, AppError> {
    use std::io::Write as _;

    let mut response = gb.get_response(url).await?;
    let total = response.content_length().unwrap_or(0);
    if total > MAX_ARCHIVE_BYTES {
        return Err(AppError::Other(format!(
            "mastercomfig archive is unexpectedly large ({total} bytes)"
        )));
    }

    let mut file = fs::File::create(destination)?;
    let mut written: u64 = 0;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| AppError::Network(err.to_string()))?
    {
        written += chunk.len() as u64;
        if written > MAX_ARCHIVE_BYTES {
            return Err(AppError::Other("mastercomfig archive exceeded the size limit".into()));
        }
        file.write_all(&chunk)?;
    }
    file.flush()?;
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_release() -> Value {
        serde_json::json!({
            "tag_name": "9.100.1",
            "published_at": "2026-04-07T01:13:07Z",
            "html_url": "https://github.com/mastercomfig/mastercomfig/releases/tag/9.100.1",
            "assets": [
                {"name": "mastercomfig.zip", "size": 70925, "browser_download_url": "https://example.invalid/mastercomfig.zip"},
                {"name": "mastercomfig-base.vpk", "size": 120273, "browser_download_url": "https://example.invalid/base.vpk"},
                {"name": "mastercomfig-addon-no-soundscapes.vpk", "size": 268, "browser_download_url": "https://example.invalid/a1.vpk"},
                {"name": "mastercomfig-addon-override-2.vpk", "size": 2381, "browser_download_url": "https://example.invalid/a2.vpk"},
                {"name": "autoexec.cfg", "size": 63017, "browser_download_url": "https://example.invalid/autoexec.cfg"}
            ]
        })
    }

    #[test]
    fn parses_a_github_release() {
        let release = parse_release(&sample_release()).unwrap();
        assert_eq!(release.tag, "9.100.1");
        assert_eq!(release.assets.len(), 5);
        assert_eq!(release.assets[0].name, "mastercomfig.zip");
        assert_eq!(release.assets[0].size, 70_925);
    }

    #[test]
    fn rejects_a_release_without_assets() {
        let value = serde_json::json!({"tag_name": "1.0", "assets": []});
        assert!(parse_release(&value).is_err());
    }

    #[test]
    fn finds_addons_and_marks_the_exclusive_group() {
        let addons = addons_from(&parse_release(&sample_release()).unwrap());
        let ids: Vec<&str> = addons.iter().map(|addon| addon.id.as_str()).collect();
        assert_eq!(ids, vec!["no-soundscapes", "override-2"]);

        let soundscapes = &addons[0];
        assert_eq!(soundscapes.name, "No Soundscapes");
        assert_eq!(soundscapes.asset, "mastercomfig-addon-no-soundscapes.vpk");
        assert_eq!(soundscapes.exclusive_group, None);

        assert_eq!(addons[1].exclusive_group.as_deref(), Some("base-overrides"));
    }

    #[test]
    fn writes_the_preset_and_addon_overrides() {
        let root = std::env::temp_dir().join(format!("mf-mc-overrides-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("cfg").join("addons")).unwrap();
        fs::write(root.join("cfg").join("addons").join("lowmem.cfg"), b"// x").unwrap();

        write_overrides(
            &root,
            "high",
            &["lowmem".to_string(), "no-cfg-here".to_string()],
        )
        .unwrap();

        let pre_init = fs::read_to_string(root.join("cfg/overrides/pre_init.cfg")).unwrap();
        assert!(pre_init.contains("preset=high"));

        let autoexec = fs::read_to_string(root.join("cfg/overrides/autoexec.cfg")).unwrap();
        // Only addons that actually shipped a cfg are exec'd.
        assert!(autoexec.contains("exec addons/lowmem.cfg"));
        assert!(!autoexec.contains("no-cfg-here"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    #[ignore = "hits the live GitHub API"]
    fn fetches_the_live_release() {
        let gb = GameBanana::new(None).unwrap();
        let db_path = std::env::temp_dir().join(format!("mf-mc-live-{}.db", std::process::id()));
        let db = Db::open(&db_path).unwrap();

        let fetched = tauri::async_runtime::block_on(release(&gb, &db, true)).unwrap();
        assert!(!fetched.tag.is_empty(), "release tag");
        assert!(
            fetched.assets.iter().any(|asset| asset.name == ARCHIVE_ASSET),
            "release ships {ARCHIVE_ASSET}"
        );
        assert!(
            addons_from(&fetched).len() >= 5,
            "expected the addon assets, got {:?}",
            addons_from(&fetched)
        );

        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn detects_an_installed_config_from_its_manifest() {
        let root = std::env::temp_dir().join(format!("mf-mc-installed-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let custom = root.join("custom");
        let dir = custom.join("10_mastercomfig-high");
        fs::create_dir_all(dir.join("cfg")).unwrap();
        fs::write(dir.join("cfg/autoexec.cfg"), b"x").unwrap();
        fs::write(
            dir.join("manifest.json"),
            serde_json::json!({
                "schema": 1,
                "source": "mastercomfig",
                "version": "9.100.1",
                "preset": "high",
                "addons": ["lowmem"]
            })
            .to_string(),
        )
        .unwrap();

        let found = installed(&custom).expect("installed mastercomfig");
        assert_eq!(found.folder, "10_mastercomfig-high");
        assert_eq!(found.version.as_deref(), Some("9.100.1"));
        assert_eq!(found.preset.as_deref(), Some("high"));
        assert_eq!(found.addons, vec!["lowmem".to_string()]);

        let _ = fs::remove_dir_all(&root);
    }
}
