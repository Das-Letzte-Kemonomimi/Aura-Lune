//! FLAC STREAMINFO audio MD5 reader.
//!
//! The MD5 in STREAMINFO covers the decoded audio only, so two FLAC files with the same MD5
//! hold the same recording whatever their tags or cover art. Reading it needs the first 42 bytes
//! after an optional ID3v2 header, which is far cheaper than a second tag parse.

use std::io::{Read, Seek, SeekFrom};

const STREAMINFO_LEN: usize = 34;
const MD5_OFFSET: usize = 18;

/// Reads the STREAMINFO audio MD5 as lowercase hex. Returns `None` for non-FLAC data, a broken
/// first metadata block, or an all-zero MD5 (encoder did not compute one).
pub fn read_flac_audio_md5<R: Read + Seek>(reader: &mut R) -> Option<String> {
    let mut magic = [0u8; 4];
    reader.read_exact(&mut magic).ok()?;
    if &magic[..3] == b"ID3" {
        // ID3v2 header: "ID3", version (2), flags (1), syncsafe size (4).
        let mut rest = [0u8; 6];
        reader.read_exact(&mut rest).ok()?;
        let flags = rest[1];
        let size = rest[2..6]
            .iter()
            .fold(0u64, |acc, b| (acc << 7) | u64::from(b & 0x7F));
        let footer = if flags & 0x10 != 0 { 10 } else { 0 };
        reader.seek(SeekFrom::Start(10 + size + footer)).ok()?;
        reader.read_exact(&mut magic).ok()?;
    }
    if &magic != b"fLaC" {
        return None;
    }

    let mut header = [0u8; 4];
    reader.read_exact(&mut header).ok()?;
    let block_type = header[0] & 0x7F;
    let block_len =
        (usize::from(header[1]) << 16) | (usize::from(header[2]) << 8) | usize::from(header[3]);
    if block_type != 0 || block_len != STREAMINFO_LEN {
        return None;
    }

    let mut streaminfo = [0u8; STREAMINFO_LEN];
    reader.read_exact(&mut streaminfo).ok()?;
    let md5 = &streaminfo[MD5_OFFSET..];
    if md5.iter().all(|b| *b == 0) {
        return None;
    }
    Some(hex::encode(md5))
}

/// Opens `path` and reads its STREAMINFO MD5 (see [`read_flac_audio_md5`]).
pub fn read_flac_audio_md5_file(path: &std::path::Path) -> Option<String> {
    let file = std::fs::File::open(path).ok()?;
    read_flac_audio_md5(&mut std::io::BufReader::new(file))
}
