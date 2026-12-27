use domain::paths::{
    PathFlavor, check_write_target_for, has_allowed_extension, is_picked_portal_file,
    is_safe_file_token, is_windows_path, is_windows_reserved_name, numbered_path,
    strip_file_uri_str, strip_verbatim_prefix, strip_verbatim_prefix_str,
};
use domain::renamer::{resolve_renamed_path, sanitize_filename_part};
use std::path::{Path, PathBuf};

const HOME: &str = "/home/kitsune";

fn ok(p: &str) -> bool {
    let app_data = Path::new("/home/kitsune/.local/share/com.auralune.player");
    check_write_target_for(
        PathFlavor::Unix,
        Path::new(p),
        &[Path::new(HOME)],
        &[app_data],
    )
    .is_ok()
}

/// A write check on a Fedora Atomic system, with the home known by the given spellings.
fn ok_with_homes(p: &str, homes: &[&str]) -> bool {
    let homes: Vec<&Path> = homes.iter().map(Path::new).collect();
    let app_data = Path::new("/var/home/kitsune/.local/share/com.auralune.player");
    check_write_target_for(PathFlavor::Unix, Path::new(p), &homes, &[app_data]).is_ok()
}

/// `$HOME` already resolved, and `$HOME` going through the `/home` symlink.
const ATOMIC_HOMES: [&[&str]; 2] = [
    &["/var/home/kitsune"],
    &["/home/kitsune", "/var/home/kitsune"],
];

#[test]
fn test_own_home_under_var_home_is_writable() {
    for homes in ATOMIC_HOMES {
        for p in [
            "/var/home/kitsune/Music/export.flac",
            "/var/home/kitsune/playlist.m3u8",
            "/var/home/kitsune/Music/.hidden-album/a.flac",
            "/var/home/kitsune/.local/share/com.auralune.player/models/htdemucs.onnx",
        ] {
            assert!(ok_with_homes(p, homes), "{p} must be writable ({homes:?})");
        }
    }
}

#[test]
fn test_rest_of_var_and_other_homes_stay_closed() {
    for homes in ATOMIC_HOMES {
        for p in [
            "/var/home",
            "/var/home/x",
            "/var/home/tanuki/Music/a.flac",
            "/var/home/kitsune-backup/a.flac",
            "/var/spool/cron/kitsune",
            "/var/lib/a.flac",
            "/var/roothome/a.flac",
            "/var/mnt/disk/a.flac",
        ] {
            assert!(
                !ok_with_homes(p, homes),
                "{p} must be forbidden ({homes:?})"
            );
        }
    }
}

#[test]
fn test_hidden_and_protected_files_stay_closed_under_var_home() {
    for homes in ATOMIC_HOMES {
        for p in [
            "/var/home/kitsune/.bashrc",
            "/var/home/kitsune/.ssh/authorized_keys",
            "/var/home/kitsune/.config/autostart/evil.desktop",
            "/var/home/kitsune/Music/auralune_library.db",
            "/var/home/kitsune/.local/share/com.auralune.player/auralune_library.db",
            "/var/home/kitsune/.local/share/com.auralune.player/providers/youtube/cookies.txt",
        ] {
            assert!(
                !ok_with_homes(p, homes),
                "{p} must be forbidden ({homes:?})"
            );
        }
    }
    assert!(
        !ok_with_homes("/home/kitsune/.bashrc", ATOMIC_HOMES[1]),
        "the unresolved spelling is covered too"
    );
}

#[test]
fn test_only_a_users_own_directory_below_var_home_unlocks_var() {
    for (home, target) in [
        ("/", "/var/lib/a.flac"),
        ("/var", "/var/lib/a.flac"),
        ("/var/home", "/var/home/tanuki/a.flac"),
        ("/var/home/", "/var/home/tanuki/a.flac"),
        ("/var/home/..", "/var/home/../a.flac"),
        ("/var/lib/service", "/var/lib/service/a.flac"),
        ("/var/roothome", "/var/roothome/a.flac"),
        ("/root", "/root/a.flac"),
    ] {
        assert!(
            !ok_with_homes(target, &[home]),
            "HOME={home} must not allow {target}"
        );
    }
}

