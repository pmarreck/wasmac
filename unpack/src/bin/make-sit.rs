//! Builds a StuffIt archive of host files, for tests: their contents become
//! data forks, compressed with method 13 or, with --store, stored. A file's
//! AppleDouble companion beside it ("._Name" or "%Name", RFC 1740) gives its
//! resource fork and Finder information, so applications arrive as the Mac
//! files they are.
//!
//! usage: make-sit [--store] OUT.sit FILE...

use std::path::Path;
use std::process::exit;
use stuffit::{SitArchive, SitEntry};

fn fail(message: String) -> ! {
    eprintln!("make-sit: {message}");
    exit(1)
}

/// (resource fork, type, creator, Finder flags) from an AppleDouble file.
fn apple_double(bytes: &[u8]) -> Option<(Vec<u8>, [u8; 4], [u8; 4], u16)> {
    let u32_at = |at: usize| bytes.get(at..at + 4).map(|b| u32::from_be_bytes(b.try_into().unwrap()));
    if u32_at(0)? != 0x0005_1607 {
        return None;
    }
    let count = u16::from_be_bytes(bytes.get(24..26)?.try_into().ok()?) as usize;
    let (mut resource, mut file_type, mut creator, mut flags) = (Vec::new(), [0; 4], [0; 4], 0);
    for i in 0..count {
        let descriptor = 26 + 12 * i;
        let (id, offset, length) = (u32_at(descriptor)?, u32_at(descriptor + 4)? as usize, u32_at(descriptor + 8)? as usize);
        let body = bytes.get(offset..offset + length)?;
        match id {
            2 => resource = body.to_vec(),
            9 if length >= 10 => {
                file_type.copy_from_slice(&body[0..4]);
                creator.copy_from_slice(&body[4..8]);
                flags = u16::from_be_bytes([body[8], body[9]]);
            }
            _ => {}
        }
    }
    Some((resource, file_type, creator, flags))
}

fn entry(path: &str) -> SitEntry {
    let file = Path::new(path);
    let name = file.file_name().unwrap().to_string_lossy().into_owned();
    let data = std::fs::read(file).unwrap_or_else(|e| fail(format!("{path}: {e}")));
    let mut entry = SitEntry { name: name.clone(), data_fork: data, ..Default::default() };
    let folder = file.parent().unwrap_or(Path::new("."));
    for companion in [format!("._{name}"), format!("%{name}")] {
        if let Ok(bytes) = std::fs::read(folder.join(&companion)) {
            let (resource, file_type, creator, flags) =
                apple_double(&bytes).unwrap_or_else(|| fail(format!("{companion} is not AppleDouble")));
            entry.resource_fork = resource;
            entry.file_type = file_type;
            entry.creator = creator;
            entry.finder_flags = flags;
            break;
        }
    }
    entry
}

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let store = args.first().is_some_and(|a| a == "--store");
    if store {
        args.remove(0);
    }
    if args.len() < 2 {
        eprintln!("usage: make-sit [--store] OUT.sit FILE...");
        exit(2);
    }
    let mut archive = SitArchive::new();
    for path in &args[1..] {
        archive.add_entry(entry(path));
    }
    let bytes = if store { archive.serialize() } else { archive.serialize_compressed() };
    let bytes = bytes.unwrap_or_else(|e| fail(e.to_string()));
    std::fs::write(&args[0], bytes).unwrap_or_else(|e| fail(format!("{}: {e}", args[0])));
}
