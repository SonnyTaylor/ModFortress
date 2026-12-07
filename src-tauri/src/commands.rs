//! Tauri commands: the entire IPC surface of the app.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, State};

use crate::deeplink;
use crate::error::AppError;
use crate::gamebanana;
use crate::install::{self, InstallReport};
use crate::mastercomfig;
use crate::models::{self, BrowsePage, CategoryNode, ModDetail, SearchPage, SectionInfo};
use crate::profiles;
use crate::scheme;
use crate::settings::Settings;
use crate::steam::{self, InstalledEntry, Tf2State};
use crate::updates;
use crate::AppState;

const STEAM_LAUNCH_URL: &str = "steam://rungameid/440";

const BROWSE_TTL_SECONDS: i64 = 300;
const SEARCH_TTL_SECONDS: i64 = 300;
const DETAIL_TTL_SECONDS: i64 = 3600;
const CATEGORY_TTL_SECONDS: i64 = 86_400;
const SECTION_TTL_SECONDS: i64 = 86_400;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatus {
    pub version: String,
    pub data_dir: String,
    pub db_path: String,
    pub tf2: Tf2State,
}

#[tauri::command]
pub async fn app_status(state: State<'_, AppState>) -> Result<AppStatus, AppError> {
    let settings = state.settings.read().unwrap().clone();
    Ok(AppStatus {
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: steam::path_string(&state.data_dir),
        db_path: steam::path_string(&state.db_path),
        tf2: Tf2State::detect(settings.tf2_path.as_deref()),
    })
}

#[tauri::command]
pub async fn detect_tf2(state: State<'_, AppState>) -> Result<Tf2State, AppError> {
    let settings = state.settings.read().unwrap().clone();
    Ok(Tf2State::detect(settings.tf2_path.as_deref()))
}

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<Settings, AppError> {
    Ok(state.settings.read().unwrap().clone())
}

