use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Manual TF2 install path (the folder containing `tf/`), if the user set one.
    pub tf2_path: Option<String>,
    /// Show NSFW-flagged submissions at all (blurred when `blur_nsfw`).
    pub show_nsfw: bool,
    pub blur_nsfw: bool,
    pub proxy: Option<String>,
    pub default_sort: String,
    pub default_section: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            tf2_path: None,
            show_nsfw: false,
            blur_nsfw: true,
            proxy: None,
            default_sort: "Generic_MostLiked".to_string(),
            default_section: "Mod".to_string(),
        }
    }
}

impl Settings {
    fn file_path(dir: &Path) -> PathBuf {
        dir.join("settings.json")
    }

    pub fn load(dir: &Path) -> Self {
        let path = Self::file_path(dir);
        let Ok(text) = std::fs::read_to_string(&path) else {
            return Self::default();
        };
        serde_json::from_str(&text).unwrap_or_default()
    }

    pub fn save(&self, dir: &Path) -> Result<(), AppError> {
        std::fs::create_dir_all(dir)?;
        let path = Self::file_path(dir);
        let body = serde_json::to_string_pretty(self)
            .map_err(|err| AppError::Other(format!("could not serialize settings: {err}")))?;
        std::fs::write(&path, body)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_through_disk() {
        let dir = std::env::temp_dir().join(format!("mf-settings-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let mut settings = Settings::default();
        settings.tf2_path = Some("D:/Games/Team Fortress 2".to_string());
        settings.show_nsfw = true;
        settings.save(&dir).unwrap();

        let loaded = Settings::load(&dir);
        assert_eq!(loaded.tf2_path.as_deref(), Some("D:/Games/Team Fortress 2"));
        assert!(loaded.show_nsfw);
        assert_eq!(loaded.default_sort, "Generic_MostLiked");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_file_yields_defaults() {
        let dir = std::env::temp_dir().join("mf-settings-missing");
        let settings = Settings::load(&dir);
        assert_eq!(settings.default_section, "Mod");
        assert!(!settings.show_nsfw);
    }
}
