//! Sound embeddings: turns a clip of audio, or a short description, into a vector in the same
//! space, so songs can be compared with each other and with words.
//!
//! The model is [CLAP](https://huggingface.co/laion/larger_clap_music_and_speech) (Apache-2.0),
//! run locally from its ONNX export with `tract`. This crate knows nothing about files in the
//! library: it takes samples or text and returns unit-length vectors.

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

mod frontend;
mod model;
mod tokenizer;

pub use frontend::{FRAMES, MEL_BANDS, MelFrontend, SAMPLE_RATE, WINDOW_SAMPLES};
pub use model::{AudioEncoder, TextEncoder};
pub use tokenizer::Tokenizer;

#[derive(Debug, thiserror::Error)]
pub enum EmbedError {
    /// A model or tokenizer file is missing, damaged or not what this crate expects.
    #[error("Could not load the sound model: {0}")]
    Load(String),
    #[error("The sound model failed to run: {0}")]
    Run(String),
    #[error("Nothing to analyse: {0}")]
    EmptyInput(&'static str),
}
