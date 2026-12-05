//! Minimal VPK directory reader: returns the file paths inside a VPK (v1/v2).
//!
//! Only the directory tree is parsed — enough for load-order conflict detection
//! without extracting anything.

use std::fs::File;
use std::io::Read;
use std::path::Path;

const VPK_SIGNATURE: u32 = 0x55AA_1234;
const MAX_TREE_BYTES: usize = 256 * 1024 * 1024;

pub fn list_entries(path: &Path) -> Result<Vec<String>, String> {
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
    if version == 2 {
        let mut extra = [0u8; 16];
        file.read_exact(&mut extra).map_err(|err| err.to_string())?;
    }

    let mut tree = vec![0u8; tree_size];
    file.read_exact(&mut tree).map_err(|err| err.to_string())?;
    parse_tree(&tree)
}

fn parse_tree(data: &[u8]) -> Result<Vec<String>, String> {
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
                cursor.read_u16().ok_or("truncated VPK entry")?; // archive index
                cursor.read_u32().ok_or("truncated VPK entry")?; // offset
                cursor.read_u32().ok_or("truncated VPK entry")?; // length
                cursor.read_u16().ok_or("truncated VPK entry")?; // terminator
                cursor.skip(preload as usize).ok_or("truncated VPK preload")?;

                let directory = if directory == " " { "" } else { &directory };
                let path = if directory.is_empty() {
                    format!("{name}.{extension}")
                } else {
                    format!("{directory}/{name}.{extension}")
                };
                files.push(path.to_lowercase());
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

    fn skip(&mut self, count: usize) -> Option<()> {
        if self.pos + count > self.data.len() {
            return None;
        }
        self.pos += count;
        Some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
