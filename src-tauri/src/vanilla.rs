//! Vanilla launches.
//!
//! "Vanilla" means: move every enabled mod into the stash, launch TF2 with a
//! clean `tf/custom`, then put everything back. The restore is the fragile part —
//! if the user forgets to click the button (or the app closes while they play)
//! their mods stay stashed and the game looks broken to them.
//!
//! So a restore is armed automatically: a watcher waits for the game process to
//! appear and puts the mods back when it exits, and a startup sweep recovers a
//! marker left behind by a crash. The marker file stays the source of truth, so
//! a manual restore and the watcher can never fight over it.

use std::fs;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::AppError;
use crate::install;
use crate::steam;
use crate::util;
use crate::AppState;

/// Emitted when mods were put back, so the UI can drop the banner immediately.
pub const RESTORED_EVENT: &str = "vanilla-restored";

/// TF2's game binaries, without the `.exe` suffix.
///
/// `tf_win64` is the 64-bit client and `hl2` the 32-bit fallback. Linux has no
/// `tf_win64` — its native client is `hl2_linux` — while Proton runs the Windows
/// binary, so the Windows names apply there too.
const GAME_PROCESSES: [&str; 4] = ["tf_win64", "hl2", "hl2_linux", "hl2_osx"];

const POLL_INTERVAL: Duration = Duration::from_secs(3);
const IDLE_POLL_INTERVAL: Duration = Duration::from_secs(15);
/// After this long without a game, poll less often.
const LAUNCH_WAIT: Duration = Duration::from_secs(300);
/// A marker younger than this could be a launch still in flight — don't judge it.
const RECOVERY_GRACE_SECONDS: i64 = 60;
/// The engine keeps handles on `tf/custom` for a moment after exiting.
const EXIT_SETTLE: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    pub stashed_at: i64,
    /// Exactly the folder names that were moved out of `tf/custom`.
    pub folders: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreReport {
    pub restored: usize,
    /// Left in the stash because something with the same name reappeared.
    pub skipped: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VanillaStatus {
    pub active: bool,
    pub count: usize,
    pub stashed_at: Option<i64>,
    /// Whether the game is currently up — the UI uses it to explain a stuck banner.
    pub game_running: bool,
}

pub fn marker_path(data_dir: &Path) -> PathBuf {
    data_dir.join("vanilla_stash.json")
}

pub fn read_marker(data_dir: &Path) -> Option<Marker> {
    let text = fs::read_to_string(marker_path(data_dir)).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn status(data_dir: &Path) -> VanillaStatus {
    match read_marker(data_dir) {
        Some(marker) => VanillaStatus {
            active: true,
            count: marker.folders.len(),
            stashed_at: Some(marker.stashed_at),
            game_running: game_running(),
        },
        None => VanillaStatus {
            active: false,
            count: 0,
            stashed_at: None,
            game_running: game_running(),
        },
    }
}

fn write_marker(data_dir: &Path, marker: &Marker) -> Result<(), AppError> {
    let body = serde_json::to_string_pretty(marker)
        .map_err(|err| AppError::Other(format!("could not write the vanilla marker: {err}")))?;
    fs::write(marker_path(data_dir), body)?;
    Ok(())
}

/// Move every entry in `tf/custom` into the stash.
///
/// The marker is written before the first move, so even a crash halfway leaves a
/// record of what to put back. If one mod cannot be moved, the rest return.
///
/// Refuses up front if anything is already stashed under the same name, so a
/// half-finished launch can never overwrite a previous stash.
pub fn stash_all(data_dir: &Path, custom: &Path) -> Result<Marker, AppError> {
    if read_marker(data_dir).is_some() {
        return Err(AppError::Other(
            "a vanilla launch is already pending — restore your mods first".to_string(),
        ));
    }

    let stash = data_dir.join("stash");
    fs::create_dir_all(&stash)?;

    let entries = steam::scan_custom(custom)?;
    for entry in &entries {
        let name = Path::new(&entry.path)
            .file_name()
            .ok_or_else(|| AppError::InvalidInput("invalid mod path".to_string()))?;
        if stash.join(name).exists() {
            return Err(AppError::Other(format!(
                "cannot stash {}: it already exists in the stash",
                name.to_string_lossy()
            )));
        }
    }

    let names: Vec<String> = entries.iter().map(|entry| entry.name.clone()).collect();
    let marker = Marker {
        stashed_at: util::now_unix(),
        folders: names,
    };
    write_marker(data_dir, &marker)?;

    for (index, name) in marker.folders.iter().enumerate() {
        if let Err(err) = install::move_entry(&custom.join(name), &stash.join(name)) {
            let stuck = marker.folders[..index]
                .iter()
                .filter(|name| install::move_entry(&stash.join(name), &custom.join(name)).is_err())
                .count();
            // Keep the marker if anything is still stashed: it drives the restore.
            if stuck == 0 {
                let _ = fs::remove_file(marker_path(data_dir));
            }
            return Err(err);
        }
    }
    Ok(marker)
}

/// Put back everything the marker lists, then clear it.
///
/// Entries that would collide with something newly created in `tf/custom` are
/// left in the stash instead of overwriting it, and reported as `skipped`. Ones
/// that could not be moved stay in the marker so the restore can be retried.
pub fn restore_all(data_dir: &Path, custom: &Path) -> Result<RestoreReport, AppError> {
    let Some(marker) = read_marker(data_dir) else {
        return Ok(RestoreReport {
            restored: 0,
            skipped: 0,
            error: None,
        });
    };

    let stash = data_dir.join("stash");
    let mut restored = 0usize;
    let mut skipped = 0usize;
    let mut failed = Vec::new();
    let mut error = None;

    for folder in &marker.folders {
        let source = stash.join(folder);
        if !source.exists() {
            continue;
        }
        let target = custom.join(folder);
        if target.exists() {
            skipped += 1;
            continue;
        }
        match install::move_entry(&source, &target) {
            Ok(()) => restored += 1,
            Err(err) => {
                failed.push(folder.clone());
                error = Some(err.to_string());
            }
        }
    }

    if failed.is_empty() {
        let _ = fs::remove_file(marker_path(data_dir));
    } else {
        write_marker(
            data_dir,
            &Marker {
                stashed_at: marker.stashed_at,
                folders: failed,
            },
        )?;
    }
    Ok(RestoreReport {
        restored,
        skipped,
        error,
    })
}

/// Is TF2 running right now?
pub fn game_running() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Without this a console window flashes up on every poll.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let Ok(output) = std::process::Command::new("tasklist")
            .args(["/FO", "CSV", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            return false;
        };
        running_from_tasklist(&String::from_utf8_lossy(&output.stdout))
    }
    #[cfg(target_os = "linux")]
    {
        proc_has_game(Path::new("/proc"))
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let Ok(output) = std::process::Command::new("pgrep")
            .args(["-f", "hl2_linux|hl2_osx"])
            .output()
        else {
            return false;
        };
        !output.stdout.is_empty()
    }
}

/// Does this process name belong to TF2?
///
/// Split out from the process listings so the matching rules are testable without
/// a running game.
pub fn is_game_process(name: &str) -> bool {
    let name = name.trim().trim_matches('"').to_ascii_lowercase();
    if name.is_empty() {
        return false;
    }
    let stem = name.strip_suffix(".exe").unwrap_or(name.as_str());
    GAME_PROCESSES.contains(&stem)
}

/// Split out so the matching rules are testable without a running game.
///
/// Only `game_running`'s Windows branch calls this, so it is dead code elsewhere
/// while remaining the honest way to test the CSV parsing on every host.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn running_from_tasklist(tasklist_csv: &str) -> bool {
    // `tasklist`, `"/FO CSV"` and `"/NH"` yield one `"image","pid",...` line per
    // process. Only the first field matters, and it may itself contain no commas.
    tasklist_csv.lines().any(|line| {
        let image = line
            .split(',')
            .next()
            .unwrap_or_default()
            .trim()
            .trim_matches('"');
        is_game_process(image)
    })
}

