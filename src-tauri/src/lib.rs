mod commands;
mod db;
mod deeplink;
mod error;
mod gamebanana;
mod install;
mod mastercomfig;
mod models;
mod mount;
mod profiles;
mod scheme;
mod settings;
mod single;
mod steam;
mod updates;
mod util;
mod vanilla;
mod vdf;
mod vpk;

use std::path::PathBuf;
use std::sync::{Mutex, RwLock};

use tauri::Manager;

pub use error::AppError;

/// Must match `identifier` in `tauri.conf.json` — the single-instance handoff runs
/// before Tauri exists, so it has to locate the app data dir itself.
const APP_IDENTIFIER: &str = "com.modfortress.desktop";

pub struct AppState {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub db: db::Db,
    pub gb: gamebanana::GameBanana,
    pub settings: RwLock<settings::Settings>,
    /// One-click links waiting for the user to confirm them.
    pub pending_deep_links: Mutex<Vec<deeplink::DeepLink>>,
}

/// `MODFORTRESS_DATA_DIR` runs a separate, disposable copy of the app: its own
/// settings, stash and single-instance lock, and no `modfortress://` takeover.
fn data_dir_override() -> Option<PathBuf> {
    std::env::var_os("MODFORTRESS_DATA_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// Mirrors what Tauri resolves for `app.path().app_data_dir()`.
fn app_data_hint() -> PathBuf {
    if let Some(dir) = data_dir_override() {
        return dir;
    }
    #[cfg(windows)]
    if let Some(base) = std::env::var_os("APPDATA") {
        return PathBuf::from(base).join(APP_IDENTIFIER);
    }
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home)
            .join("Library/Application Support")
            .join(APP_IDENTIFIER);
    }
    if let Some(base) = std::env::var_os("XDG_DATA_HOME") {
        return PathBuf::from(base).join(APP_IDENTIFIER);
    }
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home)
            .join(".local/share")
            .join(APP_IDENTIFIER);
    }
    std::env::temp_dir().join(APP_IDENTIFIER)
}

pub fn run() {
    let startup_link = deeplink::from_args(std::env::args());

    // If ModFortress is already running, hand the link over and exit instead of
    // opening a second window. An empty payload is a plain "activate yourself".
    let handoff = startup_link
        .as_ref()
        .map(|link| link.raw.as_str())
        .unwrap_or_default();
    if single::forward(&app_data_hint(), handoff) {
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            let data_dir = match data_dir_override() {
                Some(dir) => dir,
                None => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&data_dir)?;

            let settings = settings::Settings::load(&data_dir);
            install::recover_interrupted(&data_dir.join("stash"));
            if let Some(custom) = steam::Tf2State::detect(settings.tf2_path.as_deref()).custom_path {
                install::recover_interrupted(std::path::Path::new(&custom));
            }
            let db_path = data_dir.join("catalog.db");
            let db = db::Db::open(&db_path)?;
            let gb = gamebanana::GameBanana::new(settings.proxy.clone())?;

            app.manage(AppState {
                data_dir: data_dir.clone(),
                db_path,
                db,
                gb,
                settings: RwLock::new(settings),
                pending_deep_links: Mutex::new(Vec::new()),
            });

            // Register `modfortress://` so GameBanana's one-click button can reach us.
            // HKCU needs no elevation; a failure here must not stop the app starting.
            if let (None, Ok(exe)) = (data_dir_override(), std::env::current_exe()) {
                if let Err(err) = scheme::register(&exe) {
                    eprintln!("could not register the modfortress:// scheme: {err}");
                }
            }

            let handle = app.handle().clone();
            if let Err(err) = single::serve(&data_dir, move |payload| {
                if payload.is_empty() {
                    deeplink::focus_main(&handle);
                } else if let Ok(link) = deeplink::parse(payload) {
                    deeplink::push(&handle, link);
                }
            }) {
                eprintln!("could not listen for a second instance: {err}");
            }
            // A vanilla launch that outlived the last app run restores itself here.
            crate::vanilla::recover_if_stranded(app.handle().clone());


            // The webview is not listening yet, so this event may be dropped — the
            // queued link is the source of truth and the frontend drains it on mount.
            if let Some(link) = startup_link {
                deeplink::push(&app.handle().clone(), link);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_status,
            commands::detect_tf2,
            commands::get_settings,
            commands::save_settings,
            commands::scan_custom,
            commands::install_mod,
            commands::import_local_archive,
            commands::set_mod_enabled,
            commands::set_active_vpks,
            commands::repair_mods,
            commands::open_folder,
            commands::uninstall_mod,
            commands::mod_conflicts,
            commands::set_mod_order,
            commands::list_profiles,
            commands::save_profile,
            commands::apply_profile,
            commands::delete_profile,
            commands::launch_game,
            commands::vanilla_status,
            commands::restore_vanilla,
            commands::browse,
            commands::search,
            commands::mod_detail,
            commands::category_tree,
            commands::sections,
            commands::clear_cache,
            commands::take_pending_deep_links,
            commands::scheme_status,
            commands::mastercomfig_catalog,
            commands::install_mastercomfig,
            commands::check_updates,
            commands::update_mod,
            commands::set_scheme_registered,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ModFortress");
}
