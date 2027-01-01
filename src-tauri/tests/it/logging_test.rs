use auralune_desktop::logging::{
    CLIPBOARD_REPORT_MAX_BYTES, DiagnosticHeader, LogConfig, LogWriterHandle, RateLimiter,
    build_diagnostic_report_in_dir, log_status_in_dir, sanitize_log_text, write_crash_report,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn new(label: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "auralune-logging-test-{label}-{}-{nanos}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp test dir");
        Self(dir)
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn files_starting_with(dir: &Path, prefix: &str) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .expect("read log folder")
        .map(|entry| entry.expect("log file").path())
        .filter(|path| {
            path.file_name()
                .is_some_and(|name| name.to_string_lossy().starts_with(prefix))
        })
        .collect()
}

fn small_config() -> LogConfig {
    LogConfig {
        max_file_bytes: 512,
        max_files: 3,
        max_crash_file_bytes: 256,
        max_crash_files: 5,
        channel_capacity: 64,
        write_buffer_bytes: 1024,
    }
}

#[test]
fn rotation_respects_max_file_size_and_file_count() {
    let dir = TempDirGuard::new("rotation");
    let config = small_config();
    let writer = LogWriterHandle::spawn(dir.0.clone(), config.clone()).expect("spawn writer");

    for i in 0..40 {
        writer.try_log(
            "INFO",
            "auralune::test".to_string(),
            format!("rotation line {i:02} with enough padding to trigger rotation quickly"),
        );
    }
    writer.flush(Duration::from_secs(2));
    writer.shutdown(Duration::from_secs(2));

    let files = files_starting_with(&dir.0, "auralune");
    assert_eq!(files.len(), config.max_files);
    let active = fs::read_to_string(dir.0.join("auralune.log")).expect("active log");
    assert!(active.contains("rotation line 39"), "{active}");
    let total_bytes: u64 = files
        .iter()
        .map(|p| fs::metadata(p).map_or(0, |m| m.len()))
        .sum();
    assert!(
        total_bytes <= config.max_file_bytes * config.max_files as u64,
        "expected total session bytes <= {}, got {total_bytes}",
        config.max_file_bytes * config.max_files as u64
    );
    for path in &files {
        let len = fs::metadata(path).map_or(0, |m| m.len());
        assert!(
            len <= config.max_file_bytes,
            "file {} exceeded max_file_bytes ({len} > {})",
            path.display(),
            config.max_file_bytes
        );
    }
}

#[test]
fn crash_reports_respect_file_count_and_size_cap() {
    let dir = TempDirGuard::new("crash-cap");
    let config = small_config();

    for i in 0..8 {
        let oversized = format!("panic #{i}: {}", "X".repeat(1024));
        write_crash_report(&dir.0, &config, &oversized).expect("write crash report");
    }

    let crash_files = files_starting_with(&dir.0, "crash-");
    assert!(
        crash_files.len() <= config.max_crash_files,
        "expected at most {} crash files, got {}",
        config.max_crash_files,
        crash_files.len()
    );
    let latest = dir.0.join("crash-latest.log");
    assert!(latest.exists(), "crash-latest.log should exist");
    let latest_len = fs::metadata(&latest).expect("latest metadata").len() as usize;
    assert!(
        latest_len <= config.max_crash_file_bytes,
        "crash-latest.log exceeded cap ({latest_len} > {})",
        config.max_crash_file_bytes
    );

    let status = log_status_in_dir(&dir.0, &config);
    assert!(status.has_recent_crash);
    assert_eq!(status.crash_file_count, crash_files.len());
}

