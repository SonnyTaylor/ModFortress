//! `modfortress://` URL-scheme registration.
//!
//! `tauri-plugin-deep-link` would normally own this, but it writes to platform
//! locations this app can own directly:
//!
//! - **Windows** — `HKCU\Software\Classes\modfortress`, which unlike `HKLM` needs
//!   no elevation.
//! - **Linux** — a desktop entry carrying `MimeType=x-scheme-handler/modfortress`
//!   in `$XDG_DATA_HOME/applications`, associated with `xdg-mime`. User-level, so
//!   it works for a `.deb`, an AppImage and a bare `cargo run` alike.
//! - **macOS** — needs `CFBundleURLTypes` in the bundle's `Info.plist`, which is
//!   not declared yet; registration is a no-op there.
//!
//! Registering is what makes GameBanana's one-click button able to launch us.

use std::path::Path;

use serde::Serialize;

use crate::deeplink::SCHEME;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemeStatus {
    pub registered: bool,
    /// The exact command the OS will run, so Settings can show what was registered.
    pub command: Option<String>,
}

impl SchemeStatus {
    fn unregistered() -> Self {
        Self {
            registered: false,
            command: None,
        }
    }
}

/// The values written under `shell\open\command` and `DefaultIcon` (Windows).
///
/// Pure so the formatting (quoting an exe path with spaces is easy to get wrong)
/// is unit tested.
#[cfg(windows)]
pub fn registration_values(exe: &Path) -> (String, String) {
    let exe = exe.display().to_string();
    (format!("\"{exe}\",0"), format!("\"{exe}\" \"%1\""))
}

/// Quote one argument for a desktop entry's `Exec=` key.
///
/// The Desktop Entry spec reserves `"`, `` ` ``, `$` and `\` inside a quoted
/// argument; everything else (including spaces) passes through verbatim.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn exec_quote(arg: &str) -> String {
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    for ch in arg.chars() {
        if matches!(ch, '"' | '`' | '$' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out.push('"');
    out
}

/// A `[Desktop Entry]` that claims `modfortress://` for `exe`.
///
/// `NoDisplay=true` keeps it out of the application menu: this is a handler, not
/// something a user launches. `%u` is how the desktop passes the URL in.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn desktop_entry(exe: &Path, icon: Option<&Path>) -> String {
    let icon = icon
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|| SCHEME.to_string());

    format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Name=ModFortress\n\
         GenericName=Team Fortress 2 mod manager\n\
         Comment=Install Team Fortress 2 mods from a {SCHEME}:// link\n\
         Exec={} %u\n\
         Icon={icon}\n\
         Terminal=false\n\
         NoDisplay=true\n\
         Categories=Utility;\n\
         MimeType=x-scheme-handler/{SCHEME};\n\
         StartupNotify=false\n",
        exec_quote(&exe.to_string_lossy()),
    )
}

#[cfg(windows)]
mod imp {
    use super::*;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;

    fn scheme_key() -> String {
        format!(r"Software\Classes\{SCHEME}")
    }

    pub fn status() -> SchemeStatus {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let Ok(key) = hkcu.open_subkey_with_flags(scheme_key(), KEY_READ) else {
            return SchemeStatus::unregistered();
        };
        let command = key
            .open_subkey_with_flags(r"shell\open\command", KEY_READ)
            .and_then(|command| command.get_value::<String, _>(""))
            .ok()
            .filter(|value| !value.trim().is_empty());

        SchemeStatus {
            registered: command.is_some(),
            command,
        }
    }

    pub fn register(exe: &Path) -> std::io::Result<()> {
        let (icon, command) = registration_values(exe);
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu.create_subkey(scheme_key())?;
        key.set_value(
            "",
            &"URL:ModFortress one-click installer".to_string(),
        )?;
        // The empty "URL Protocol" value is what tells Windows this is a handler
        // rather than a file type association.
        key.set_value("URL Protocol", &String::new())?;
        key.create_subkey("DefaultIcon")?.0.set_value("", &icon)?;
        key.create_subkey(r"shell\open\command")?
            .0
            .set_value("", &command)?;
        Ok(())
    }