#[test]
fn test_normal_user_locations_are_writable() {
    assert!(ok("/home/kitsune/Music/export.flac"));
    assert!(ok("/home/kitsune/Desktop/playlist.m3u8"));
    assert!(ok("/mnt/nas/music/a.flac"));
    assert!(ok("/media/usb/a.flac"));
    assert!(ok("/run/media/kitsune/USB/a.flac"), "removable media");
    assert!(ok("/tmp/auralune-render.wav"));
}

#[test]
fn test_app_data_dir_is_allowed_even_though_hidden() {
    assert!(ok(
        "/home/kitsune/.local/share/com.auralune.player/models/htdemucs.onnx"
    ));
}

#[test]
fn test_hidden_home_entries_and_system_dirs_are_rejected() {
    for p in [
        "/home/kitsune/.bashrc",
        "/home/kitsune/.ssh/authorized_keys",
        "/home/kitsune/.config/autostart/evil.desktop",
        "/home/kitsune/.local/share/applications/evil.desktop",
        "/etc/passwd",
        "/usr/bin/sh",
        "/var/spool/cron/kitsune",
        "/run/user/1000/evil",
        "/root/x",
    ] {
        assert!(!ok(p), "{p} must be forbidden");
    }
}

#[test]
fn test_files_picked_through_the_document_portal_are_writable() {
    // Flatpak 1.11 and later mount the portal at `/run/flatpak/doc` and link to it from the other.
    for p in [
        "/run/user/1000/doc/6e1c2a/playlist.m3u8",
        "/run/flatpak/doc/6e1c2a/playlist.m3u8",
        "/run/flatpak/doc/6e1c2a/Music/Album/playlist.m3u8",
    ] {
        assert!(ok(p), "{p} is a portal file");
    }
    for p in [
        "/run/flatpak",
        "/run/flatpak/doc",
        "/run/flatpak/doc/6e1c2a",
        "/run/flatpak/docs/6e1c2a/x",
        "/run/flatpak/bus",
        "/run/flatpak/app/com.auralune.player/x",
        "/run/flatpak/1000/doc/6e1c2a/x",
        "/run/doc/6e1c2a/x",
        "/run/user/1000/doc",
        "/run/user/1000/doc/6e1c2a",
        "/run/user/1000/bus",
        "/run/user/1000/docs/x",
        "/run/user/kitsune/doc/6e1c2a/x",
    ] {
        assert!(!ok(p), "{p} is not a portal file");
    }
}

#[test]
fn test_a_single_picked_portal_file_is_told_from_a_picked_folder() {
    let picked = |p: &str| is_picked_portal_file(Path::new(p));
    assert!(picked("/run/user/1000/doc/6e1c2a/song.opus"));
    assert!(picked("/run/flatpak/doc/6e1c2a/song.opus"));
    assert!(!picked("/run/user/1000/doc/6e1c2a/Music/song.opus"));
    // As many parts as a single file has below `/run/user`.
    assert!(!picked("/run/flatpak/doc/6e1c2a/Music/song.opus"));
    assert!(!picked("/home/kitsune/a/b/c/song.opus"));
}

#[test]
fn test_relative_and_parent_paths_are_rejected() {
    assert!(!ok("Music/a.flac"));
    assert!(!ok("/home/kitsune/Music/../.bashrc"));
}

#[test]
fn test_extension_and_token_helpers() {
    assert!(has_allowed_extension(
        Path::new("/a/B.PNG"),
        &["png", "jpg"]
    ));
    assert!(!has_allowed_extension(Path::new("/a/id_rsa"), &["png"]));
    assert!(is_safe_file_token("b1a9c0e9-d987-4042-ae91-78d6a3267d69"));
    assert!(!is_safe_file_token("../../etc/x"));
    assert!(!is_safe_file_token(""));
}

