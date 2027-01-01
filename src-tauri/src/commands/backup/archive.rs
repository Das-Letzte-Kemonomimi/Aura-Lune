//! The backup file: a ZIP with one JSON file per part and the pictures they use.
//!
//! ```text
//! manifest.json            format, app version, date, parts
//! tracks.json              the songs the parts refer to by index
//! settings.json, sound.json, themes.json, playlists.json, favourites.json, plays.json
//! media/<folder>/<sha256>.<ext>
//! ```
//!
//! A backup may come from anywhere. Only the names above are read, every entry has a size limit,
//! and nothing from the archive decides where a file is written.

use super::legacy;
use super::media::{MediaFile, copy_into_archive, wanted_media};
use crate::commands::error::CommandError;
use crate::commands::paths::ensure_readable;
use crate::fs_util::StagedFile;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{Read, Seek, Write};
use std::path::Path;
use storage::{BackupContents, BackupPart, SoundPart};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const BACKUP_EXTENSION: &str = "auralune-backup";
pub const THEME_EXTENSION: &str = "auralune-theme";
/// What a listener may pick to restore; `json` is what older versions exported.
pub const RESTORE_EXTENSIONS: &[&str] = &[BACKUP_EXTENSION, THEME_EXTENSION, "json"];

const FORMAT: u32 = 1;
const MANIFEST_NAME: &str = "manifest.json";
const TRACKS_NAME: &str = "tracks.json";
/// Data files plus pictures; no real backup comes close.
const MAX_ENTRIES: usize = 20_000;
/// A listening history of a million plays stays below this.
const MAX_JSON_BYTES: u64 = 512 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
/// Prefix of everything the UI keeps in its own storage.
const PREFERENCE_PREFIX: &str = "auralune_";
const MAX_PREFERENCE_BYTES: usize = 1024 * 1024;

/// Preferences the UI keeps in the web view's storage, by the part they belong to.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct InterfacePreferences {
    pub settings: BTreeMap<String, String>,
    pub sound: BTreeMap<String, String>,
}

impl InterfacePreferences {
    /// Drops the preferences of parts that are not among `parts`.
    pub(super) fn keep_only(&mut self, parts: &BTreeSet<BackupPart>) {
        if !parts.contains(&BackupPart::Settings) {
            self.settings.clear();
        }
        if !parts.contains(&BackupPart::Sound) {
            self.sound.clear();
        }
    }
    /// Drops everything that cannot be a preference of this app.
    pub fn cleaned(mut self) -> Self {
        for preferences in [&mut self.settings, &mut self.sound] {
            preferences.retain(|key, value| {
                key.starts_with(PREFERENCE_PREFIX)
                    && domain::paths::is_safe_file_token(key)
                    && value.len() <= MAX_PREFERENCE_BYTES
            });
        }
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PartInfo {
    pub part: BackupPart,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Manifest {
    format: u32,
    app_version: String,
    /// Unix seconds.
    created_at: i64,
    parts: Vec<PartInfo>,
}

/// `settings.json`.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct SettingsFile {
    app: BTreeMap<String, String>,
    interface: BTreeMap<String, String>,
}

/// `sound.json`.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct SoundFile {
    #[serde(flatten)]
    sound: SoundPart,
    interface: BTreeMap<String, String>,
}

/// A backup without its pictures.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Backup {
    pub app_version: String,
    /// Unix seconds.
    pub created_at: i64,
    pub contents: BackupContents,
    pub interface: InterfacePreferences,
}

impl Backup {
    pub fn part_infos(&self) -> Vec<PartInfo> {
        let count = |part| {
            let interface = match part {
                BackupPart::Settings => self.interface.settings.len(),
                BackupPart::Sound => self.interface.sound.len(),
                _ => 0,
            };
            Some(PartInfo {
                part,
                count: self.contents.count(part)? + interface,
            })
        };
        BackupPart::ALL.into_iter().filter_map(count).collect()
    }
}

