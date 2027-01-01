#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

pub mod analyser;
pub mod analysis;
mod debounce;
pub mod device;
mod download_tags;
pub mod dsp_node;
pub mod dsp_resync;
mod elements;
mod error;
mod fft;
mod gpu;
mod hpss;
pub mod lyrics_dictionary;
mod metadata_editor;
pub mod model_manager;
pub mod pipeline;
pub mod private_dir;
pub mod rt;
pub mod rt_cell;
mod self_test;
pub mod sound_models;
pub mod spectrum;
pub mod stem_separator;
pub mod sync;
mod tag_file;
mod transcoder;
pub mod uri;
mod wav;

pub use analysis::{
    CHORD_ANALYZER_VERSION, FileReport, MeasuredKeyBpm, ReplayGainAnalysisResult,
    SOUND_CLIP_SAMPLE_RATE, SpectralWaveformAccumulator, TRANSCRIPTION_ANALYZER_VERSION,
    TrackKeyBpm, WAVEFORM_ANALYZER_VERSION, WaveformDecode, WaveformDetail, analyze_audio_file,
    analyze_track_chords_and_grid, analyze_track_key_bpm, analyze_track_replaygain,
    analyze_track_transcription, analyze_waveform_and_silence, decode_snippet_for_analysis,
    decode_sound_clip, decode_stereo_for_stems, detect_silence_bounds, export_chords_to_chordpro,
    export_chords_to_json, export_chords_to_text, export_transcription_to_midi,
    extract_track_waveform_spectrum, measure_track_key_bpm, parse_chord_symbol,
    write_replaygain_tags_to_file,
};
pub use device::DeviceManager;
pub use download_tags::{DownloadTags, write_download_tags};
pub use error::{AnalysisError, AudioEngineError, TagError};
pub use metadata_editor::{TrackMetadataFullDto, read_track_metadata, write_track_metadata};
pub use model_manager::{
    BUILT_IN_STEM_ENGINE_ID, cached_file_sha256, calculate_file_sha256, get_analysis_capabilities,
    get_default_model_catalog, get_stem_projects_cache_dir, git_blob_sha1, install_checked_file,
    is_installed, list_available_model_packs, list_available_models, remove_model_file,
};
pub use pipeline::{AudioEngine, EngineStatusSnapshot, EosTicket, PlayerEvent, ResolvedSourceUri};
pub use self_test::{test_dsp_engine, test_processor};
pub use stem_separator::{StemSeparator, write_wav_file, write_wav_file_stereo};
pub use transcoder::{Transcoder, WhenTaken};
