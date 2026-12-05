mod commands;
mod db;
mod error;
mod gamebanana;
mod install;
mod models;
mod profiles;
mod settings;
mod steam;
mod util;
mod vdf;
mod vpk;

use std::path::PathBuf;
use std::sync::RwLock;

use tauri::Manager;

pub use error::AppError;

pub struct AppState {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub db: db::Db,
    pub gb: gamebanana::GameBanana,
    pub settings: RwLock<settings::Settings>,
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;

            let settings = settings::Settings::load(&data_dir);
            let db_path = data_dir.join("catalog.db");
            let db = db::Db::open(&db_path)?;
            let gb = gamebanana::GameBanana::new(settings.proxy.clone())?;

            app.manage(AppState {
                data_dir,
                db_path,
                db,
                gb,
                settings: RwLock::new(settings),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_status,
            commands::detect_tf2,
            commands::get_settings,
            commands::save_settings,
            commands::scan_custom,
            commands::install_mod,
            commands::set_mod_enabled,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running ModFortress");
}
