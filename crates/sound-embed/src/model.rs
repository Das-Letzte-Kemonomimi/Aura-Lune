//! Runs CLAP's two ONNX encoders with `tract`, on one CPU thread.

use crate::frontend::{MelFrontend, FRAMES, MEL_BANDS};
use crate::tokenizer::{Tokenizer, PAD_ID};
use crate::EmbedError;
use std::path::Path;
use std::sync::Arc;
use tract_onnx::prelude::*;

/// Tokens of a description; anything longer is cut.
const TEXT_TOKENS: usize = 64;

type Plan = Arc<TypedRunnableModel>;

fn load_error(error: TractError) -> EmbedError {
    EmbedError::Load(format!("{error:#}"))
}

fn run_error(error: TractError) -> EmbedError {
    EmbedError::Run(format!("{error:#}"))
}

fn open(path: &Path) -> Result<InferenceModel, EmbedError> {
    tract_onnx::onnx()
        // The exports describe inner tensors with symbolic sizes that the fixed input
        // shapes already determine.
        .with_ignore_value_info(true)
        .model_for_path(path)
        .map_err(load_error)
}

fn compile(model: InferenceModel) -> Result<Plan, EmbedError> {
    let typed = model.into_typed().map_err(load_error)?;
    // Optimising only makes it faster, so a graph the optimiser cannot handle still runs.
    let ready = match typed.clone().into_optimized() {
        Ok(optimised) => optimised,
        Err(e) => {
            tracing::warn!("Running the sound model unoptimised: {e:#}");
            typed
        }
    };
    ready.into_runnable().map_err(load_error)
}

/// The output called `name`, or the first one, scaled to unit length.
fn run(plan: &Plan, inputs: TVec<TValue>) -> Result<Vec<f32>, EmbedError> {
    let outputs = plan.run(inputs).map_err(run_error)?;
    let output = outputs
        .first()
        .ok_or_else(|| EmbedError::Run("the model has no output".to_string()))?;
    let values = output.cast_to::<f32>().map_err(run_error)?.into_owned();
    let values = values.view();
    normalise(values.as_slice::<f32>().map_err(run_error)?)
}

fn normalise(values: &[f32]) -> Result<Vec<f32>, EmbedError> {
    let length = values
        .iter()
        .map(|v| f64::from(*v).powi(2))
        .sum::<f64>()
        .sqrt();
    if !length.is_finite() || length == 0.0 {
        return Err(EmbedError::Run(
            "the model returned no direction".to_string(),
        ));
    }
    Ok(values
        .iter()
        .map(|v| (f64::from(*v) / length) as f32)
        .collect())
}

/// Audio clip → embedding.
pub struct AudioEncoder {
    plan: Plan,
    frontend: MelFrontend,
}

impl AudioEncoder {
    pub fn load(model: &Path) -> Result<Self, EmbedError> {
        let model = open(model)?
            .with_input_fact(0, f32::fact([1, 1, FRAMES, MEL_BANDS]).into())
            .map_err(load_error)?;
        Ok(Self {
            plan: compile(model)?,
            frontend: MelFrontend::new(),
        })
    }

    /// The embedding of a 48 kHz mono clip. Only its first 10 seconds are used.
    pub fn embed(&self, samples: &[f32]) -> Result<Vec<f32>, EmbedError> {
        if samples.is_empty() {
            return Err(EmbedError::EmptyInput("the clip has no audio"));
        }
        let mel = self.frontend.log_mel(samples);
        let input = Tensor::from_shape(&[1, 1, FRAMES, MEL_BANDS], &mel).map_err(run_error)?;
        run(&self.plan, tvec!(input.into()))
    }
}

/// Description → embedding in the same space as the audio.
pub struct TextEncoder {
    plan: Plan,
    tokenizer: Tokenizer,
    /// Per model input: whether it takes the attention mask (otherwise the token ids).
    is_mask: Vec<bool>,
}

impl TextEncoder {
    pub fn load(model: &Path, vocab: &Path, merges: &Path) -> Result<Self, EmbedError> {
        let tokenizer = Tokenizer::from_files(vocab, merges)?;
        let mut model = open(model)?;
        let is_mask: Vec<bool> = model
            .input_outlets()
            .map_err(load_error)?
            .iter()
            .map(|outlet| model.node(outlet.node).name.contains("mask"))
            .collect();
        for index in 0..is_mask.len() {
            model = model
                .with_input_fact(index, i64::fact([1, TEXT_TOKENS]).into())
                .map_err(load_error)?;
        }
        Ok(Self {
            plan: compile(model)?,
            tokenizer,
            is_mask,
        })
    }

    pub fn embed(&self, text: &str) -> Result<Vec<f32>, EmbedError> {
        if text.trim().is_empty() {
            return Err(EmbedError::EmptyInput("the description is empty"));
        }
        let mut ids = self.tokenizer.encode(text, TEXT_TOKENS);
        let used = ids.len();
        ids.resize(TEXT_TOKENS, PAD_ID);
        let mask: Vec<i64> = (0..TEXT_TOKENS).map(|i| i64::from(i < used)).collect();
        let inputs = self
            .is_mask
            .iter()
            .map(|is_mask| {
                let data = if *is_mask { &mask } else { &ids };
                Tensor::from_shape(&[1, TEXT_TOKENS], data)
                    .map(TValue::from)
                    .map_err(run_error)
            })
            .collect::<Result<TVec<TValue>, _>>()?;
        run(&self.plan, inputs)
    }
}