/// Scan a `/proc`-shaped tree for a game process.
///
/// Reading `/proc` directly beats shelling out to `pgrep`: no external tool, no
/// subprocess, and it works in containers where procps is not installed. The root
/// is a parameter so the scan can be tested against a fake tree.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn proc_has_game(proc_root: &Path) -> bool {
    let Ok(entries) = fs::read_dir(proc_root) else {
        return false;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        // PID directories only: skips `stat`, `self`, `sys`, …
        if name.is_empty() || !name.bytes().all(|byte| byte.is_ascii_digit()) {
            continue;
        }

        let dir = entry.path();
        if let Ok(comm) = fs::read_to_string(dir.join("comm")) {
            if is_game_process(&comm) {
                return true;
            }
        }
        // Under Proton the command line is a Windows path whose basename carries
        // the name; `comm` can be truncated to 15 bytes and miss it.
        if let Ok(cmdline) = fs::read(dir.join("cmdline")) {
            let first = cmdline
                .split(|byte| *byte == 0)
                .next()
                .unwrap_or_default();
            let text = String::from_utf8_lossy(first);
            if let Some(base) = text.rsplit(['/', '\\']).next() {
                if is_game_process(base) {
                    return true;
                }
            }
        }
    }
    false
}

/// Wait for the game to start, then restore the moment it exits.
///
/// Runs on its own thread so the UI never blocks. Steam may sit on an update for
/// a long time first, so this keeps watching until the marker is gone — a manual
/// restore clears it and ends the thread.
pub fn watch_until_exit(app: AppHandle, data_dir: PathBuf, custom: PathBuf) {
    thread::spawn(move || watch(&app, &data_dir, &custom, false));
}

