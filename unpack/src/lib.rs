//! StuffIt archives, opened in the browser: a thin WebAssembly interface over
//! the `stuffit` crate (MIT OR Apache-2.0, github.com/benletchford/stuffit-rs).
//! It reads classic and StuffIt 5 archives, bare or wrapped in MacBinary,
//! with their compression methods, method 13 ("LZ+Huffman") and 15
//! ("Arsenic") among them.
//!
//! The page copies an archive into memory from `unpack_alloc`, calls
//! `unpack_sit`, reads the result block it returns, and gives both back with
//! `unpack_free`. A result block holds little-endian u32 fields: its own
//! total length, then a status. Status 1: an error message (UTF-8) fills the
//! rest. Status 0: an entry count, then for each file:
//!   path length, path (UTF-8, its folders joined by '/'),
//!   file type and creator (4 bytes each, as the Finder has them),
//!   Finder flags (u32, from the file's u16),
//!   data fork length, data fork, resource fork length, resource fork.
//! Folders themselves are left out; their names are in the paths.

use stuffit::SitArchive;

fn leak(bytes: Vec<u8>) -> *mut u8 {
    Box::into_raw(bytes.into_boxed_slice()) as *mut u8
}

/// `len` bytes for the page to fill.
#[no_mangle]
pub extern "C" fn unpack_alloc(len: usize) -> *mut u8 {
    leak(vec![0; len])
}

/// Gives back memory from `unpack_alloc` or a result block.
///
/// # Safety
/// `pointer` and `len` must be a buffer from `unpack_alloc(len)`, or a result
/// block from `unpack_sit` and its total length, not given back before.
#[no_mangle]
pub unsafe extern "C" fn unpack_free(pointer: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(pointer, len)));
}

/// Unpacks the archive in `pointer..pointer + len` into a result block.
///
/// # Safety
/// `pointer..pointer + len` must be readable memory, such as a buffer from
/// `unpack_alloc`.
#[no_mangle]
pub unsafe extern "C" fn unpack_sit(pointer: *const u8, len: usize) -> *mut u8 {
    leak(result_block(std::slice::from_raw_parts(pointer, len)))
}

fn push(out: &mut Vec<u8>, value: usize) {
    out.extend_from_slice(&(value as u32).to_le_bytes());
}

/// One file of an archive, decompressed.
struct File {
    path: String,
    file_type: [u8; 4],
    creator: [u8; 4],
    flags: u16,
    data: Vec<u8>,
    resource: Vec<u8>,
}

/// Every file in the archive, or a message naming what could not be read.
fn files(archive: &[u8]) -> Result<Vec<File>, String> {
    let parsed = SitArchive::parse_auto(archive).map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    for entry in parsed.entries.iter().filter(|e| !e.is_folder) {
        let (data, resource) = entry.decompressed_forks().map_err(|e| format!("{}: {e}", entry.name))?;
        files.push(File {
            path: entry.name.clone(),
            file_type: entry.file_type,
            creator: entry.creator,
            flags: entry.finder_flags,
            data,
            resource,
        });
    }
    Ok(files)
}

fn result_block(archive: &[u8]) -> Vec<u8> {
    let mut out = vec![0; 4];
    match files(archive) {
        Ok(files) => {
            push(&mut out, 0);
            push(&mut out, files.len());
            for file in files {
                push(&mut out, file.path.len());
                out.extend_from_slice(file.path.as_bytes());
                out.extend_from_slice(&file.file_type);
                out.extend_from_slice(&file.creator);
                push(&mut out, file.flags as usize);
                push(&mut out, file.data.len());
                out.extend_from_slice(&file.data);
                push(&mut out, file.resource.len());
                out.extend_from_slice(&file.resource);
            }
        }
        Err(message) => {
            push(&mut out, 1);
            out.extend_from_slice(message.as_bytes());
        }
    }
    let total = out.len();
    out[..4].copy_from_slice(&(total as u32).to_le_bytes());
    out
}
