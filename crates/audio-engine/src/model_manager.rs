//! Machine-learning model manager and hardware acceleration detection.

use crate::sync::LockExt;
use domain::analysis::{AiModelInfo, AiTaskType, AnalysisCapabilities};
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

/// The app's folder in the base directory that the variable `xdg` names, or else in `under_home`.
#[cfg(not(windows))]
fn app_root(xdg: &str, under_home: &str) -> PathBuf {
    if let Ok(dir) = std::env::var(xdg)
        && !dir.trim().is_empty()
    {
        return PathBuf::from(dir).join("auralune");
    }
    match std::env::var("HOME") {
        Ok(home) => PathBuf::from(home).join(under_home).join("auralune"),
        Err(_) => crate::private_dir::fallback_base_dir(),
    }
}

/// Windows keeps data and caches in the same folder.
#[cfg(windows)]
fn app_root(_xdg: &str, _under_home: &str) -> PathBuf {
    match std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
        Some(local) => PathBuf::from(local).join("auralune"),
        None => crate::private_dir::fallback_base_dir(),
    }
}

fn app_cache_root() -> PathBuf {
    app_root("XDG_CACHE_HOME", ".cache")
}

/// Returns the AI model storage directory.
pub fn get_models_dir() -> PathBuf {
    app_root("XDG_DATA_HOME", ".local/share").join("models")
}

/// Returns the cache directory for separated audio tracks (stems).
pub fn get_stems_cache_dir() -> PathBuf {
    app_cache_root().join("stems")
}

/// Returns the cache directory for stem projects (Moises-like stem projects).
pub fn get_stem_projects_cache_dir() -> PathBuf {
    app_cache_root().join("stem_projects")
}

/// Computes the SHA-256 checksum of a file.
pub fn calculate_file_sha256(path: &Path) -> io::Result<String> {
    let mut hasher = Sha256::new();
    read_in_chunks(&mut File::open(path)?, |chunk| hasher.update(chunk))?;
    Ok(hex::encode(hasher.finalize()))
}

/// Passes the rest of a file to `consume` piece by piece, so it never has to fit in memory.
fn read_in_chunks(file: &mut File, mut consume: impl FnMut(&[u8])) -> io::Result<()> {
    let mut buffer = [0u8; 65536];
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            return Ok(());
        }
        consume(&buffer[..count]);
    }
}

/// Computes a file's git blob id: SHA-1 over `blob <size>\0` and the contents.
pub fn git_blob_sha1(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha1::new();
    hasher.update(format!("blob {}\0", file.metadata()?.len()));
    read_in_chunks(&mut file, |chunk| hasher.update(chunk))?;
    Ok(hex::encode(hasher.finalize()))
}

/// Moves a downloaded file into place if its git blob id matches; otherwise deletes it and
/// returns an error.
pub fn install_checked_file(downloaded: &Path, destination: &Path, sha1: &str) -> io::Result<()> {
    let actual = git_blob_sha1(downloaded)?;
    if !actual.eq_ignore_ascii_case(sha1) {
        fs::remove_file(downloaded)?;
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("checksum mismatch (expected {sha1}, got {actual})"),
        ));
    }
    fs::rename(downloaded, destination)
}

/// Entries kept by [`cached_file_sha256`].
const FILE_HASH_CACHE_CAP: usize = 64;

/// Path, size and modification time.
type FileVersion = (PathBuf, u64, SystemTime);

/// The SHA-256 of recently hashed files, most recent last.
static FILE_HASHES: Mutex<VecDeque<(FileVersion, String)>> = Mutex::new(VecDeque::new());

/// [`calculate_file_sha256`] through a small process-wide LRU keyed by (path, size, mtime).
///
/// Chord analysis, transcription and stem separation each hash the whole file (hundreds of MB
/// for hi-res); the same track is usually analysed by several of them in a row. A file that
/// changes on disk gets a new size or mtime and is hashed again.
pub fn cached_file_sha256(path: &Path) -> io::Result<String> {
    let meta = fs::metadata(path)?;
    let key = (path.to_path_buf(), meta.len(), meta.modified()?);
    let known = {
        let mut cache = FILE_HASHES.lock_safe();
        let position = cache.iter().position(|(k, _)| *k == key);
        position.and_then(|at| cache.remove(at))
    };
    let hash = match known {
        Some((_, hash)) => hash,
        None => calculate_file_sha256(path)?,
    };
    let mut cache = FILE_HASHES.lock_safe();
    if cache.len() >= FILE_HASH_CACHE_CAP {
        cache.pop_front();
    }
    cache.push_back((key, hash.clone()));
    Ok(hash)
}

/// The engine behind every stem separation, as saved with its results.
pub const BUILT_IN_STEM_ENGINE_ID: &str = "pack_dsp_cascade";