pub(super) fn damaged(reason: impl std::fmt::Display) -> CommandError {
    CommandError::validation(format!("The backup file is damaged: {reason}"))
}

fn part_file_name(part: BackupPart) -> String {
    format!("{}.json", part.as_str())
}

fn write_json<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    name: &str,
    value: &impl Serialize,
) -> Result<(), CommandError> {
    let json = serde_json::to_vec(value)?;
    if json.len() as u64 > MAX_JSON_BYTES {
        return Err(CommandError::validation(format!(
            "Too much data for a backup: {name} is larger than {} MB",
            MAX_JSON_BYTES / (1024 * 1024)
        )));
    }
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file(name, options)?;
    zip.write_all(&json)
        .map_err(|e| CommandError::from(e).context("Failed to write the backup"))
}

fn write_part<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    backup: &Backup,
    part: BackupPart,
) -> Result<(), CommandError> {
    let contents = &backup.contents;
    let name = part_file_name(part);
    match part {
        BackupPart::Settings => write_json(
            zip,
            &name,
            &SettingsFile {
                app: contents.settings.clone().unwrap_or_default(),
                interface: backup.interface.settings.clone(),
            },
        ),
        BackupPart::Sound => write_json(
            zip,
            &name,
            &SoundFile {
                sound: contents.sound.clone().unwrap_or_default(),
                interface: backup.interface.sound.clone(),
            },
        ),
        BackupPart::Themes => write_json(zip, &name, &contents.themes),
        BackupPart::Playlists => write_json(zip, &name, &contents.playlists),
        BackupPart::Favourites => write_json(zip, &name, &contents.favourites),
        BackupPart::Plays => write_json(zip, &name, &contents.plays),
    }
}

/// Writes `backup` and the pictures it uses from `data_dir` to `target`, a path the caller has
/// checked. An existing file is replaced only once the new one is complete. Returns its size.
pub fn write_backup_file(
    target: &Path,
    backup: &Backup,
    data_dir: &Path,
) -> Result<u64, CommandError> {
    let staged = StagedFile::beside(target);
    let file = File::create(staged.path())
        .map_err(|e| CommandError::from(e).context("Failed to create the backup file"))?;
    let mut zip = ZipWriter::new(file);
    let manifest = Manifest {
        format: FORMAT,
        app_version: backup.app_version.clone(),
        created_at: backup.created_at,
        parts: backup.part_infos(),
    };
    write_json(&mut zip, MANIFEST_NAME, &manifest)?;
    write_json(&mut zip, TRACKS_NAME, &backup.contents.tracks)?;
    for part in backup.contents.parts() {
        write_part(&mut zip, backup, part)?;
    }
    for media in wanted_media(&backup.contents, &backup.interface) {
        copy_into_archive(&mut zip, &media, data_dir)?;
    }

    let file = zip.finish()?;
    file.sync_all()
        .map_err(|e| CommandError::from(e).context("Failed to write the backup file"))?;
    let size = file.metadata()?.len();
    drop(file);
    staged
        .persist(target)
        .map_err(|e| CommandError::from(e).context("Failed to write the backup file"))?;
    Ok(size)
}

fn parse<T: DeserializeOwned>(name: &str, json: &[u8]) -> Result<T, CommandError> {
    serde_json::from_slice(json).map_err(|e| damaged(format!("{name}: {e}")))
}

/// Reads at most `limit` bytes: the size an archive states for an entry cannot be trusted.
fn read_limited(name: &str, reader: impl Read, limit: u64) -> Result<Vec<u8>, CommandError> {
    let mut bytes = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| damaged(format!("{name}: {e}")))?;
    if bytes.len() as u64 > limit {
        return Err(damaged(format!("{name} is too large")));
    }
    Ok(bytes)
}

/// An opened backup file. Its pictures stay in the archive until a restore asks for them.
pub struct OpenedBackup {
    pub backup: Backup,
    archive: Option<ZipArchive<File>>,
}

