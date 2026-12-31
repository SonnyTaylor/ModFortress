//! Minimal VPK (v1/v2) reader: lists and extracts the files inside.
//!
//! Only the directory tree is parsed — enough for load-order conflict detection
//! without extracting anything.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};

const VPK_SIGNATURE: u32 = 0x55AA_1234;
const MAX_TREE_BYTES: usize = 256 * 1024 * 1024;
const MAX_UNPACK_BYTES: u64 = 4 * 1024 * 1024 * 1024;
/// Archive index meaning "the data follows the tree in this same file".
const EMBEDDED: u16 = 0x7FFF;

struct Entry {
    path: String,
    preload: Vec<u8>,
    archive: u16,
    offset: u32,
    length: u32,
}

/// Paths of every file in the VPK, lowercased with forward slashes.
pub fn list_entries(path: &Path) -> Result<Vec<String>, String> {
    let (entries, _) = read_tree(path)?;
    Ok(entries.into_iter().map(|entry| entry.path).collect())
}

/// Unpack a VPK into `destination`, returning the relative paths written.
///
/// `wanted` is asked about each path, so a caller merging several VPKs can skip
/// files it already has. Paths that would escape the destination are ignored.
pub fn extract(
    path: &Path,
    destination: &Path,
    wanted: &mut dyn FnMut(&str) -> bool,
) -> Result<Vec<String>, String> {
    let (entries, data_start) = read_tree(path)?;
    let total: u64 = entries
        .iter()
        .map(|entry| u64::from(entry.length) + entry.preload.len() as u64)
        .sum();
    if total > MAX_UNPACK_BYTES {
        return Err("it expands beyond the size limit".to_string());
    }

    let mut source: Option<(u16, File)> = None;
    let mut written = Vec::new();
    for entry in entries {
        let relative = Path::new(&entry.path);
        let safe = !entry.path.contains(':')
            && relative.components().all(|part| matches!(part, Component::Normal(_)));
        if !safe || !wanted(&entry.path) {
            continue;
        }

        let target = destination.join(relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
        let mut out = File::create(&target).map_err(|err| err.to_string())?;
        out.write_all(&entry.preload).map_err(|err| err.to_string())?;

        if entry.length > 0 {
            if source.as_ref().map(|(index, _)| *index) != Some(entry.archive) {
                let file = File::open(archive_path(path, entry.archive)?)
                    .map_err(|err| format!("a part of this VPK is missing ({err})"))?;
                source = Some((entry.archive, file));
            }
            let Some((_, file)) = source.as_mut() else {
                continue;
            };
            let base = if entry.archive == EMBEDDED { data_start } else { 0 };
            file.seek(SeekFrom::Start(base + u64::from(entry.offset)))
                .map_err(|err| err.to_string())?;
            let copied = std::io::copy(&mut file.take(u64::from(entry.length)), &mut out)
                .map_err(|err| err.to_string())?;
            if copied != u64::from(entry.length) {
                return Err(format!("{} is cut short", entry.path));
            }
        }
        written.push(entry.path);
    }
    Ok(written)
}

/// `name_dir.vpk` keeps its data in `name_000.vpk`, `name_001.vpk`, …
fn archive_path(path: &Path, index: u16) -> Result<PathBuf, String> {
    if index == EMBEDDED {
        return Ok(path.to_path_buf());
    }
    let stem = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let cut = stem.len().saturating_sub(4);
    match stem.get(cut..) {
        Some(tail) if tail.eq_ignore_ascii_case("_dir") => {
            Ok(path.with_file_name(format!("{}_{index:03}.vpk", &stem[..cut])))
        }
        _ => Err("it refers to extra parts that were not included".to_string()),
    }
}

/// Parse the directory tree. Also returns where embedded file data begins.
fn read_tree(path: &Path) -> Result<(Vec<Entry>, u64), String> {
    let mut file = File::open(path).map_err(|err| err.to_string())?;
    let mut header = [0u8; 12];
    file.read_exact(&mut header).map_err(|err| err.to_string())?;

    let signature = u32::from_le_bytes(header[0..4].try_into().unwrap());
    if signature != VPK_SIGNATURE {
        return Err("not a VPK file".to_string());
    }
    let version = u32::from_le_bytes(header[4..8].try_into().unwrap());
    let tree_size = u32::from_le_bytes(header[8..12].try_into().unwrap()) as usize;
    if tree_size == 0 || tree_size > MAX_TREE_BYTES {
        return Err("invalid VPK tree size".to_string());
    }
    let mut header_size = 12u64;
    if version == 2 {
        let mut extra = [0u8; 16];
        file.read_exact(&mut extra).map_err(|err| err.to_string())?;
        header_size = 28;
    }

    let mut tree = vec![0u8; tree_size];
    file.read_exact(&mut tree).map_err(|err| err.to_string())?;
    Ok((parse_tree(&tree)?, header_size + tree_size as u64))
}

fn parse_tree(data: &[u8]) -> Result<Vec<Entry>, String> {
    let mut cursor = Cursor { data, pos: 0 };
    let mut files = Vec::new();

    loop {
        let extension = cursor.read_cstr().ok_or("truncated VPK tree")?;
        if extension.is_empty() {
            break;
        }
        loop {
            let directory = cursor.read_cstr().ok_or("truncated VPK tree")?;
            if directory.is_empty() {
                break;
            }
            loop {
                let name = cursor.read_cstr().ok_or("truncated VPK tree")?;
                if name.is_empty() {
                    break;
                }
                cursor.read_u32().ok_or("truncated VPK entry")?; // crc
                let preload = cursor.read_u16().ok_or("truncated VPK entry")?;
                let archive = cursor.read_u16().ok_or("truncated VPK entry")?;
                let offset = cursor.read_u32().ok_or("truncated VPK entry")?;
                let length = cursor.read_u32().ok_or("truncated VPK entry")?;
                cursor.read_u16().ok_or("truncated VPK entry")?; // terminator
                let preload = cursor.take(preload as usize).ok_or("truncated VPK preload")?;

                // A single space stands for "none" in both fields.
                let mut path = String::new();
                if directory != " " {
                    path.push_str(&directory);
                    path.push('/');
                }
                path.push_str(&name);
                if extension != " " {
                    path.push('.');
                    path.push_str(&extension);
                }
                files.push(Entry {
                    path: path.replace('\\', "/").to_lowercase(),
                    preload,
                    archive,
                    offset,
                    length,
                });
            }
        }
    }

    Ok(files)
}

struct Cursor<'a> {
    data: &'a [u8],
    pos: usize,
}