#[tauri::command]
pub async fn save_settings(
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, AppError> {
    let proxy_changed = settings.proxy != state.gb.proxy();
    if proxy_changed {
        state.gb.set_proxy(settings.proxy.clone())?;
    }
    settings.save(&state.data_dir)?;
    *state.settings.write().unwrap() = settings.clone();
    Ok(settings)
}

#[tauri::command]
pub async fn scan_custom(state: State<'_, AppState>) -> Result<Vec<InstalledEntry>, AppError> {
    let settings = state.settings.read().unwrap().clone();
    let tf2 = Tf2State::detect(settings.tf2_path.as_deref());

    let mut entries = Vec::new();
    if let Some(custom_path) = tf2.custom_path.as_deref() {
        entries.extend(
            steam::scan_custom(Path::new(custom_path))
                .map_err(|err| AppError::Io(format!("could not read {custom_path}: {err}")))?,
        );
    }
    let stash = state.data_dir.join("stash");
    entries.extend(
        steam::scan_stash(&stash)
            .map_err(|err| AppError::Io(format!("could not read the stash: {err}")))?,
    );

    entries.sort_by(|a, b| {
        b.enabled
            .cmp(&a.enabled)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });

    // Keep the per-mod file index fresh and attach conflict counts.
    let enabled_paths: Vec<String> = entries
        .iter()
        .filter(|entry| entry.enabled)
        .map(|entry| entry.path.clone())
        .collect();
    for entry in entries.iter().filter(|entry| entry.enabled) {
        let signature = steam::mod_signature(entry);
        if state.db.index_signature(&entry.path).as_deref() != Some(signature.as_str()) {
            let files = steam::list_mod_files(entry);
            state.db.replace_mod_files(&entry.path, &signature, &files)?;
        }
    }
    state.db.prune_mod_index(&enabled_paths)?;

    let mut conflict_counts: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();
    for group in state.db.conflict_groups() {
        for path in &group.mods {
            *conflict_counts.entry(path.clone()).or_default() += 1;
        }
    }
    for entry in &mut entries {
        entry.conflict_count = conflict_counts.get(&entry.path).copied().unwrap_or(0);
    }

    Ok(entries)
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictGroupView {
    pub file: String,
    pub mods: Vec<String>,
    pub winner: Option<String>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictReport {
    pub groups: Vec<ConflictGroupView>,
    pub total_files: usize,
}

#[tauri::command]
pub async fn mod_conflicts(state: State<'_, AppState>) -> Result<ConflictReport, AppError> {
    let groups = state
        .db
        .conflict_groups()
        .into_iter()
        .map(|group| {
            let winner = group.mods.iter().min_by_key(|path| order_key(path)).cloned();
            ConflictGroupView {
                file: group.file,
                mods: group.mods,
                winner,
            }
        })
        .collect::<Vec<_>>();
    let total_files = groups.len();
    Ok(ConflictReport {
        groups,
        total_files,
    })
}

#[tauri::command]
pub async fn set_mod_order(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<String>, AppError> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let custom = current_custom(&state)?;
    let custom_canonical = std::fs::canonicalize(&custom)?;

    let mut ordered: Vec<PathBuf> = Vec::new();
    for raw in &paths {
        let canonical = std::fs::canonicalize(PathBuf::from(raw))
            .map_err(|_| AppError::NotFound(format!("{raw} no longer exists")))?;
        if !canonical.starts_with(&custom_canonical) || canonical == custom_canonical {
            return Err(AppError::InvalidInput(
                "refusing to reorder a path outside tf/custom".to_string(),
            ));
        }
        ordered.push(canonical);
    }

    install::apply_order(&custom_canonical, &ordered)
}

#[tauri::command]
pub async fn list_profiles(state: State<'_, AppState>) -> Result<Vec<profiles::Profile>, AppError> {
    Ok(profiles::load(&state.data_dir).profiles)
}

#[tauri::command]
pub async fn save_profile(
    state: State<'_, AppState>,
    name: String,
) -> Result<profiles::Profile, AppError> {
    let custom = current_custom(&state)?;
    let stash = state.data_dir.join("stash");
    profiles::save_current(&state.data_dir, &name, &custom, &stash)
}

#[tauri::command]
pub async fn apply_profile(
    state: State<'_, AppState>,
    id: String,
) -> Result<profiles::ApplyReport, AppError> {
    let custom = current_custom(&state)?;
    let stash = state.data_dir.join("stash");
    profiles::apply(&state.data_dir, &id, &custom, &stash)
}

#[tauri::command]
pub async fn delete_profile(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    profiles::delete(&state.data_dir, &id)
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchResult {
    pub vanilla: bool,
    pub stashed: usize,
}

#[tauri::command]
pub async fn launch_game(
    app: AppHandle,
    state: State<'_, AppState>,
    vanilla: bool,
) -> Result<LaunchResult, AppError> {
    if vanilla {
        if crate::vanilla::read_marker(&state.data_dir).is_some() {
            return Err(AppError::Other(
                "a vanilla launch is already pending — restore your mods first".to_string(),
            ));
        }
        // `tf/custom` is only scanned when the game boots, so stashing while it
        // runs would leave the session unchanged and the stash immediately stuck.
        if crate::vanilla::game_running() {
            return Err(AppError::Other(
                "close Team Fortress 2 first — custom folders are only read when it starts".to_string(),
            ));
        }

        let custom = current_custom(&state)?;
        let marker = crate::vanilla::stash_all(&state.data_dir, Path::new(&custom))?;
        let stashed = marker.folders.len();

        open::that(STEAM_LAUNCH_URL)
            .map_err(|err| AppError::Other(format!("could not ask Steam to launch TF2: {err}")))?;

        // Armed before the game appears: the restore fires when it exits.
        crate::vanilla::watch_until_exit(
            app.clone(),
            state.data_dir.clone(),
            PathBuf::from(&custom),
        );

        return Ok(LaunchResult {
            vanilla: true,
            stashed,
        });
    }

    open::that(STEAM_LAUNCH_URL)
        .map_err(|err| AppError::Other(format!("could not ask Steam to launch TF2: {err}")))?;
    Ok(LaunchResult {
        vanilla: false,
        stashed: 0,
    })
}

#[tauri::command]
pub async fn vanilla_status(
    state: State<'_, AppState>,
) -> Result<crate::vanilla::VanillaStatus, AppError> {
    Ok(crate::vanilla::status(&state.data_dir))
}

#[tauri::command]
pub async fn restore_vanilla(state: State<'_, AppState>) -> Result<usize, AppError> {
    let custom = current_custom(&state)?;
    Ok(crate::vanilla::restore_all(&state.data_dir, Path::new(&custom))?.restored)
}


fn order_key(path: &str) -> (u32, String) {
    let name = std::path::Path::new(path)
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    let (prefix, rest) = name.split_once('_').unwrap_or(("", name.as_str()));
    (
        prefix.parse::<u32>().unwrap_or(u32::MAX),
        rest.to_ascii_lowercase(),
    )
}

fn current_custom(state: &AppState) -> Result<PathBuf, AppError> {
    let settings = state.settings.read().unwrap().clone();
    Tf2State::detect(settings.tf2_path.as_deref())
        .custom_path
        .map(PathBuf::from)
        .ok_or_else(|| {
            AppError::Other(
                "Team Fortress 2 was not found — set the game path in Settings first".to_string(),
            )
        })
}

#[tauri::command]
pub async fn install_mod(
    app: AppHandle,
    state: State<'_, AppState>,
    job_id: String,
    section: String,
    mod_id: i64,
    file_id: i64,
) -> Result<InstallReport, AppError> {
    let custom = current_custom(&state)?;
    install::install(
        &app,
        &state.gb,
        &custom,
        install::InstallRequest {
            job_id,
            section,
            mod_id,
            file_id,
        },
    )
    .await
}

#[tauri::command]
pub fn import_local_archive(
    app: AppHandle,
    state: State<'_, AppState>,
    job_id: String,
    path: String,
) -> Result<InstallReport, AppError> {
    let custom = current_custom(&state)?;
    install::import_archive(&app, &custom, &job_id, Path::new(&path))
}

/// Take every queued one-click link. Draining is deliberate — the sheet shows
/// each link exactly once.
#[tauri::command]
pub async fn mastercomfig_catalog(
    state: State<'_, AppState>,
    refresh: Option<bool>,
) -> Result<mastercomfig::Catalog, AppError> {
    let settings = state.settings.read().unwrap().clone();
    let tf2 = Tf2State::detect(settings.tf2_path.as_deref());
    let release =
        mastercomfig::release(&state.gb, &state.db, refresh.unwrap_or(false)).await?;
    Ok(mastercomfig::catalog(
        release,
        tf2.custom_path.as_deref().map(Path::new),
    ))
}

#[tauri::command]
pub async fn install_mastercomfig(
    app: AppHandle,
    state: State<'_, AppState>,
    job_id: String,
    preset: String,
    addons: Vec<String>,
) -> Result<InstallReport, AppError> {
    let custom = current_custom(&state)?;
    mastercomfig::install(
        &app,
        &state.gb,
        &state.db,
        &custom,
        mastercomfig::InstallRequest {
            job_id,
            preset,
            addons,
        },
    )
    .await
}

#[tauri::command]
pub fn take_pending_deep_links(app: AppHandle) -> Vec<deeplink::DeepLink> {
    deeplink::take(&app)
}

#[tauri::command]
pub fn scheme_status() -> scheme::SchemeStatus {
    scheme::status()
}

/// Turn the `modfortress://` handler on or off. Registering points the scheme at
/// this executable, so it must be re-run after the app moves on disk.
#[tauri::command]
pub fn set_scheme_registered(enabled: bool) -> Result<scheme::SchemeStatus, AppError> {
    if enabled {
        let exe = std::env::current_exe()
            .map_err(|err| AppError::Other(format!("could not locate the executable: {err}")))?;
        scheme::register(&exe)
            .map_err(|err| AppError::Other(format!("could not register the scheme: {err}")))?;
    } else {
        scheme::unregister()
            .map_err(|err| AppError::Other(format!("could not remove the scheme: {err}")))?;
    }
    Ok(scheme::status())
}

#[tauri::command]
pub async fn set_mod_enabled(
    state: State<'_, AppState>,
    path: String,
    enabled: bool,
) -> Result<String, AppError> {
    let custom = current_custom(&state)?;
    let stash = state.data_dir.join("stash");
    std::fs::create_dir_all(&stash)?;

    let source = PathBuf::from(&path);
    let source_canonical = std::fs::canonicalize(&source)
        .map_err(|_| AppError::NotFound(format!("{path} no longer exists")))?;
    let custom_canonical = std::fs::canonicalize(&custom)?;
    let stash_canonical = std::fs::canonicalize(&stash)?;

    let inside_custom = source_canonical.starts_with(&custom_canonical);
    let inside_stash = source_canonical.starts_with(&stash_canonical);
    if !inside_custom && !inside_stash {
        return Err(AppError::InvalidInput(
            "refusing to move a path outside tf/custom".to_string(),
        ));
    }
    if (inside_custom && enabled) || (inside_stash && !enabled) {
        return Ok(steam::path_string(&source_canonical));
    }

    let name = source_canonical
        .file_name()
        .ok_or_else(|| AppError::InvalidInput("invalid mod path".to_string()))?
        .to_os_string();
    let target = if enabled {
        custom_canonical.join(&name)
    } else {
        stash_canonical.join(&name)
    };
    if target.exists() {
        return Err(AppError::Other(
            "a mod with that folder name already exists in the target location".to_string(),
        ));
    }

    install::move_entry(&source_canonical, &target)?;
    Ok(steam::path_string(steam::tidy_path(&target)))
}

#[tauri::command]
pub async fn uninstall_mod(state: State<'_, AppState>, path: String) -> Result<(), AppError> {
    let custom = current_custom(&state)?;
    let stash = state.data_dir.join("stash");

    let source = PathBuf::from(&path);
    let source_canonical = std::fs::canonicalize(&source)
        .map_err(|_| AppError::NotFound(format!("{path} no longer exists")))?;
    let custom_canonical = std::fs::canonicalize(&custom).ok();
    let stash_canonical = std::fs::canonicalize(&stash).ok();

    let allowed = [custom_canonical, stash_canonical]
        .into_iter()
        .flatten()
        .any(|root| source_canonical.starts_with(&root) && source_canonical != root);
    if !allowed {
        return Err(AppError::InvalidInput(
            "refusing to delete a path outside tf/custom".to_string(),
        ));
    }

    if source_canonical.is_dir() {
        std::fs::remove_dir_all(&source_canonical)?;
    } else {
        std::fs::remove_file(&source_canonical)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browse(
    state: State<'_, AppState>,
    section: String,
    page: u32,
    sort: String,
    category_id: Option<i64>,
) -> Result<BrowsePage, AppError> {
    let page = page.max(1);
    let sort = normalize_sort(&sort);
    let key = format!("browse:v1:{section}:{page}:{sort}:{category_id:?}");

    if let Some(body) = state.db.cache_get(&key) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&body) {
            let mut result = models::parse_browse(&value, &section, page);
            result.sort = sort;
            result.category_id = category_id;
            return Ok(result);
        }
    }

    let url = gamebanana::browse_url(&section, page, &sort, category_id)?;
    let value = state.gb.get_json(&url).await?;
    state.db.cache_put(&key, &value.to_string(), BROWSE_TTL_SECONDS);

    let mut result = models::parse_browse(&value, &section, page);
    result.sort = sort;
    result.category_id = category_id;
    Ok(result)
}

#[tauri::command]
pub async fn search(
    state: State<'_, AppState>,
    query: String,
    section: Option<String>,
    page: u32,
) -> Result<SearchPage, AppError> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Err(AppError::InvalidInput("search query cannot be empty".into()));
    }
    let page = page.max(1);
    let section = section.filter(|value| !value.trim().is_empty());
    let key = format!("search:v1:{query}:{section:?}:{page}");

    if let Some(body) = state.db.cache_get(&key) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&body) {
            let mut result = models::parse_search(&value, &query, page);
            result.section = section;
            return Ok(result);
        }
    }

    let url = gamebanana::search_url(&query, section.as_deref(), page)?;
    let value = state.gb.get_json(&url).await?;
    state.db.cache_put(&key, &value.to_string(), SEARCH_TTL_SECONDS);

    let mut result = models::parse_search(&value, &query, page);
    result.section = section;
    Ok(result)
}

