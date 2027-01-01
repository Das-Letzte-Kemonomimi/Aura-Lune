//! Installing and opening the dictionary.

use crate::LyricsTextError;
use crate::words::{LyricWord, Morpheme, join_words};
use lindera::dictionary::load_dictionary;
use lindera::mode::Mode;
use lindera::segmenter::Segmenter;
use std::borrow::Cow;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;

/// Folder inside the archive.
const ARCHIVE_ROOT: &str = "lindera-ipadic";
/// Everything the dictionary consists of, with its licence. Nothing else is taken from the
/// archive, so no name in it decides where a file is written.
const FILES: [&str; 10] = [
    "char_def.bin",
    "dict.trie",
    "dict.vals",
    "dict.valsidx",
    "dict.words",
    "dict.wordsidx",
    "matrix.mtx",
    "metadata.json",
    "unk.bin",
    "NOTICE.txt",
];
/// The largest file is 33 MB.
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;

/// Unpacks a downloaded dictionary into the folder `destination`, which appears only once it is
/// complete. Blocking.
pub fn install_dictionary(archive: &Path, destination: &Path) -> Result<(), LyricsTextError> {
    let staging = destination.with_extension("unpacking");
    remove_dir_if_present(&staging)?;
    fs::create_dir_all(&staging)?;
    let installed = unpack(archive, &staging).and_then(|()| {
        remove_dir_if_present(destination)?;
        Ok(fs::rename(&staging, destination)?)
    });
    if installed.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    installed
}

fn remove_dir_if_present(dir: &Path) -> io::Result<()> {
    match fs::remove_dir_all(dir) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn unpack(archive: &Path, into: &Path) -> Result<(), LyricsTextError> {
    let invalid = |e: zip::result::ZipError| LyricsTextError::Archive(e.to_string());
    let mut zip = zip::ZipArchive::new(File::open(archive)?).map_err(invalid)?;
    for name in FILES {
        let entry = zip
            .by_name(&format!("{ARCHIVE_ROOT}/{name}"))
            .map_err(|e| LyricsTextError::Archive(format!("{name}: {e}")))?;
        let mut file = File::create(into.join(name))?;
        let copied = io::copy(&mut entry.take(MAX_FILE_BYTES + 1), &mut file)?;
        if copied > MAX_FILE_BYTES {
            return Err(LyricsTextError::Archive(format!("{name} is too large")));
        }
        file.sync_all()?;
    }
    Ok(())
}

/// Reads Japanese lines with an installed dictionary. Opening one takes under a millisecond,
/// because its files are mapped rather than read, so there is no need to keep it around.
pub struct LyricsReader {
    segmenter: Segmenter,
}

impl LyricsReader {
    /// Blocking.
    pub fn open(dictionary: &Path) -> Result<Self, LyricsTextError> {
        let path = dictionary
            .to_str()
            .ok_or_else(|| LyricsTextError::Load("its path is not valid text".to_string()))?;
        let dictionary = load_dictionary(path).map_err(|e| LyricsTextError::Load(e.to_string()))?;
        Ok(Self {
            segmenter: Segmenter::new(Mode::Normal, dictionary, None),
        })
    }

    /// The words of a line; their texts join up to the line. Blocking.
    pub fn read(&self, line: &str) -> Result<Vec<LyricWord>, LyricsTextError> {
        let mut tokens = self
            .segmenter
            .segment(Cow::Borrowed(line))
            .map_err(|e| LyricsTextError::Read(e.to_string()))?;
        let morphemes: Vec<Morpheme> = tokens
            .iter_mut()
            .map(|token| Morpheme {
                range: token.byte_start..token.byte_end,
                details: token.details().iter().map(ToString::to_string).collect(),
            })
            .collect();
        Ok(join_words(line, &morphemes))
    }
}
