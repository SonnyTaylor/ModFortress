//! Single-instance guard.
//!
//! `tauri-plugin-single-instance` is the normal way to do this, but it could not be
//! fetched on this machine (no network). The behaviour it provides is small enough to
//! own: the first instance listens on a loopback port and records it in the app data
//! dir, and any later launch hands over its payload and exits.

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

const PORT_FILE: &str = "instance.port";
const CONNECT_TIMEOUT: Duration = Duration::from_millis(750);

fn port_file(data_dir: &Path) -> PathBuf {
    data_dir.join(PORT_FILE)
}

/// Hand `payload` to the running instance. `true` means it was delivered, so this
/// process must not open a second window.
///
/// An empty payload is a plain "you're already running" ping; the receiver just
/// brings its window forward.
pub fn forward(data_dir: &Path, payload: &str) -> bool {
    let Ok(text) = std::fs::read_to_string(port_file(data_dir)) else {
        return false;
    };
    let Ok(port) = text.trim().parse::<u16>() else {
        return false;
    };
    let Ok(mut stream) =
        TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), CONNECT_TIMEOUT)
    else {
        return false;
    };
    let _ = stream.set_write_timeout(Some(CONNECT_TIMEOUT));
    stream.write_all(payload.as_bytes()).is_ok() && stream.write_all(b"\n").is_ok()
}

/// Become the primary instance: listen for handoffs and record the port.
pub fn serve<F>(data_dir: &Path, on_payload: F) -> std::io::Result<()>
where
    F: Fn(&str) + Send + 'static,
{
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    std::fs::create_dir_all(data_dir)?;
    std::fs::write(port_file(data_dir), port.to_string())?;

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut line = String::new();
            // A failed or empty read just means a probe; nothing to act on.
            if BufReader::new(&stream).read_line(&mut line).is_ok() {
                on_payload(line.trim());
            }
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mf-single-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn delivers_a_payload_to_the_primary_instance() {
        let dir = temp_dir("deliver");
        let (tx, rx) = mpsc::channel();
        serve(&dir, move |payload| {
            let _ = tx.send(payload.to_string());
        })
        .unwrap();

        assert!(forward(&dir, "modfortress://Mod,671637,1918738"));
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(2)).unwrap(),
            "modfortress://Mod,671637,1918738"
        );
    }

    #[test]
    fn reports_not_delivered_when_nothing_is_listening() {
        let dir = temp_dir("nobody");
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!forward(&dir, "modfortress://Mod,1,2"));

        // A stale/garbage port file must not panic or hang.
        std::fs::write(port_file(&dir), "not-a-port").unwrap();
        assert!(!forward(&dir, "modfortress://Mod,1,2"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