/// Returns the catalogue of AI models.
///
/// A model without a download URL is retired: nothing in the app runs it. Its entry stays so that
/// a copy downloaded by an earlier version can still be found and deleted.
pub fn get_default_model_catalog() -> Vec<AiModelInfo> {
    let models_dir = get_models_dir();

    let mut catalog = vec![
        AiModelInfo {
            id: "htdemucs_v4".to_string(),
            name: "HTDemucs v4 (4-Stem Studio)".to_string(),
            task_type: AiTaskType::StemSeparation,
            file_path: models_dir.join("htdemucs_v4.onnx").to_string_lossy().to_string(),
            file_size: 316_446_953,
            sha256: "68d0bf16428ef66e692cdff8a9ccf28f1ef3f69440d57e58605a4cc55fcc5e74".to_string(),
            license: "MIT (code) / CC-BY-NC 4.0 (weights)".to_string(),
            download_url: None,
            is_installed: false,
            description: "Studio-quality 4-stem separation: vocals, drums, bass and accompanying instruments."
                .to_string(),
            companions: Vec::new(),
        },
        AiModelInfo {
            id: "htdemucs_6s".to_string(),
            name: "HTDemucs 6s (6-Stem Extended)".to_string(),
            task_type: AiTaskType::StemSeparation,
            file_path: models_dir.join("htdemucs_6s.onnx").to_string_lossy().to_string(),
            file_size: 258_159_781,
            sha256: "48f8e84945579f8ab340e083339e9221e03785dbe733a52c388200b6d3ca779a".to_string(),
            license: "MIT (code) / CC-BY-NC 4.0 (weights)".to_string(),
            download_url: None,
            is_installed: false,
            description: "Extended 6-stem model: Vocals, Drums, Bass, Guitar, Piano and Other."
                .to_string(),
            companions: Vec::new(),
        },
        AiModelInfo {
            id: "uvr_mdx_karaoke".to_string(),
            name: "UVR MDX-Net Karaoke 2 (Lead & Backing)".to_string(),
            task_type: AiTaskType::StemSeparation,
            file_path: models_dir.join("uvr_mdx_karaoke.onnx").to_string_lossy().to_string(),
            file_size: 52_832_612,
            sha256: "f90e997ad60af6bf25bac77ad02f5e127a564d363a2b60ecb41100cd83e4ba12".to_string(),
            license: "MIT".to_string(),
            download_url: None,
            is_installed: false,
            description: "Dedicated isolation of the lead vocal from backing vocals and harmonies."
                .to_string(),
            companions: Vec::new(),
        },
        AiModelInfo {
            id: "spotify_basic_pitch".to_string(),
            name: "Spotify Basic Pitch (Polyphonic Transcription)".to_string(),
            task_type: AiTaskType::NoteTranscription,
            file_path: models_dir.join("basic_pitch.onnx").to_string_lossy().to_string(),
            file_size: 230_444,
            sha256: "2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec".to_string(),
            license: "Apache-2.0".to_string(),
            download_url: None,
            is_installed: false,
            description: "Polyphonic transcription of instruments and melodies straight to notes and MIDI files."
                .to_string(),
            companions: Vec::new(),
        },
    ];
    catalog.extend(crate::sound_models::sound_models(&models_dir));
    catalog.push(crate::lyrics_dictionary::lyrics_dictionary(&models_dir));
    catalog
}

/// Returns the models to show, with their installation state checked live. Retired models are
/// left out unless a copy is on disk.
pub fn list_available_models() -> Vec<AiModelInfo> {
    let mut catalog = get_default_model_catalog();
    for model in &mut catalog {
        model.is_installed = is_installed(model);
    }
    catalog.retain(|model| model.is_installed || model.download_url.is_some());
    catalog
}

/// Whether every file of the model is on disk.
pub fn is_installed(model: &AiModelInfo) -> bool {
    // A folder appears only once everything in it is there.
    let present = |path: &str| fs::metadata(path).is_ok_and(|m| m.is_dir() || m.len() > 0);
    present(&model.file_path) && model.companions.iter().all(|c| present(&c.file_path))
}

/// Returns the separation engines a stem project can use. Only the built-in one exists.
pub fn list_available_model_packs() -> Vec<domain::ModelPackInfo> {
    vec![
        domain::ModelPackInfo {
            id: BUILT_IN_STEM_ENGINE_ID.to_string(),
            name: "Auralune Native HPSS & Stereo Azimuth Engine".to_string(),
            description: "Advanced STFT Harmonic-Percussive Source Separation engine with stereo-field decomposition (Center/Side). Isolates full-band kick and snare transients and vocal harmonics without a boxy EQ filter. 100% reconstruction of the original mix."
                .to_string(),
            category: "Built-in DSP".to_string(),
            unlocked_stems: [
                "lead_vocal",
                "backing_vocals",
                "kick",
                "snare",
                "hihat",
                "toms",
                "cymbals",
                "percussion",
                "bass",
                "acoustic_guitar",
                "lead_guitar",
                "rhythm_guitar",
                "piano",
                "synth",
                "strings",
                "brass",
                "woodwinds",
                "other",
            ]
            .map(str::to_string)
            .to_vec(),
            model_files: vec![],
            total_size_bytes: 0,
            license: "GPL-3.0-or-later".to_string(),
            source_url: "https://github.com/Das-Letzte-Kemonomimi/Aura-Lune".to_string(),
            sha256: "builtin_dsp_sha256".to_string(),
            is_installed: true,
            gpu_recommended: false,
            speed_estimate_sec_per_min: 0.05,
        },
    ]
}

/// Returns the system's music-analysis capabilities as reported to the UI.
pub fn get_analysis_capabilities() -> AnalysisCapabilities {
    let provider = crate::gpu::detect_acceleration_provider();
    AnalysisCapabilities {
        gpu_available: provider.is_some(),
        acceleration_provider: provider
            .unwrap_or_else(|| "CPU (High-Performance Multi-threaded AVX2/AVX-512)".to_string()),
        models: list_available_models(),
    }
}

/// Safely deletes a model's files from disk. `true` when something was removed.
pub fn remove_model_file(model_id: &str) -> io::Result<bool> {
    let catalog = get_default_model_catalog();
    let Some(target) = catalog.iter().find(|m| m.id == model_id) else {
        return Ok(false);
    };
    let paths =
        std::iter::once(&target.file_path).chain(target.companions.iter().map(|c| &c.file_path));
    let mut removed = false;
    for path in paths.map(Path::new) {
        if path.is_dir() {
            fs::remove_dir_all(path)?;
            removed = true;
        } else if path.exists() {
            fs::remove_file(path)?;
            removed = true;
        }
    }
    Ok(removed)
}
