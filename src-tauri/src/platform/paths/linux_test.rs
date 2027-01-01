use super::*;

const HOME: &str = "/home/ala";

fn music(config: &str) -> Option<PathBuf> {
    parse_user_dir(config, "XDG_MUSIC_DIR", Path::new(HOME))
}

fn dirs(home: &Path, config: &str) -> UserDirs {
    UserDirs {
        home: Some(home.to_path_buf()),
        config: config.to_string(),
        env: |_| None,
    }
}

#[test]
fn a_localized_folder_is_read_from_the_file() {
    let config = r#"# This file is written by xdg-user-dirs-update
XDG_DOWNLOAD_DIR="$HOME/Pobrane"
#XDG_MUSIC_DIR="$HOME/Commented"
  XDG_MUSIC_DIR = "$HOME/Muzyka"
"#;
    assert_eq!(music(config), Some(PathBuf::from("/home/ala/Muzyka")));
    assert_eq!(
        parse_user_dir(config, "XDG_PICTURES_DIR", Path::new(HOME)),
        None
    );
}

#[test]
fn values_may_be_absolute_and_escaped() {
    for (value, expected) in [
        (r#""/mnt/data/Music""#, "/mnt/data/Music"),
        (
            r#""$HOME/My \"best\" \$ongs\\x""#,
            r#"/home/ala/My "best" $ongs\x"#,
        ),
        (r#""$HOME/Musik/""#, "/home/ala/Musik"),
        (r#""$HOME//Musik" # mine"#, "/home/ala/Musik"),
    ] {
        let config = format!("XDG_MUSIC_DIR={value}");
        assert_eq!(music(&config), Some(PathBuf::from(expected)), "{value}");
    }
}

#[test]
fn relative_and_malformed_values_are_ignored() {
    for value in [
        r#""Muzyka""#,
        r#""$HOMEMuzyka""#,
        r#""$OTHER/Muzyka""#,
        "$HOME/Muzyka",
        r#""$HOME/Muzyka"#,
        r#""$HOME/Muzyka\"#,
        r#""""#,
        "",
    ] {
        let config = format!("XDG_MUSIC_DIR={value}");
        assert_eq!(music(&config), None, "{value}");
    }
}

#[test]
fn the_home_folder_itself_means_there_is_no_such_folder() {
    for value in ["$HOME", "$HOME/", "/home/ala", "/home/ala/"] {
        let config = format!("XDG_MUSIC_DIR=\"{value}\"");
        assert_eq!(music(&config), None, "{value}");
        let folder = dirs(Path::new(HOME), &config).get("XDG_MUSIC_DIR", "Music");
        assert_eq!(folder, Some(PathBuf::from("/home/ala/Music")), "{value}");
    }
}

#[test]
fn the_last_valid_line_counts() {
    let config = "XDG_MUSIC_DIR=\"$HOME/A\"\nXDG_MUSIC_DIR=\"$HOME/B\"\nXDG_MUSIC_DIR=\"C\"\n";
    assert_eq!(music(config), Some(PathBuf::from("/home/ala/B")));
}

#[test]
fn the_environment_comes_before_the_file() {
    let config = r#"XDG_MUSIC_DIR="$HOME/Muzyka""#;
    let mut dirs = dirs(Path::new(HOME), config);
    let localized = PathBuf::from("/home/ala/Muzyka");
    assert_eq!(dirs.get("XDG_MUSIC_DIR", "Music"), Some(localized.clone()));

    dirs.env = |_| Some(OsString::new());
    assert_eq!(dirs.get("XDG_MUSIC_DIR", "Music"), Some(localized));

    dirs.env = |key| (key == "XDG_MUSIC_DIR").then(|| "/srv/songs".into());
    let chosen = PathBuf::from("/srv/songs");
    assert_eq!(dirs.get("XDG_MUSIC_DIR", "Music"), Some(chosen.clone()));
    assert_eq!(dirs.song_downloads(), Some(chosen.join("Auralune")));
}

#[test]
fn an_earlier_folder_for_downloaded_songs_stays_in_use() {
    let home = std::env::temp_dir().join(format!("auralune_user_dirs_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    std::fs::create_dir_all(home.join("Music")).unwrap();
    let dirs = dirs(&home, r#"XDG_MUSIC_DIR="$HOME/Muzyka""#);
    assert_eq!(dirs.song_downloads(), Some(home.join("Muzyka/Auralune")));

    let earlier = home.join("Music/Auralune");
    std::fs::create_dir_all(&earlier).unwrap();
    assert_eq!(dirs.song_downloads(), Some(earlier));

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn an_empty_or_relative_xdg_directory_is_ignored() {
    let base = |value: Option<&str>| {
        let value = value.map(OsString::from);
        xdg_dir(value, Some(Path::new(HOME)), ".local/share")
    };
    let default = Some(PathBuf::from("/home/ala/.local/share"));
    assert_eq!(base(None), default);
    assert_eq!(base(Some("")), default);
    assert_eq!(base(Some("data")), default);
    assert_eq!(base(Some("/mnt/data")), Some(PathBuf::from("/mnt/data")));
}