impl OpenedBackup {
    /// Opens a file the listener picked, also one an older version exported.
    pub fn open(path: &Path) -> Result<Self, CommandError> {
        let resolved = ensure_readable(path, RESTORE_EXTENSIONS)?;
        let file = File::open(&resolved)
            .map_err(|e| CommandError::from(e).context("Failed to open the backup file"))?;
        if domain::paths::has_allowed_extension(&resolved, &["json"]) {
            let json = read_limited("the file", file, MAX_JSON_BYTES)?;
            return Ok(Self {
                backup: legacy::parse_backup(&json)?,
                archive: None,
            });
        }

        let mut archive = ZipArchive::new(file).map_err(damaged)?;
        if archive.len() > MAX_ENTRIES {
            return Err(damaged("it has too many entries"));
        }
        let backup = read_data(&mut archive)?;
        Ok(Self {
            backup,
            archive: Some(archive),
        })
    }

    /// The bytes of a picture, not verified yet. `None` when the backup does not have it.
    pub(super) fn media_reader(&mut self, media: &MediaFile) -> Option<impl Read + '_> {
        self.archive
            .as_mut()?
            .by_name(&media.archive_name())
            .ok()
            .filter(zip::read::ZipFile::is_file)
    }
}

fn read_entry<T: DeserializeOwned>(
    archive: &mut ZipArchive<File>,
    name: &str,
    limit: u64,
) -> Result<T, CommandError> {
    let entry = archive
        .by_name(name)
        .map_err(|e| damaged(format!("{name}: {e}")))?;
    parse(name, &read_limited(name, entry, limit)?)
}

fn read_data(archive: &mut ZipArchive<File>) -> Result<Backup, CommandError> {
    /// The one field every format has: a later one may change all others.
    #[derive(Deserialize)]
    struct Format {
        format: u32,
    }
    let value: serde_json::Value = read_entry(archive, MANIFEST_NAME, MAX_MANIFEST_BYTES)?;
    let Format { format } = serde_json::from_value(value.clone())
        .map_err(|e| damaged(format!("{MANIFEST_NAME}: {e}")))?;
    if format > FORMAT {
        return Err(CommandError::validation(
            "This backup was made by a newer version of Aura-Lune. Update the app to restore it.",
        ));
    }
    let manifest: Manifest =
        serde_json::from_value(value).map_err(|e| damaged(format!("{MANIFEST_NAME}: {e}")))?;

    let mut backup = Backup {
        app_version: manifest.app_version,
        created_at: manifest.created_at,
        ..Backup::default()
    };
    let contents = &mut backup.contents;
    contents.tracks = read_entry(archive, TRACKS_NAME, MAX_JSON_BYTES)?;
    for part in manifest.parts.iter().map(|info| info.part) {
        let name = part_file_name(part);
        match part {
            BackupPart::Settings => {
                let file: SettingsFile = read_entry(archive, &name, MAX_JSON_BYTES)?;
                contents.settings = Some(file.app);
                backup.interface.settings = file.interface;
            }
            BackupPart::Sound => {
                let file: SoundFile = read_entry(archive, &name, MAX_JSON_BYTES)?;
                contents.sound = Some(file.sound);
                backup.interface.sound = file.interface;
            }
            BackupPart::Themes => {
                contents.themes = Some(read_entry(archive, &name, MAX_JSON_BYTES)?);
            }
            BackupPart::Playlists => {
                contents.playlists = Some(read_entry(archive, &name, MAX_JSON_BYTES)?);
            }
            BackupPart::Favourites => {
                contents.favourites = Some(read_entry(archive, &name, MAX_JSON_BYTES)?);
            }
            BackupPart::Plays => {
                contents.plays = Some(read_entry(archive, &name, MAX_JSON_BYTES)?);
            }
        }
    }
    let track_count = backup.contents.tracks.len();
    if backup
        .contents
        .used_tracks()
        .last()
        .is_some_and(|&index| index >= track_count)
    {
        return Err(damaged("it refers to a song it does not contain"));
    }
    backup.interface = std::mem::take(&mut backup.interface).cleaned();
    Ok(backup)
}