#[test]
fn test_library_database_is_never_writable_even_in_app_data_dir() {
    for p in [
        "/home/kitsune/.local/share/com.auralune.player/auralune_library.db",
        "/home/kitsune/.local/share/com.auralune.player/auralune_library.db-wal",
        "/home/kitsune/.local/share/com.auralune.player/auralune_library.db-shm",
        "/home/kitsune/.local/share/com.auralune.player/providers/.secrets.json",
        "/home/kitsune/.local/share/com.auralune.player/providers/youtube/cookies.txt",
        "/home/kitsune/Music/auralune_library.db",
        "/home/kitsune/Music/.secrets.json",
    ] {
        assert!(
            !ok(p),
            "the library database and secrets must be protected: {p}"
        );
    }
}

#[test]
fn test_strip_verbatim_prefix() {
    assert_eq!(
        strip_verbatim_prefix_str(r"\\?\C:\Users\alice\Music\track.flac"),
        r"C:\Users\alice\Music\track.flac"
    );
    assert_eq!(
        strip_verbatim_prefix_str(r"\\?\UNC\nas\music\track.flac"),
        r"\\nas\music\track.flac"
    );
    assert_eq!(
        strip_verbatim_prefix(PathBuf::from(r"\\?\D:\FLAC\a.flac")),
        PathBuf::from(r"D:\FLAC\a.flac")
    );
    assert_eq!(
        strip_verbatim_prefix(PathBuf::from("/home/kitsune/Music/a.flac")),
        PathBuf::from("/home/kitsune/Music/a.flac")
    );
}

#[test]
fn test_windows_reserved_names() {
    for reserved in [
        "CON", "con", "NUL", "nul.flac", "PRN.txt", "AUX", "COM1", "com9.mp3", "LPT1", "lpt9",
        "NUL .wav",
    ] {
        assert!(
            is_windows_reserved_name(reserved),
            "{reserved} must be treated as reserved"
        );
    }
    for ok_name in ["console.flac", "normal.mp3", "COM10.wav", "LPT0.ogg"] {
        assert!(
            !is_windows_reserved_name(ok_name),
            "{ok_name} must be allowed"
        );
    }
}

#[test]
fn test_windows_write_target_rules() {
    let homes = [Path::new(r"C:\Users\alice")];
    let roots = [Path::new(r"C:\Users\alice\AppData\Local\auralune")];
    let win_ok =
        |p: &str| check_write_target_for(PathFlavor::Windows, Path::new(p), &homes, &roots).is_ok();

    assert!(win_ok(r"C:\Users\alice\Music\track.flac"));
    assert!(win_ok(r"\\?\C:\Users\alice\Music\track.flac"));
    assert!(win_ok(r"D:\Music\Album\01.flac"));
    assert!(win_ok(r"\\nas\music\Album\01.flac"));
    assert!(win_ok(
        r"c:\users\alice\appdata\local\auralune\models\htdemucs.onnx"
    ));
    assert!(win_ok(
        r"C:\Users\alice\AppData\Local\Temp\auralune-render.wav"
    ));

    for forbidden in [
        r"C:\Windows\System32\x",
        r"\\?\C:\Windows\foo",
        r"C:\Program Files\Auralune\evil.dll",
        r"C:\Users\alice\AppData\Roaming\x",
        r"C:\Users\alice\AppData\Local\Temp",
        r"C:\Users\alice\AppData\Local\Other\x",
        r"C:\Users\alice\.ssh\id_rsa",
        r"C:\Users\alice\Music\.SECRETS.JSON",
        r"C:\Users\alice\Music\AURALUNE_LIBRARY.DB",
        r"C:\Users\alice\Music\CON.flac",
        r"C:\Users\alice\Music\NUL",
        r"C:\Users\alice\Music\trailing.\a.flac",
        r"C:\Users\alice\Music\trailing \a.flac",
        r"C:\Users\alice\AppData\Local\auralune\providers\x",
        r"C:\Users\alice\Music\..\AppData\x",
        r"C:relative.flac",
    ] {
        assert!(!win_ok(forbidden), "{forbidden} must be rejected");
    }
}

