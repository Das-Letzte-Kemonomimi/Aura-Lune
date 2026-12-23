//! Catalogue entry of the Japanese dictionary behind furigana and romaji.
//!
//! IPADIC as built by Lindera, whose format changes between versions: the version here must be the
//! one of `lindera` in the root `Cargo.toml`. The `lyrics-text` crate unpacks and reads it.

use domain::analysis::{AiModelInfo, AiTaskType};
use std::path::Path;

pub const LYRICS_DICTIONARY_ID: &str = "ipadic";

/// The version is in the name, so a new one is offered again instead of failing to load.
const FOLDER: &str = "ipadic_7_4_2";

/// `file_path` is the folder the archive is unpacked into.
pub(crate) fn lyrics_dictionary(models_dir: &Path) -> AiModelInfo {
    AiModelInfo {
        id: LYRICS_DICTIONARY_ID.to_string(),
        name: "IPADIC (Japanese Dictionary)".to_string(),
        task_type: AiTaskType::LyricsReading,
        file_path: models_dir.join(FOLDER).to_string_lossy().to_string(),
        file_size: 10_519_913,
        sha256: "351e03fb1b03381e61c44166dfb1b6b496c016a69d8c261b2cfe19d3a30b6446".to_string(),
        license: "IPADIC (NAIST, ICOT)".to_string(),
        download_url: Some(
            "https://github.com/lindera/lindera/releases/download/v7.4.2/lindera-ipadic-7.4.2.zip"
                .to_string(),
        ),
        is_installed: false,
        description: "Reads the kanji in Japanese lyrics, for furigana and romaji.".to_string(),
        companions: Vec::new(),
    }
}
