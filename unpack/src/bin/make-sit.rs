//! Builds a StuffIt archive of host files, for tests: their contents become
//! data forks, compressed with method 13 or, with --store, stored.
//!
//! usage: make-sit [--store] OUT.sit FILE...

use std::process::exit;
use stuffit::{SitArchive, SitEntry};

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
        let data = std::fs::read(path).unwrap_or_else(|e| {
            eprintln!("make-sit: {path}: {e}");
            exit(1)
        });
        let name = std::path::Path::new(path).file_name().unwrap().to_string_lossy().into_owned();
        archive.add_entry(SitEntry { name, data_fork: data, ..Default::default() });
    }
    let bytes = if store { archive.serialize() } else { archive.serialize_compressed() };
    let bytes = bytes.unwrap_or_else(|e| {
        eprintln!("make-sit: {e}");
        exit(1)
    });
    std::fs::write(&args[0], bytes).unwrap_or_else(|e| {
        eprintln!("make-sit: {}: {e}", args[0]);
        exit(1)
    });
}
