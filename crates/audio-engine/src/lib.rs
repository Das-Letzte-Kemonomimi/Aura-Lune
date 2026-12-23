pub mod analysis;
mod debounce;
pub mod device;
pub mod dsp_node;
pub mod dsp_resync;
pub mod error;
mod fft;
pub mod gpu;
pub mod hpss;
pub mod metadata_editor;
pub mod model_manager;
mod pads;
pub mod pipeline;
pub mod private_dir;
pub mod rt;
pub mod rt_cell;
pub mod sound_models;
pub mod spectrum;
pub mod spectrum_sync;
pub mod stem_separator;
pub mod sync;
pub mod transcoder;
pub mod uri;
mod wav;

pub use analysis::{
    analyze_audio_file, analyze_track_chords_and_grid, analyze_track_key_bpm,
    analyze_track_replaygain, analyze_track_transcription, analyze_waveform_and_silence,
    chord_emissions, decode_complete_for_analysis, decode_snippet_for_analysis, decode_sound_clip,
    decode_stereo_for_stems, detect_chords_from_samples, detect_chords_with_grid,
    detect_notes_from_samples, detect_silence_bounds, export_chords_to_chordpro,
    export_chords_to_json, export_chords_to_text, export_transcription_to_json,
    export_transcription_to_midi, extract_beat_grid, extract_chroma_frame,
    extract_track_waveform_spectrum, generate_chord_templates, midi_pitch_to_name,
    parse_chord_symbol, viterbi_smooth_chords, write_replaygain_tags_to_file, ChordDef, FileReport,
    ReplayGainAnalysisResult, SpectralWaveformAccumulator, TrackKeyBpm, WaveformAccumulator,
    WaveformAndSilence, CHORD_ANALYZER_VERSION, SOUND_CLIP_SAMPLE_RATE,
    TRANSCRIPTION_ANALYZER_VERSION, WAVEFORM_ANALYZER_VERSION,
};
pub use device::DeviceManager;
pub use error::{AnalysisError, AudioEngineError, TagError};
pub use metadata_editor::{read_track_metadata, write_track_metadata, TrackMetadataFullDto};
pub use model_manager::{
    cached_file_sha256, calculate_file_sha256, get_analysis_capabilities,
    get_default_model_catalog, get_model_packs_catalog, get_models_dir,
    get_stem_projects_cache_dir, get_stems_cache_dir, git_blob_sha1, install_checked_file,
    is_installed, list_available_model_packs, list_available_models, remove_model_file,
};
pub use pipeline::{
    AudioEngine, BeforeNextHook, EngineStatusSnapshot, PlayerEvent, ResolvedSourceUri,
    StreamUriResolver,
};
pub use stem_separator::{write_wav_file, write_wav_file_stereo, StemSeparator};
pub use transcoder::Transcoder;