fn watch(app: &AppHandle, data_dir: &Path, custom: &Path, stranded: bool) {
    let begun = Instant::now();
    let mut started = false;
    loop {
        let Some(marker) = read_marker(data_dir) else {
            return;
        };
        if game_running() {
            started = true;
        } else if started
            || (stranded && util::now_unix() - marker.stashed_at >= RECOVERY_GRACE_SECONDS)
        {
            break;
        }
        thread::sleep(if started || begun.elapsed() < LAUNCH_WAIT {
            POLL_INTERVAL
        } else {
            IDLE_POLL_INTERVAL
        });
    }

    // The engine can hold its files for a moment, so a failure gets retried.
    for attempt in 0..5 {
        thread::sleep(EXIT_SETTLE);
        let report = restore_all(data_dir, custom).unwrap_or_else(|err| RestoreReport {
            restored: 0,
            skipped: 0,
            error: Some(err.to_string()),
        });
        if report.error.is_none() || attempt == 4 {
            let _ = app.emit(RESTORED_EVENT, &report);
            return;
        }
    }
}

/// Pick up a marker left by a crash or by closing the app mid-session: restore
/// now if the game is gone, otherwise when it exits.
pub fn recover_if_stranded(app: AppHandle) {
    thread::spawn(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let data_dir = state.data_dir.clone();
        if read_marker(&data_dir).is_none() {
            return;
        }
        let settings = state.settings.read().unwrap().clone();
        let detected = steam::Tf2State::detect(settings.tf2_path.as_deref());
        if let Some(custom) = detected.custom_path {
            // Let the window attach its listener before anything is announced.
            thread::sleep(Duration::from_secs(3));
            watch(&app, &data_dir, Path::new(&custom), true);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mf-vanilla-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn matches_the_tf2_binaries_only() {
        let csv = "\"tf_win64.exe\",\"16408\",\"Console\",\"1\",\"100,000 K\"\r\n";
        assert!(running_from_tasklist(csv));
        assert!(running_from_tasklist("\"hl2.exe\",\"12\",\"Console\",\"1\",\"1 K\""));

        // Steam itself being up must not look like the game.
        let steam = "\"steam.exe\",\"23172\",\"Console\",\"1\",\"10 K\"\r\n\
                     \"steamwebhelper.exe\",\"588\",\"Console\",\"1\",\"10 K\"\r\n";
        assert!(!running_from_tasklist(steam));
        assert!(!running_from_tasklist("INFO: No tasks are running"));
    }

    #[test]
    fn recognises_binaries_with_and_without_an_exe_suffix() {
        for name in ["tf_win64", "tf_win64.exe", "TF_WIN64.EXE", " hl2_linux\n", "hl2_osx"] {
            assert!(is_game_process(name), "{name:?} should be the game");
        }
        for name in ["", "steam", "steamwebhelper.exe", "hl2linux", "wine64-preloader"] {
            assert!(!is_game_process(name), "{name:?} should not be the game");
        }
    }

    #[test]
    fn finds_the_game_in_a_proc_tree() {
        let root = temp("proc-idle");
        // A bare `steam` plus the pseudo-entries every /proc has.
        fs::create_dir_all(root.join("23172")).unwrap();
        fs::write(root.join("23172").join("comm"), "steam\n").unwrap();
        fs::write(root.join("23172").join("cmdline"), b"/usr/bin/steam\0--silent\0").unwrap();
        fs::create_dir_all(root.join("self")).unwrap();
        fs::write(root.join("stat"), b"cpu 1 2 3\n").unwrap();
        assert!(!proc_has_game(&root));

        // Native Linux client.
        fs::create_dir_all(root.join("16408")).unwrap();
        fs::write(root.join("16408").join("comm"), "hl2_linux\n").unwrap();
        assert!(proc_has_game(&root));
        let _ = fs::remove_dir_all(&root);

        // Proton: `comm` is the bare binary, the command line carries a Windows path.
        let root = temp("proc-proton");
        fs::create_dir_all(root.join("900")).unwrap();
        fs::write(root.join("900").join("comm"), "tf_win64.exe\n").unwrap();
        assert!(proc_has_game(&root));

        fs::write(root.join("900").join("comm"), "wine64-preloader\n").unwrap();
        fs::write(
            root.join("900").join("cmdline"),
            b"Z:\\home\\me\\Steam\\steamapps\\common\\Team Fortress 2\\tf_win64.exe\0",
        )
        .unwrap();
        assert!(proc_has_game(&root));
        let _ = fs::remove_dir_all(&root);
    }

    /// The fake-tree test above only proves the parsing. This one proves the scan
    /// against a real `/proc`, using a copy of `sleep` renamed to the game binary.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "spawns a process named hl2_linux"]
    fn detects_a_process_on_the_real_proc_file_system() {
        let root = temp("proc-real");
        let fake = root.join("hl2_linux");
        fs::copy("/bin/sleep", &fake).unwrap();
        std::process::Command::new(&fake)
            .arg("30")
            .spawn()
            .unwrap();
        // Give the kernel a moment to publish the pid entry.
        std::thread::sleep(Duration::from_millis(400));

        let found = proc_has_game(Path::new("/proc"));

        // Leave nothing running, whatever the result.
        let _ = std::process::Command::new("pkill").args(["-f", "hl2_linux"]).status();
        let _ = fs::remove_dir_all(&root);

        assert!(found, "a process named hl2_linux should look like the game");
    }

    #[test]
    fn stashes_then_restores_exactly_what_it_moved() {
        let root = temp("roundtrip");
        let custom = root.join("custom");
        fs::create_dir_all(custom.join("10_alpha")).unwrap();
        fs::create_dir_all(custom.join("20_beta")).unwrap();
        fs::write(custom.join("10_alpha").join("keep.vmt"), b"x").unwrap();

        let marker = stash_all(&root, &custom).unwrap();
        assert_eq!(marker.folders.len(), 2);
        // tf/custom is empty, the stash holds both.
        assert_eq!(fs::read_dir(&custom).unwrap().count(), 0);
        assert!(root.join("stash").join("10_alpha").join("keep.vmt").is_file());
        assert!(read_marker(&root).is_some());

        let report = restore_all(&root, &custom).unwrap();
        assert_eq!(report.restored, 2);
        assert_eq!(report.skipped, 0);
        assert!(custom.join("10_alpha").join("keep.vmt").is_file());
        assert!(read_marker(&root).is_none());
        assert_eq!(fs::read_dir(root.join("stash")).unwrap().count(), 0);

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn a_locked_mod_cancels_the_whole_stash() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = temp("locked");
        let custom = root.join("custom");
        for name in ["010_alpha", "020_beta"] {
            fs::create_dir_all(custom.join(name)).unwrap();
            fs::write(custom.join(name).join("f.vmt"), b"x").unwrap();
        }
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(custom.join("020_beta").join("f.vmt"))
            .unwrap();
        assert!(stash_all(&root, &custom).is_err());
        assert!(custom.join("010_alpha").join("f.vmt").is_file());
        assert!(custom.join("020_beta").join("f.vmt").is_file());
        assert_eq!(fs::read_dir(root.join("stash")).unwrap().count(), 0);
        assert!(read_marker(&root).is_none());
        drop(lock);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_to_stash_over_an_existing_stash() {
        let root = temp("collide");
        let custom = root.join("custom");
        fs::create_dir_all(custom.join("10_alpha")).unwrap();
        fs::create_dir_all(root.join("stash").join("10_alpha")).unwrap();

        let error = stash_all(&root, &custom).unwrap_err();
        assert!(error.to_string().contains("already exists in the stash"));
        // Nothing moved, no marker written.
        assert!(custom.join("10_alpha").is_dir());
        assert!(read_marker(&root).is_none());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn skips_entries_that_reappeared_instead_of_overwriting() {
        let root = temp("skip");
        let custom = root.join("custom");
        fs::create_dir_all(custom.join("10_alpha")).unwrap();
        stash_all(&root, &custom).unwrap();

        // Something recreated the folder while the game was running.
        fs::create_dir_all(custom.join("10_alpha")).unwrap();
        fs::write(custom.join("10_alpha").join("new.txt"), b"new").unwrap();

        let report = restore_all(&root, &custom).unwrap();
        assert_eq!(report.restored, 0);
        assert_eq!(report.skipped, 1);
        // The newcomer survived, and the marker is cleared so nothing loops.
        assert!(custom.join("10_alpha").join("new.txt").is_file());
        assert!(!custom.join("10_alpha").join("keep.vmt").exists());
        assert!(read_marker(&root).is_none());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn restoring_without_a_marker_is_a_no_op() {
        let root = temp("noop");
        let custom = root.join("custom");
        fs::create_dir_all(&custom).unwrap();
        let report = restore_all(&root, &custom).unwrap();
        assert_eq!(report.restored, 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn status_reports_the_marker() {
        let root = temp("status");
        assert!(!status(&root).active);
        let custom = root.join("custom");
        fs::create_dir_all(custom.join("10_alpha")).unwrap();
        stash_all(&root, &custom).unwrap();
        let current = status(&root);
        assert!(current.active);
        assert_eq!(current.count, 1);
        assert!(current.stashed_at.is_some());
        let _ = fs::remove_dir_all(&root);
    }
}
