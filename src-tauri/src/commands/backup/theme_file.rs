//! Theme files: a backup that holds a single theme and its wallpaper.

use super::archive::{Backup, InterfacePreferences, OpenedBackup, THEME_EXTENSION};
use super::{checked_destination, media, write_backup_file};
use crate::commands::error::CommandError;
use domain::Theme;
use serde::Serialize;
use std::path::PathBuf;
use storage::{BackupContents, Database, ThemesPart};

/// Copies of one theme a listener may have before importing it is refused.
const MAX_COPIES: usize = 100;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ImportedThemeDto {
    pub theme: Theme,
    /// The file names a wallpaper but has no usable copy of it.
    pub wallpaper_missing: bool,
}

/// Writes one theme to `destination` and returns the path of the file.
pub async fn export_theme_file(
    db: &Database,
    data_dir: PathBuf,
    theme_id: &str,
    destination: PathBuf,
) -> Result<String, CommandError> {
    let theme = db
        .get_theme(theme_id)
        .await?
        .ok_or_else(|| CommandError::not_found(format!("Theme '{theme_id}' does not exist")))?;
    let backup = Backup {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        created_at: crate::clock::since_epoch().as_secs() as i64,
        contents: BackupContents {
            themes: Some(ThemesPart {
                active: None,
                themes: vec![theme],
            }),
            ..BackupContents::default()
        },
        interface: InterfacePreferences::default(),
    };
    tokio::task::spawn_blocking(move || {
        let target = checked_destination(destination, THEME_EXTENSION)?;
        write_backup_file(&target, &backup, &data_dir)?;
        Ok(target.display().to_string())
    })
    .await?
}

/// Adds the theme of a file and makes it the active one. A different theme that already has its id
/// is kept: the new one then gets an id and a name of its own.
pub async fn import_theme_file(
    db: &Database,
    data_dir: PathBuf,
    path: PathBuf,
) -> Result<ImportedThemeDto, CommandError> {
    let (themes, lost_media) = tokio::task::spawn_blocking(move || {
        let mut opened = OpenedBackup::open(&path)?;
        let themes = opened.backup.contents.themes.take().unwrap_or_default();
        if themes.themes.len() != 1 {
            return Err(CommandError::validation(
                "This file does not hold a single theme. Use Restore backup for a whole backup.",
            ));
        }
        themes.themes[0].validate()?;
        opened.backup.interface = InterfacePreferences::default();
        opened.backup.contents = BackupContents {
            themes: Some(themes),
            ..BackupContents::default()
        };
        let lost = media::restore_media(&mut opened, &data_dir)?;
        Ok::<_, CommandError>((opened.backup.contents.themes.unwrap_or_default(), lost))
    })
    .await??;
    let Some(original) = themes.themes.into_iter().next() else {
        return Err(CommandError::internal("The theme got lost on import"));
    };

    let theme = add_theme(db, original).await?;
    db.set_app_setting("active_theme_id", &theme.id).await?;
    Ok(ImportedThemeDto {
        theme,
        wallpaper_missing: lost_media > 0,
    })
}

/// Saves `original` under the first free id. A copy that is already here is used as it is.
async fn add_theme(db: &Database, original: Theme) -> Result<Theme, CommandError> {
    for number in 1..=MAX_COPIES {
        let mut theme = original.clone();
        if number > 1 {
            theme.id = format!("{}-{number}", original.id);
            theme.name = format!("{} ({number})", original.name);
        }
        match db.get_theme(&theme.id).await? {
            Some(existing) if existing == theme => return Ok(theme),
            Some(_) => {}
            None => {
                db.save_theme(&theme).await?;
                return Ok(theme);
            }
        }
    }
    Err(CommandError::validation(
        "There are too many copies of this theme. Delete some first.",
    ))
}