#[test]
fn duplicate_entries_are_coalesced() {
    let dir = TempDirGuard::new("coalesce");
    let config = LogConfig {
        max_file_bytes: 64 * 1024,
        ..small_config()
    };
    let writer = LogWriterHandle::spawn(dir.0.clone(), config).expect("spawn writer");

    for _ in 0..10 {
        writer.try_log(
            "WARN",
            "audio_engine::pipeline".to_string(),
            "buffer underrun detected".to_string(),
        );
    }
    writer.try_log(
        "INFO",
        "audio_engine::pipeline".to_string(),
        "playback recovered".to_string(),
    );
    writer.flush(Duration::from_secs(2));
    writer.shutdown(Duration::from_secs(2));

    let content = fs::read_to_string(dir.0.join("auralune.log")).expect("read active log");
    assert!(
        content.contains("(repeated 9 times)"),
        "expected duplicate summary in log, got:\n{content}"
    );
    let occurrences = content.matches("buffer underrun detected").count();
    assert_eq!(
        occurrences, 1,
        "expected original line once, got {occurrences}"
    );
}

#[test]
fn sanitize_log_text_redacts_secrets_and_home_paths() {
    let sample = concat!(
        "Authorization: Bearer super-secret-jwt-123\n",
        "Cookie: sid=abc123; prefs=dark\n",
        "https://api.example.com/v1?api_key=MYKEY999&format=json\n",
        "lastfm session_key=\"deadbeef\" password=hunter2 token: xyz789\n",
        "Opened /home/alice/Music/track.flac and C:\\Users\\Bob\\Music\\song.mp3\n",
        "Also /Users/carol/Audio/clip.wav and normal message status=ok",
    );

    let sanitized = sanitize_log_text(sample);
    assert!(!sanitized.contains("super-secret-jwt-123"), "{sanitized}");
    assert!(!sanitized.contains("sid=abc123"), "{sanitized}");
    assert!(!sanitized.contains("MYKEY999"), "{sanitized}");
    assert!(!sanitized.contains("deadbeef"), "{sanitized}");
    assert!(!sanitized.contains("hunter2"), "{sanitized}");
    assert!(!sanitized.contains("xyz789"), "{sanitized}");
    assert!(!sanitized.contains("/home/alice/"), "{sanitized}");
    assert!(!sanitized.contains(r"C:\Users\Bob\"), "{sanitized}");
    assert!(!sanitized.contains("/Users/carol/"), "{sanitized}");

    assert!(sanitized.contains("/home/<USER>/Music/track.flac"));
    assert!(sanitized.contains(r"C:\Users\<USER>\Music\song.mp3"));
    assert!(sanitized.contains("/Users/<USER>/Audio/clip.wav"));
    assert!(sanitized.contains("status=ok"));
    assert!(sanitized.contains("[REDACTED]"));
}

#[test]
fn sanitize_redacts_prefixed_setting_names() {
    for key in [
        "api_secret",
        "lastfm_session_key",
        "lastfm_custom_secret",
        "listenbrainz_token",
        "navidrome_password",
        "jellyfin_access_token",
        "youtube_session_cookie",
    ] {
        for (before, after) in [("=", ""), (": ", ""), (": Some(\"", "\")")] {
            assert_eq!(
                sanitize_log_text(&format!("saved {key}{before}v4lue{after}")),
                format!("saved {key}{before}[REDACTED]{after}")
            );
        }
        assert_eq!(
            sanitize_log_text(&format!(r#"{{"{key}":"v4lue","status":"ok"}}"#)),
            format!(r#"{{"{key}":"[REDACTED]","status":"ok"}}"#)
        );
    }
}

#[test]
fn sanitize_redacts_emby_token_in_header_tuple_and_structure_forms() {
    for (raw, expected) in [
        ("X-Emby-Token: v4lue", "X-Emby-Token: [REDACTED]"),
        (
            r#"headers: [("X-Emby-Token", "v4lue"), ("Accept", "audio/flac")]"#,
            r#"headers: [("X-Emby-Token", "[REDACTED]"), ("Accept", "audio/flac")]"#,
        ),
        (
            "extra-headers, X-Emby-Token=(string)v4lue, retries=(int)3;",
            "extra-headers, X-Emby-Token=(string)[REDACTED], retries=(int)3;",
        ),
        // As `{:#?}` prints it.
        (
            "(\n    \"X-Emby-Token\",\n    \"v4lue\",\n)",
            "(\n    \"X-Emby-Token\",\n    \"[REDACTED]\",\n)",
        ),
        (
            r#"X-Emby-Token=(string)"v4lue";"#,
            r#"X-Emby-Token=(string)"[REDACTED]";"#,
        ),
    ] {
        assert_eq!(sanitize_log_text(raw), expected);
    }
}

#[test]
fn sanitize_skips_any_white_space_before_the_value() {
    for (raw, expected) in [
        ("token:\tv4lue", "token:\t[REDACTED]"),
        ("password= \t v4lue", "password= \t [REDACTED]"),
        ("(\"token\",\t\"v4lue\")", "(\"token\",\t\"[REDACTED]\")"),
        ("Cookie:\ta=1; b=2", "Cookie:\t[REDACTED]"),
        (
            "token: Some(\n    \"v4lue\",\n)",
            "token: Some(\n    \"[REDACTED]\",\n)",
        ),
    ] {
        assert_eq!(sanitize_log_text(raw), expected);
    }
}

#[test]
fn sanitize_does_not_take_the_next_key_for_the_value_of_an_empty_one() {
    for (raw, expected) in [
        ("token:\npassword: v4lue", "token:\npassword: [REDACTED]"),
        (
            "token =\npassword = v4lue",
            "token =\npassword = [REDACTED]",
        ),
        (
            "secret:\n  api_key: v4lue",
            "secret:\n  api_key: [REDACTED]",
        ),
        (
            "token:\r\npassword: v4lue",
            "token:\r\npassword: [REDACTED]",
        ),
        (
            "secret:\n  \"password\": \"v4lue\"",
            "secret:\n  \"password\": \"[REDACTED]\"",
        ),
        (
            "secret: Some(\n    Login {\n        password: v4lue",
            "secret: Some(\n    Login {\n        password: [REDACTED]",
        ),
        ("no token\n= status: ok", "no token\n= status: ok"),
        ("token:\n    \"v4lue\"", "token:\n    \"[REDACTED]\""),
    ] {
        assert_eq!(sanitize_log_text(raw), expected);
    }
}

#[test]
fn sanitize_redacts_keys_written_with_hyphens() {
    for key in ["X-Api-Key", "api-key", "session-key"] {
        for (before, after) in [(": ", ""), ("=", ""), ("\": \"", "\""), ("\", \"", "\")")] {
            let quote = if before.starts_with('"') { "(\"" } else { "" };
            assert_eq!(
                sanitize_log_text(&format!("sent {quote}{key}{before}v4lue{after}")),
                format!("sent {quote}{key}{before}[REDACTED]{after}")
            );
        }
    }
}

/// A header written as a JSON list. A list of plain words stays readable.
#[test]
fn sanitize_redacts_a_header_in_a_two_element_list() {
    for (raw, expected) in [
        (
            r#"["X-Emby-Token", "v4lue"]"#,
            r#"["X-Emby-Token", "[REDACTED]"]"#,
        ),
        (
            r#"[["X-Api-Key","v4lue"],["Accept","audio/flac"]]"#,
            r#"[["X-Api-Key","[REDACTED]"],["Accept","audio/flac"]]"#,
        ),
        (
            "[\n  \"X-Api-Key\",\n  \"v4lue\"\n]",
            "[\n  \"X-Api-Key\",\n  \"[REDACTED]\"\n]",
        ),
        (
            r#"["Cookie", "sid=v4lue; lang=en"]"#,
            r#"["Cookie", "[REDACTED]"]"#,
        ),
        // Cut off in the middle of the value.
        (
            r#"["X-Emby-Token", "v4l"#,
            r#"["X-Emby-Token", "[REDACTED]"#,
        ),
        (
            r#"["X-Emby-Token", "Accept", "Range"]"#,
            r#"["X-Emby-Token", "Accept", "Range"]"#,
        ),
        (r#"["token", "username"]"#, r#"["token", "username"]"#),
    ] {
        assert_eq!(sanitize_log_text(raw), expected);
    }
}

#[test]
fn sanitize_redacts_camel_case_keys() {
    for (raw, expected) in [
        (
            r#"{"AccessToken":"v4lue","ServerId":"home"}"#,
            r#"{"AccessToken":"[REDACTED]","ServerId":"home"}"#,
        ),
        ("accessToken: v4lue", "accessToken: [REDACTED]"),
        ("clientSecret=v4lue", "clientSecret=[REDACTED]"),
        ("lastfmSessionKey=v4lue", "lastfmSessionKey=[REDACTED]"),
        ("userAPIToken=v4lue", "userAPIToken=[REDACTED]"),
    ] {
        assert_eq!(sanitize_log_text(raw), expected);
    }
}

#[test]
fn sanitize_looks_past_a_word_that_only_starts_like_a_key() {
    for (raw, expected) in [
        (
            "used 3 tokens, token=v4lue",
            "used 3 tokens, token=[REDACTED]",
        ),
        (
            "auralune::access_token::store token=v4lue",
            "auralune::access_token::store token=[REDACTED]",
        ),
        (
            "no password given, password=v4lue",
            "no password given, password=[REDACTED]",
        ),
    ] {
        assert_eq!(sanitize_log_text(raw), expected);
    }
}

#[test]
fn sanitize_redacts_a_whole_cookie() {
    for (raw, expected) in [
        (
            r#"session_cookie: Some("a=1; b=2"), status: "ok""#,
            r#"session_cookie: Some("[REDACTED]"), status: "ok""#,
        ),
        (
            "session_cookie=a=1; b=2\nstatus=ok",
            "session_cookie=[REDACTED]\nstatus=ok",
        ),
        (
            r#"("Cookie", "a=1; b=2"), status=ok"#,
            r#"("Cookie", "[REDACTED]"), status=ok"#,
        ),
        (
            "Set-Cookie: a=1; b=2\nstatus=ok",
            "Set-Cookie: [REDACTED]\nstatus=ok",
        ),
    ] {
        assert_eq!(sanitize_log_text(raw), expected);
    }
}

#[test]
fn sanitize_twice_changes_nothing() {
    for raw in [
        "Cookie: a=1; b=2",
        "session_cookie=a=1; b=2\ntoken=v4lue&format=json",
        r#"session_cookie: Some("a=1; b=2") password=v4lue"#,
        r#"("X-Emby-Token", "v4lue") {"AccessToken":"v4lue"}"#,
        "X-Emby-Token=(string)v4lue, retries=(int)3;",
        "Authorization: Bearer v4lue\ntoken=Bearer v4lue",
        "token: Some(v4lue)",
    ] {
        let once = sanitize_log_text(raw);
        assert!(once.contains("[REDACTED]"), "{once}");
        assert!(!once.contains("v4lue") && !once.contains("b=2"), "{once}");
        assert!(!once.contains("]]"), "{once}");
        assert_eq!(sanitize_log_text(&once), once);
    }
}

#[test]
fn sanitize_keeps_harmless_words() {
    for text in [
        "tokenizer: ipadic",
        "max_tokens=4096",
        "token_count=3",
        "cookies_file_path=/x",
        "auralune::access_token::store ready",
        "a token, \"then\" a word",
        r#"fields: ["token", "username"]"#,
        r#"expected "token", "status" or "id""#,
        "ls /home/ then stop",
        "status=ok",
    ] {
        assert_eq!(sanitize_log_text(text), text);
    }
}

#[test]
fn clear_logs_removes_rotated_and_crash_files() {
    let dir = TempDirGuard::new("clear");
    let config = small_config();
    let writer = LogWriterHandle::spawn(dir.0.clone(), config.clone()).expect("spawn writer");

    for i in 0..20 {
        writer.try_log(
            "INFO",
            "test".to_string(),
            format!("line {i} {}", "a".repeat(80)),
        );
    }
    writer.flush(Duration::from_secs(2));
    write_crash_report(&dir.0, &config, "panic: boom").expect("write crash");

    assert!(!files_starting_with(&dir.0, "crash-").is_empty());
    writer.clear(Duration::from_secs(2)).expect("clear logs");
    writer.shutdown(Duration::from_secs(2));

    assert!(files_starting_with(&dir.0, "crash-").is_empty());
    let session_files = files_starting_with(&dir.0, "auralune");
    assert_eq!(session_files.len(), 1);
    assert_eq!(
        fs::metadata(&session_files[0]).expect("meta").len(),
        0,
        "active log should be truncated to 0 bytes"
    );
}

#[test]
fn diagnostic_report_compact_respects_clipboard_limit() {
    let dir = TempDirGuard::new("compact-report");
    let config = LogConfig {
        max_file_bytes: 256 * 1024,
        ..LogConfig::default()
    };
    let big_log = (0..1000)
        .map(|i| {
            format!("2026-12-22T18:00:00.000Z INFO  [audio_engine] event #{i:04} with payload\n")
        })
        .collect::<String>();
    fs::write(dir.0.join("auralune.log"), &big_log).expect("write big log");
    write_crash_report(&dir.0, &config, "panic: test crash summary").expect("write crash");

    let header = DiagnosticHeader {
        app_version: "2.7.1-dev".to_string(),
        build_channel: "dev".to_string(),
        commit_short: "abcdef0".to_string(),
        os_arch: "linux/x86_64".to_string(),
        audio_backend: "PipeWire".to_string(),
        gstreamer_version: "1.26.0".to_string(),
        engine_summary: "state=Playing, 48000Hz/2ch".to_string(),
        verbose_enabled: false,
        log_dir: "/home/alice/.local/share/com.auralune.player/logs".to_string(),
        total_bytes: big_log.len() as u64,
        max_total_bytes: config.max_total_bytes(),
        dropped_count: 0,
    };

    let compact = build_diagnostic_report_in_dir(&dir.0, &config, &header, true);
    assert!(
        compact.len() <= CLIPBOARD_REPORT_MAX_BYTES,
        "compact report exceeded {} bytes (got {})",
        CLIPBOARD_REPORT_MAX_BYTES,
        compact.len()
    );
    assert!(compact.contains("Aura-Lune Diagnostic Report"));
    assert!(compact.contains("Recent Crash Report"));
    assert!(compact.contains("panic: test crash summary"));
    assert!(compact.contains("/home/<USER>/"));
    assert!(!compact.contains("/home/alice/"));
}

#[test]
fn rate_limiter_blocks_bursts_above_limit() {
    let limiter = RateLimiter::new(3, Duration::from_secs(60));
    assert!(limiter.allow());
    assert!(limiter.allow());
    assert!(limiter.allow());
    assert!(!limiter.allow());
}

#[test]
fn the_full_report_holds_the_previous_log_and_the_compact_one_ends_with_the_newest_lines() {
    let dir = TempDirGuard::new("report-parts");
    let config = LogConfig::default();
    fs::write(dir.0.join("auralune.1.log"), "older line").expect("write previous log");
    fs::write(dir.0.join("auralune.log"), "newest line").expect("write active log");
    write_crash_report(&dir.0, &config, &"c".repeat(20_000)).expect("write crash");
    let header = DiagnosticHeader::default();

    let full = build_diagnostic_report_in_dir(&dir.0, &config, &header, false);
    assert!(
        full.ends_with(
            "c\n\n## Recent Session Logs\n\
             --- Previous session log (tail) ---\nolder line\n\
             --- Current session log ---\nnewest line\n"
        ),
        "{full}"
    );

    let compact = build_diagnostic_report_in_dir(&dir.0, &config, &header, true);
    assert!(compact.len() <= CLIPBOARD_REPORT_MAX_BYTES);
    assert!(
        compact.contains("c\n\n## Recent Session Logs\nnewest line\n\n... [truncated"),
        "{compact}"
    );
}
