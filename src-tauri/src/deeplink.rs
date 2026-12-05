//! `modfortress://` one-click links.
//!
//! GameBanana's generic one-click contract is `<scheme>://<ModelName>,<ModId>,<FileId>`,
//! e.g. `modfortress://Mod,671637,1918738`. Everything here is pure parsing/validation
//! plus the handoff into `AppState`, so it can be unit tested without Tauri running.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::error::AppError;
use crate::AppState;

pub const SCHEME: &str = "modfortress";

/// Emitted when a link needs the user's attention.
pub const EVENT: &str = "deep-link-received";

/// The sections a one-click link can name. Anything else is rejected rather than
/// silently guessed — installing the wrong section means installing the wrong mod.
pub const SECTIONS: [&str; 4] = ["Mod", "Sound", "Spray", "Script"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLink {
    /// The link exactly as it arrived, kept for display and logs.
    pub raw: String,
    pub section: String,
    pub mod_id: i64,
    /// Absent when the link only names a mod; the confirmation sheet then lets
    /// the user pick from the mod's files.
    pub file_id: Option<i64>,
}

/// Parse `modfortress://Mod,<modId>[,<fileId>]`.
///
/// Tolerant of the shapes Windows actually hands us: an optional `//`, a trailing
/// slash, a query/fragment, and mixed case for the section name.
pub fn parse(raw: &str) -> Result<DeepLink, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("empty ModFortress link".into()));
    }

    let lowered = trimmed.to_ascii_lowercase();
    if !lowered.starts_with("modfortress:") {
        return Err(AppError::InvalidInput(format!(
            "not a ModFortress link: {trimmed}"
        )));
    }

    let rest = &trimmed[SCHEME.len() + 1..];
    let rest = rest.trim_start_matches(['/', '\\']);
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let rest = rest.trim_end_matches(['/', '\\']);
    if rest.is_empty() {
        return Err(AppError::InvalidInput(
            "the link does not name a mod".to_string(),
        ));
    }

    let mut parts = rest.split(',');
    let section = canonical_section(parts.next().unwrap_or_default())?;
    let mod_id = parse_id(parts.next(), "mod id")?;
    let file_id = match parts.next().map(str::trim) {
        Some(value) if !value.is_empty() => Some(parse_id(Some(value), "file id")?),
        _ => None,
    };
    if parts.next().is_some() {
        return Err(AppError::InvalidInput(format!(
            "unexpected extra fields in link: {trimmed}"
        )));
    }

    Ok(DeepLink {
        raw: trimmed.to_string(),
        section,
        mod_id,
        file_id,
    })
}

/// Find a ModFortress link in a process argument list.
///
/// Covers both the registered-scheme launch (`argv[1]` is the URI) and the dev
/// form `pnpm tauri dev -- -- modfortress://Mod,1,2`.
pub fn from_args<I, S>(args: I) -> Option<DeepLink>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .map(|arg| arg.as_ref().trim().to_string())
        .filter(|arg| arg.to_ascii_lowercase().starts_with("modfortress:"))
        .find_map(|arg| parse(&arg).ok())
}

fn canonical_section(raw: &str) -> Result<String, AppError> {
    let wanted = raw.trim();
    SECTIONS
        .iter()
        .find(|section| section.eq_ignore_ascii_case(wanted))
        .map(|section| (*section).to_string())
        .ok_or_else(|| {
            AppError::InvalidInput(format!(
                "unsupported section '{wanted}' — expected one of {}",
                SECTIONS.join(", ")
            ))
        })
}

fn parse_id(raw: Option<&str>, label: &str) -> Result<i64, AppError> {
    let value = raw
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::InvalidInput(format!("the link is missing the {label}")))?;
    let parsed = value
        .parse::<i64>()
        .map_err(|_| AppError::InvalidInput(format!("'{value}' is not a valid {label}")))?;
    if parsed <= 0 {
        return Err(AppError::InvalidInput(format!(
            "the {label} must be positive"
        )));
    }
    Ok(parsed)
}

/// Stash a link, wake the window and tell the frontend to look at it.
///
/// Storage is a queue because the frontend may not have a listener attached yet
/// (cold start); it drains whatever is pending on mount.
pub fn push(app: &AppHandle, link: DeepLink) {
    if let Some(state) = app.try_state::<AppState>() {
        state
            .pending_deep_links
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .push(link.clone());
    }
    let _ = app.emit(EVENT, &link);
    focus_main(app);
}

pub fn take(app: &AppHandle) -> Vec<DeepLink> {
    match app.try_state::<AppState>() {
        Some(state) => std::mem::take(
            &mut *state
                .pending_deep_links
                .lock()
                .unwrap_or_else(|err| err.into_inner()),
        ),
        None => Vec::new(),
    }
}

/// Bring the existing window forward — a link arriving from the browser should
/// never land behind a minimised or buried window.
pub fn focus_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_gamebanana_contract() {
        let link = parse("modfortress://Mod,671637,1918738").unwrap();
        assert_eq!(link.section, "Mod");
        assert_eq!(link.mod_id, 671_637);
        assert_eq!(link.file_id, Some(1_918_738));
    }

    #[test]
    fn parses_links_without_a_file_id() {
        let link = parse("modfortress://Sound,123").unwrap();
        assert_eq!(link.section, "Sound");
        assert_eq!(link.file_id, None);
    }

    #[test]
    fn tolerates_the_shapes_windows_hands_over() {
        // Trailing slash, upper-case scheme, spacing, a query string and the
        // single-slash form all show up in practice.
        for raw in [
            "modfortress://Script,9,10/",
            "MODFORTRESS://Script,9,10",
            "  modfortress://script,9,10  ",
            "modfortress://Script,9,10?utm_source=gbanana",
            "modfortress:Script,9,10",
        ] {
            let link = parse(raw).expect(raw);
            assert_eq!(link.section, "Script", "{raw}");
            assert_eq!(link.mod_id, 9, "{raw}");
            assert_eq!(link.file_id, Some(10), "{raw}");
        }
    }

    #[test]
    fn rejects_links_it_cannot_trust() {
        for raw in [
            "",
            "https://gamebanana.com/mods/1",
            "modfortress://",
            "modfortress://Mod",
            "modfortress://Mod,abc,1",
            "modfortress://Mod,0,1",
            "modfortress://Mod,-4,1",
            "modfortress://Mod,1,0",
            "modfortress://WiP,1,2",
            "modfortress://Mod,1,2,3",
        ] {
            assert!(parse(raw).is_err(), "should have rejected {raw:?}");
        }
    }

    #[test]
    fn finds_a_link_among_process_arguments() {
        let args = [
            r"C:\Program Files\ModFortress\modfortress.exe",
            "--",
            "modfortress://Spray,42,43",
        ];
        let link = from_args(args).expect("link in args");
        assert_eq!(link.section, "Spray");
        assert_eq!(link.file_id, Some(43));
    }

    #[test]
    fn ignores_arguments_that_are_not_links() {
        assert!(from_args(["modfortress.exe", "--flag", "dev"]).is_none());
    }
}