    pub fn unregister() -> std::io::Result<()> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        match hkcu.delete_subkey_all(scheme_key()) {
            Ok(()) => Ok(()),
            // Nothing registered is the desired end state anyway.
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err),
        }
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;

    const DESKTOP_FILE: &str = "modfortress-url-handler.desktop";

    fn data_home() -> Option<PathBuf> {
        // Per the XDG spec `XDG_DATA_HOME` must be absolute; ignore junk values
        // rather than writing a desktop entry somewhere the desktop never looks.
        if let Some(base) = std::env::var_os("XDG_DATA_HOME") {
            let base = PathBuf::from(base);
            if base.is_absolute() {
                return Some(base);
            }
        }
        std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share"))
    }

    fn desktop_path() -> Option<PathBuf> {
        data_home().map(|base| base.join("applications").join(DESKTOP_FILE))
    }

    /// What Linux should actually launch.
    ///
    /// Inside an AppImage `current_exe()` points into a per-run squashfs mount, so
    /// a desktop entry built from it would go stale the moment the app restarts.
    /// `$APPIMAGE` is the stable on-disk path.
    fn launch_target(exe: &Path) -> PathBuf {
        std::env::var_os("APPIMAGE")
            .map(PathBuf::from)
            .filter(|path| path.is_file())
            .unwrap_or_else(|| exe.to_path_buf())
    }

    /// The bundled icon next to the executable, when there is one.
    fn icon_path(exe: &Path) -> Option<PathBuf> {
        let dir = launch_target(exe).parent()?.to_path_buf();
        ["icon.png", "128x128.png"]
            .iter()
            .map(|name| dir.join(name))
            .find(|path| path.is_file())
    }

    fn mime_default() -> Option<String> {
        let output = Command::new("xdg-mime")
            .args(["query", "default", &format!("x-scheme-handler/{SCHEME}")])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        (!text.is_empty()).then_some(text)
    }

    pub fn status() -> SchemeStatus {
        let Some(path) = desktop_path() else {
            return SchemeStatus::unregistered();
        };
        let Ok(text) = fs::read_to_string(&path) else {
            return SchemeStatus::unregistered();
        };
        let command = text
            .lines()
            .find_map(|line| line.strip_prefix("Exec="))
            .map(str::to_string);

        // If xdg-mime names a different handler, the desktop will not call us even
        // though our entry exists. When xdg-utils is not installed at all there is
        // nothing better to go on than the entry itself.
        let owner_is_us = match mime_default() {
            Some(owner) => owner == DESKTOP_FILE,
            None => true,
        };

        SchemeStatus {
            registered: command.is_some() && owner_is_us,
            command,
        }
    }

    pub fn register(exe: &Path) -> std::io::Result<()> {
        let target = launch_target(exe);
        let Some(path) = desktop_path() else {
            return Err(std::io::Error::other(
                "could not locate $HOME to write a desktop entry",
            ));
        };
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let icon = icon_path(exe);
        fs::write(&path, desktop_entry(&target, icon.as_deref()))?;

        // Refresh the MIME cache so the entry is visible without a logout. Missing
        // tooling here is normal on minimal desktops, so failures are ignored.
        if let Some(dir) = path.parent() {
            let _ = Command::new("update-desktop-database").arg(dir).output();
        }

        match Command::new("xdg-mime")
            .args(["default", DESKTOP_FILE, &format!("x-scheme-handler/{SCHEME}")])
            .output()
        {
            Ok(output) if output.status.success() => Ok(()),
            Ok(_) => Err(std::io::Error::other(
                "xdg-mime refused the scheme association",
            )),
            // xdg-utils missing: the desktop entry alone is what many desktops read.
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err),
        }
    }

    pub fn unregister() -> std::io::Result<()> {
        let Some(path) = desktop_path() else {
            return Ok(());
        };
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err),
        }
        if let Some(dir) = path.parent() {
            let _ = Command::new("update-desktop-database").arg(dir).output();
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;

    pub fn status() -> SchemeStatus {
        SchemeStatus::unregistered()
    }

    pub fn register(_exe: &Path) -> std::io::Result<()> {
        // macOS reads URL schemes from `CFBundleURLTypes` in the bundle plist, so a
        // runtime registration is impossible; it has to be packaged into the app.
        Ok(())
    }

    pub fn unregister() -> std::io::Result<()> {
        Ok(())
    }
}

pub use imp::{register, status, unregister};

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn quotes_the_exe_path_for_the_shell() {
        let (icon, command) = registration_values(Path::new(
            r"C:\Program Files\ModFortress\modfortress.exe",
        ));
        assert_eq!(
            command,
            "\"C:\\Program Files\\ModFortress\\modfortress.exe\" \"%1\""
        );
        assert_eq!(
            icon,
            "\"C:\\Program Files\\ModFortress\\modfortress.exe\",0"
        );
    }

    #[test]
    fn quotes_and_escapes_desktop_arguments() {
        assert_eq!(
            exec_quote("/home/me/My Apps/modfortress"),
            "\"/home/me/My Apps/modfortress\""
        );
        assert_eq!(
            exec_quote(r#"/a"b`c$d\e"#),
            "\"/a\\\"b\\`c\\$d\\\\e\""
        );
    }

    #[test]
    fn desktop_entry_claims_the_url_scheme() {
        let entry = desktop_entry(Path::new("/opt/ModFortress/modfortress"), None);
        assert!(entry.starts_with("[Desktop Entry]\n"), "{entry}");
        assert!(
            entry.contains("MimeType=x-scheme-handler/modfortress;"),
            "{entry}"
        );
        assert!(
            entry.contains("Exec=\"/opt/ModFortress/modfortress\" %u"),
            "{entry}"
        );
        // No icon shipped next to it: fall back to the theme name.
        assert!(entry.contains("Icon=modfortress\n"), "{entry}");
        assert!(entry.contains("NoDisplay=true"), "{entry}");
    }

    #[test]
    fn desktop_entry_uses_an_icon_when_one_ships_beside_the_exe() {
        let entry = desktop_entry(
            Path::new("/opt/ModFortress/modfortress"),
            Some(Path::new("/opt/ModFortress/icon.png")),
        );
        assert!(entry.contains("Icon=/opt/ModFortress/icon.png\n"), "{entry}");
    }

    /// Deliberately not in the default run: this would rewrite (and then delete)
    /// the developer's real scheme registration.
    #[cfg(not(target_os = "macos"))]
    #[test]
    #[ignore = "touches the real scheme registration"]
    fn round_trips_the_registration() {
        let exe = std::env::current_exe().unwrap();
        register(&exe).unwrap();
        let current = status();
        assert!(current.registered);
        assert!(current.command.unwrap_or_default().contains("modfortress"));
        unregister().unwrap();
        assert!(!status().registered);
    }
}