#[test]
fn test_sanitize_filename_part_windows_rules() {
    assert_eq!(sanitize_filename_part("CON"), "_CON");
    assert_eq!(sanitize_filename_part("nul.track"), "_nul.track");
    assert_eq!(sanitize_filename_part("Hello... "), "Hello");
    assert_eq!(sanitize_filename_part("..."), "___");
    assert_eq!(sanitize_filename_part("A:B/C*D?E"), "A_B_C_D_E");
}

#[test]
fn test_strip_file_uri_and_is_windows_path() {
    assert!(is_windows_path(r"C:\Music\song.flac"));
    assert!(is_windows_path("C:/Music/song.flac"));
    assert!(is_windows_path(r"\\server\share\Music"));
    assert!(is_windows_path(r"\\?\C:\Music"));
    assert!(!is_windows_path("/home/alice/Music"));
    assert!(!is_windows_path("relative/path.flac"));

    assert_eq!(
        strip_file_uri_str("file:///C:/Users/Alice/My%20Song.flac"),
        "C:/Users/Alice/My%20Song.flac"
    );
    assert_eq!(
        strip_file_uri_str("FILE://localhost/C:/Users/Alice/song.flac"),
        "C:/Users/Alice/song.flac"
    );
    assert_eq!(
        strip_file_uri_str("file:///home/alice/song.flac"),
        "/home/alice/song.flac"
    );
    assert_eq!(
        strip_file_uri_str(r"\\?\C:\Users\Alice\song.flac"),
        r"C:\Users\Alice\song.flac"
    );
    assert_eq!(
        strip_file_uri_str(r"\\?\UNC\nas\music\song.flac"),
        r"\\nas\music\song.flac"
    );
}

#[test]
fn test_resolve_renamed_path_rejects_windows_invalid_literals() {
    let old = "/music/song.flac";
    assert!(resolve_renamed_path(old, "01 - Valid Title.flac").is_ok());
    for bad in [
        "01: Title.flac",
        "bad*name.flac",
        "what?.flac",
        "a<b.flac",
        "a|b.flac",
        "CON.flac",
        "nul.flac",
        "trailing.",
        "badfolder./song.flac",
        "badfolder /song.flac",
        "trailing ",
    ] {
        assert!(
            resolve_renamed_path(old, bad).is_err(),
            "{bad:?} must be rejected"
        );
    }
}

#[test]
fn the_number_goes_before_the_extension_only() {
    for (path, expected) in [
        ("/music/Song.opus", "/music/Song (2).opus"),
        ("/music/01. Mr. X.flac", "/music/01. Mr. X (2).flac"),
        ("/music/v1.2/track", "/music/v1.2/track (2)"),
        ("/music/Song (2).opus", "/music/Song (2) (2).opus"),
        ("/music/a_loop_500-end.wav", "/music/a_loop_500-end (2).wav"),
    ] {
        assert_eq!(numbered_path(Path::new(path), 2), PathBuf::from(expected));
    }
}

#[test]
fn a_path_with_letters_of_several_bytes_near_its_start_is_left_alone() {
    for path in [
        "/mnt/音楽/a.flac",
        "/home/żaneta/a.flac",
        r"D:\音楽\a.flac",
        "音",
    ] {
        assert_eq!(strip_file_uri_str(path), path);
    }
    assert_eq!(strip_file_uri_str("file:///音楽/a.flac"), "/音楽/a.flac");
    assert_eq!(strip_file_uri_str("file://localhosó/a"), "localhosó/a");
}