/// Mod detail behind the on-disk cache — shared by the detail view and the
/// update sweep so both benefit from the same hourly cache.
async fn cached_detail(
    state: &AppState,
    section: &str,
    id: i64,
) -> Result<ModDetail, AppError> {
    if id <= 0 {
        return Err(AppError::InvalidInput("invalid mod id".into()));
    }
    let key = format!("detail:v1:{section}:{id}");

    if let Some(body) = state.db.cache_get(&key) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&body) {
            if let Some(detail) = models::parse_detail(&value, section, id) {
                return Ok(detail);
            }
        }
    }

    let url = gamebanana::detail_url(section, id)?;
    let value = state.gb.get_json(&url).await?;
    state.db.cache_put(&key, &value.to_string(), DETAIL_TTL_SECONDS);

    models::parse_detail(&value, section, id)
        .ok_or_else(|| AppError::NotFound(format!("mod {id} could not be parsed")))
}

#[tauri::command]
pub async fn mod_detail(
    state: State<'_, AppState>,
    section: String,
    id: i64,
) -> Result<ModDetail, AppError> {
    cached_detail(&state, &section, id).await
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledUpdate {
    pub path: String,
    pub folder_name: String,
    pub section: String,
    pub mod_id: i64,
    pub mod_name: String,
    pub installed_file_id: i64,
    pub update: updates::Candidate,
}

/// Sweep every managed mod and report the ones whose upload changed.
///
/// One detail request per mod, served from the hourly cache when the user has
/// already looked at the mod. A mod that fails to load is skipped rather than
/// failing the whole sweep.
#[tauri::command]
pub async fn check_updates(
    state: State<'_, AppState>,
) -> Result<Vec<InstalledUpdate>, AppError> {
    let custom = current_custom(&state)?;
    let mut found = Vec::new();

    for item in updates::managed_mods(Path::new(&custom)) {
        let Ok(detail) = cached_detail(&state, &item.section, item.mod_id).await else {
            continue;
        };
        if let Some(candidate) = updates::check(item.file_id, item.md5.as_deref(), &detail.files) {
            found.push(InstalledUpdate {
                path: item.path,
                folder_name: item.folder,
                section: item.section,
                mod_id: item.mod_id,
                mod_name: detail.summary.name,
                installed_file_id: item.file_id,
                update: candidate,
            });
        }
    }

    Ok(found)
}

#[tauri::command]
pub async fn update_mod(
    app: AppHandle,
    state: State<'_, AppState>,
    job_id: String,
    path: String,
    file_id: i64,
) -> Result<InstallReport, AppError> {
    let custom = current_custom(&state)?;
    let item = updates::read_manifest_at(Path::new(&path))?;

    install::update(
        &app,
        &state.gb,
        Path::new(&custom),
        install::UpdateRequest {
            job_id,
            section: item.section,
            mod_id: item.mod_id,
            file_id,
            folder_name: item.folder,
        },
    )
    .await
}

#[tauri::command]
pub async fn category_tree(
    state: State<'_, AppState>,
    section: String,
) -> Result<Vec<CategoryNode>, AppError> {
    let url = gamebanana::category_tree_url(&section)?;

    if let Some(body) = state.db.category_tree_get(&section, CATEGORY_TTL_SECONDS) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&body) {
            return Ok(models::parse_categories(&value));
        }
    }

    let value = match state.gb.get_json(&url).await {
        Ok(value) => value,
        // Sections without a category tree simply have no entries.
        Err(AppError::GameBanana { code, .. }) if code == "NO_SUCH_ROUTE" => {
            return Ok(Vec::new())
        }
        Err(err) => return Err(err),
    };

    state
        .db
        .category_tree_put(&section, &value.to_string());
    Ok(models::parse_categories(&value))
}

