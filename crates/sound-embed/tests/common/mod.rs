//! Helpers shared by the tests: test tones, a tiny vocabulary and stand-in models.

#![allow(dead_code)]

use sound_embed::SAMPLE_RATE;
use std::path::PathBuf;

pub fn tone(hz: f32, samples: usize) -> Vec<f32> {
    (0..samples)
        .map(|i| (std::f32::consts::TAU * hz * i as f32 / SAMPLE_RATE as f32).sin() * 0.5)
        .collect()
}

pub const VOCAB: &str = r#"{"<s>":0,"<pad>":1,"</s>":2,"<unk>":3,
    "r":4,"a":5,"i":6,"n":7,"Ġ":8,"ra":9,"rain":10,"in":11}"#;
pub const MERGES: &str = "#version: 0.2\nr a\ni n\nra in\n";

/// A file in the temporary directory that is removed when dropped.
pub struct TempFile(pub PathBuf);

impl TempFile {
    pub fn new(name: &str, contents: &[u8]) -> Self {
        let path = std::env::temp_dir().join(format!("sound-embed-{}-{name}", std::process::id()));
        std::fs::write(&path, contents).expect("write temporary file");
        Self(path)
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}
