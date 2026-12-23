use library::flac_md5::read_flac_audio_md5;
use std::io::Cursor;
use std::path::Path;

fn streaminfo_flac(md5: [u8; 16]) -> Vec<u8> {
    let mut bytes = b"fLaC".to_vec();
    // Last-block flag + type 0 (STREAMINFO), length 34.
    bytes.extend_from_slice(&[0x80, 0, 0, 34]);
    bytes.extend_from_slice(&[0u8; 18]);
    bytes.extend_from_slice(&md5);
    bytes
}

#[test]
fn test_reads_md5_from_synthetic_streaminfo() {
    let md5: [u8; 16] = std::array::from_fn(|i| i as u8 + 1);
    let got = read_flac_audio_md5(&mut Cursor::new(streaminfo_flac(md5)));
    assert_eq!(got.as_deref(), Some("0102030405060708090a0b0c0d0e0f10"));
}

#[test]
fn test_skips_id3v2_header() {
    let md5 = [0xAB; 16];
    // ID3v2.4, no flags, syncsafe size 0x0101 = 129 bytes of padding.
    let mut bytes = vec![b'I', b'D', b'3', 4, 0, 0, 0, 0, 1, 1];
    bytes.extend(std::iter::repeat_n(0u8, 129));
    bytes.extend(streaminfo_flac(md5));
    let got = read_flac_audio_md5(&mut Cursor::new(bytes));
    assert_eq!(got.as_deref(), Some("abababababababababababababababab"));
}

#[test]
fn test_zero_md5_and_non_flac_give_none() {
    assert_eq!(
        read_flac_audio_md5(&mut Cursor::new(streaminfo_flac([0; 16]))),
        None
    );
    assert_eq!(
        read_flac_audio_md5(&mut Cursor::new(b"OggS....".to_vec())),
        None
    );
    let mut wrong_block = streaminfo_flac([1; 16]);
    wrong_block[4] = 0x84; // VORBIS_COMMENT first: not a valid FLAC stream start.
    assert_eq!(read_flac_audio_md5(&mut Cursor::new(wrong_block)), None);
}

#[test]
fn test_reads_md5_from_fixture_file() {
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/Skrzydła Białe.flac");
    assert_eq!(
        read_flac_audio_md5(&mut std::fs::File::open(&fixture).unwrap()).as_deref(),
        Some("78d30e78c2c4d478c6d63030e2a25d01")
    );
}
