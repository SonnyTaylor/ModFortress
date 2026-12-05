//! Windows URL-scheme registration for `modfortress://`.
//!
//! `tauri-plugin-deep-link` would normally own this. It couldn't be fetched on this
//! machine, so registration is done directly under `HKCU\Software\Classes`, which —
//! unlike `HKLM` — needs no elevation. Registering here is what makes GameBanana's
//! one-click button able to launch us.

use std::path::Path;

use serde::Serialize;

use crate::deeplink::SCHEME;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemeStatus {
    pub registered: bool,
    /// The exact command Windows will run, so Settings can show what was registered.
    pub command: Option<String>,
}

/// The values written under `shell\open\command` and `DefaultIcon`.
///
/// Pure so the formatting (quoting an exe path with spaces is easy to get wrong)
/// is unit tested on every platform.
pub fn registration_values(exe: &Path) -> (String, String) {
    let exe = exe.display().to_string();
    (format!("\"{exe}\",0"), format!("\"{exe}\" \"%1\""))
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
            return SchemeStatus {
                registered: false,
                command: None,
            };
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

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub fn status() -> SchemeStatus {
        SchemeStatus {
            registered: false,
            command: None,
        }
    }

    pub fn register(_exe: &Path) -> std::io::Result<()> {
        // Linux/macOS registration belongs in the desktop entry / bundle plist,
        // neither of which is packaged yet.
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

    /// Deliberately not in the default run: this would rewrite (and then delete)
    /// the developer's real `HKCU\Software\Classes\modfortress` registration.
    #[test]
    #[ignore = "touches the real HKCU scheme registration"]
    fn round_trips_through_the_registry() {
        // Only meaningful on Windows; elsewhere both calls are no-ops.
        register(Path::new(r"C:\fake\modfortress.exe")).unwrap();
        #[cfg(windows)]
        {
            let status = status();
            assert!(status.registered);
            assert!(status
                .command
                .unwrap_or_default()
                .contains("modfortress.exe"));
            unregister().unwrap();
            assert!(!status_is_registered());
        }
    }

    #[cfg(windows)]
    fn status_is_registered() -> bool {
        status().registered
    }
}
