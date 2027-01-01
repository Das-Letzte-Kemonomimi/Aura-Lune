//! Japanese lyrics: how the kanji are read and where the words begin.
//!
//! The words and readings come from the IPADIC dictionary, which is downloaded on demand and
//! analysed with [Lindera](https://github.com/lindera/lindera). A reading is a best guess: songs
//! often sing a kanji in a way no dictionary lists.

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

mod dictionary;
mod furigana;
mod kana;
mod words;

pub use dictionary::{LyricsReader, install_dictionary};
pub use furigana::TextPart;
pub use words::LyricWord;

#[derive(Debug, thiserror::Error)]
pub enum LyricsTextError {
    /// The dictionary is missing, damaged or made for another version.
    #[error("Could not load the Japanese dictionary: {0}")]
    Load(String),
    #[error("Could not read the Japanese text: {0}")]
    Read(String),
    /// The downloaded archive does not hold the expected files.
    #[error("The Japanese dictionary archive is not valid: {0}")]
    Archive(String),
    #[error("Could not install the Japanese dictionary: {0}")]
    Io(#[from] std::io::Error),
}