impl Cursor<'_> {
    fn read_cstr(&mut self) -> Option<String> {
        let start = self.pos;
        while self.pos < self.data.len() && self.data[self.pos] != 0 {
            self.pos += 1;
        }
        if self.pos >= self.data.len() {
            return None;
        }
        let value = String::from_utf8_lossy(&self.data[start..self.pos]).into_owned();
        self.pos += 1;
        Some(value)
    }

    fn read_u16(&mut self) -> Option<u16> {
        let bytes = self.data.get(self.pos..self.pos + 2)?;
        self.pos += 2;
        Some(u16::from_le_bytes(bytes.try_into().ok()?))
    }

    fn read_u32(&mut self) -> Option<u32> {
        let bytes = self.data.get(self.pos..self.pos + 4)?;
        self.pos += 4;
        Some(u32::from_le_bytes(bytes.try_into().ok()?))
    }

    fn take(&mut self, count: usize) -> Option<Vec<u8>> {
        let bytes = self.data.get(self.pos..self.pos.checked_add(count)?)?.to_vec();
        self.pos += count;
        Some(bytes)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A v1 VPK with its file data embedded after the tree.
    pub(crate) fn build_vpk_with_data(entries: &[(&str, &str, &str, &[u8])]) -> Vec<u8> {
        let mut tree = Vec::new();
        let mut data = Vec::new();
        for (extension, directory, name, body) in entries {
            for part in [extension, directory, name] {
                tree.extend_from_slice(part.as_bytes());
                tree.push(0);
            }
            tree.extend_from_slice(&0u32.to_le_bytes());
            tree.extend_from_slice(&0u16.to_le_bytes());
            tree.extend_from_slice(&EMBEDDED.to_le_bytes());
            tree.extend_from_slice(&(data.len() as u32).to_le_bytes());
            tree.extend_from_slice(&(body.len() as u32).to_le_bytes());
            tree.extend_from_slice(&0xFFFFu16.to_le_bytes());
            tree.extend_from_slice(&[0, 0]);
            data.extend_from_slice(body);
        }
        tree.push(0);
        let mut out = Vec::new();
        out.extend_from_slice(&VPK_SIGNATURE.to_le_bytes());
        out.extend_from_slice(&1u32.to_le_bytes());
        out.extend_from_slice(&(tree.len() as u32).to_le_bytes());
        out.extend_from_slice(&tree);
        out.extend_from_slice(&data);
        out
    }

    #[test]
    fn extraction_ignores_paths_that_escape() {
        let root = std::env::temp_dir().join(format!("mf-vpk-escape-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let archive = root.join("a.vpk");
        fs::write(
            &archive,
            build_vpk_with_data(&[("txt", "../..", "evil", b"no"), ("txt", "cfg", "ok", b"yes")]),
        )
        .unwrap();
        let written = extract(&archive, &root.join("out"), &mut |_| true).unwrap();
        assert_eq!(written, vec!["cfg/ok.txt"]);
        assert_eq!(fs::read(root.join("out/cfg/ok.txt")).unwrap(), b"yes");
        let _ = fs::remove_dir_all(&root);
    }

    fn build_vpk(entries: &[(&str, &str, &str)]) -> Vec<u8> {
        let mut tree = Vec::new();
        let mut by_ext: Vec<(&str, Vec<(&str, &str)>)> = Vec::new();
        for (ext, dir, name) in entries {
            match by_ext.iter_mut().find(|(value, _)| value == ext) {
                Some((_, list)) => list.push((dir, name)),
                None => by_ext.push((ext, vec![(dir, name)])),
            }
        }

        for (ext, list) in by_ext {
            tree.extend_from_slice(ext.as_bytes());
            tree.push(0);
            let mut by_dir: Vec<(&str, Vec<&str>)> = Vec::new();
            for (dir, name) in list {
                match by_dir.iter_mut().find(|(value, _)| *value == dir) {
                    Some((_, names)) => names.push(name),
                    None => by_dir.push((dir, vec![name])),
                }
            }
            for (dir, names) in by_dir {
                tree.extend_from_slice(dir.as_bytes());
                tree.push(0);
                for name in names {
                    tree.extend_from_slice(name.as_bytes());
                    tree.push(0);
                    tree.extend_from_slice(&0u32.to_le_bytes()); // crc
                    tree.extend_from_slice(&0u16.to_le_bytes()); // preload
                    tree.extend_from_slice(&0u16.to_le_bytes()); // archive
                    tree.extend_from_slice(&0u32.to_le_bytes()); // offset
                    tree.extend_from_slice(&0u32.to_le_bytes()); // length
                    tree.extend_from_slice(&0xFFFFu16.to_le_bytes());
                }
                tree.push(0);
            }
            tree.push(0);
        }
        tree.push(0);

        let mut out = Vec::new();
        out.extend_from_slice(&VPK_SIGNATURE.to_le_bytes());
        out.extend_from_slice(&1u32.to_le_bytes());
        out.extend_from_slice(&(tree.len() as u32).to_le_bytes());
        out.extend_from_slice(&tree);
        out
    }

    #[test]
    fn reads_vpk_tree_paths() {
        let data = build_vpk(&[
            ("mdl", "models/player", "scout"),
            ("vmt", "materials/models/player/scout", "skin"),
            ("vmt", "materials/models/player/scout", "face"),
        ]);
        let dir = std::env::temp_dir().join(format!("mf-vpk-parse-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test_dir.vpk");
        std::fs::write(&path, data).unwrap();

        let mut files = list_entries(&path).unwrap();
        files.sort();
        assert_eq!(
            files,
            vec![
                "materials/models/player/scout/face.vmt",
                "materials/models/player/scout/skin.vmt",
                "models/player/scout.mdl",
            ]
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_non_vpk_files() {
        let dir = std::env::temp_dir().join(format!("mf-vpk-bad-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("bad.vpk");
        std::fs::write(&path, b"not a vpk at all").unwrap();
        assert!(list_entries(&path).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
