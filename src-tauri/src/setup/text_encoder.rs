//! The model that turns a description into an embedding, kept loaded between requests.

use crate::commands::error::CommandError;
use audio_engine::sound_models::{installed_model, TEXT_MODEL_ID};
use sound_embed::TextEncoder;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

/// Loading takes seconds and the model hundreds of megabytes, so it stays for the next few
/// descriptions but not forever.
const KEEP_LOADED: Duration = Duration::from_secs(5 * 60);

struct Loaded {
    /// The file it came from; another one means that the model was installed anew.
    file: String,
    encoder: Arc<TextEncoder>,
    last_used: Instant,
}

/// Holds the text model while descriptions are being tried out.
#[derive(Default)]
pub struct TextEncoderCache {
    loaded: Mutex<Option<Loaded>>,
}

impl TextEncoderCache {
    /// The embedding of a description, or `None` without the text model. Blocks, so call it from
    /// `spawn_blocking`.
    pub fn embed(self: &Arc<Self>, text: &str) -> Result<Option<Vec<f32>>, CommandError> {
        let Some(encoder) = self.encoder()? else {
            return Ok(None);
        };
        Ok(Some(encoder.embed(text)?))
    }

    fn encoder(self: &Arc<Self>) -> Result<Option<Arc<TextEncoder>>, CommandError> {
        // Held while loading, so two requests at once load the model only once.
        let mut loaded = self.loaded.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(model) = installed_model(TEXT_MODEL_ID) else {
            *loaded = None;
            return Ok(None);
        };
        let encoder = match loaded.take().filter(|kept| kept.file == model.file_path) {
            Some(kept) => kept.encoder,
            None => {
                let [vocab, merges] = model.companions.as_slice() else {
                    return Err(CommandError::internal("The text model has no tokenizer"));
                };
                Arc::new(TextEncoder::load(
                    Path::new(&model.file_path),
                    Path::new(&vocab.file_path),
                    Path::new(&merges.file_path),
                )?)
            }
        };
        *loaded = Some(Loaded {
            file: model.file_path,
            encoder: encoder.clone(),
            last_used: Instant::now(),
        });
        let cache = Arc::downgrade(self);
        tokio::spawn(async move {
            tokio::time::sleep(KEEP_LOADED).await;
            if let Some(cache) = cache.upgrade() {
                cache.unload_when_idle();
            }
        });
        Ok(Some(encoder))
    }

    fn unload_when_idle(&self) {
        let mut loaded = self.loaded.lock().unwrap_or_else(PoisonError::into_inner);
        if loaded
            .as_ref()
            .is_some_and(|kept| kept.last_used.elapsed() >= KEEP_LOADED)
        {
            *loaded = None;
        }
    }
}