#[tauri::command]
pub async fn sections(state: State<'_, AppState>) -> Result<Vec<SectionInfo>, AppError> {
    let url = format!("{}/Game/{}/CategoryTree", gamebanana::API_BASE, gamebanana::TF2_GAME_ID);
    let key = "sections:v1";

    if let Some(body) = state.db.cache_get(key) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&body) {
            return Ok(models::parse_sections(&value));
        }
    }

    let value = state.gb.get_json(&url).await?;
    state.db.cache_put(key, &value.to_string(), SECTION_TTL_SECONDS);
    Ok(models::parse_sections(&value))
}

#[tauri::command]
pub async fn clear_cache(state: State<'_, AppState>) -> Result<(), AppError> {
    state.db.cache_clear();
    Ok(())
}

fn normalize_sort(sort: &str) -> String {
    const ALLOWED: [&str; 6] = [
        "Generic_Newest",
        "Generic_LatestUpdated",
        "Generic_MostDownloaded",
        "Generic_MostLiked",
        "Generic_MostViewed",
        "Generic_MostCommented",
    ];
    let requested = sort.trim();
    if ALLOWED.contains(&requested) {
        requested.to_string()
    } else {
        // Browse defaults to the community's favourites rather than newest.
        "Generic_MostLiked".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::normalize_sort;

    #[test]
    fn keeps_known_sorts_and_falls_back() {
        assert_eq!(normalize_sort("Generic_LatestUpdated"), "Generic_LatestUpdated");
        assert_eq!(normalize_sort("Generic_Popular"), "Generic_MostLiked");
        assert_eq!(normalize_sort(""), "Generic_MostLiked");
    }
}
