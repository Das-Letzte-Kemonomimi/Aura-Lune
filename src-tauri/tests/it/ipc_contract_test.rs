//! IPC contract: every command the frontend calls through `invoke('…')` must be
//! registered in `tauri::generate_handler![…]` in `src/lib.rs`.
//!
//! The test scans the sources statically: it guards against typos and commands removed from the backend
//! (e.g. `set_shuffle` / `set_active_track` calls that once went nowhere).
//! It also holds the settings contract (both key lists) and the error contract of every command.

use auralune_desktop::commands::error::{CommandError, ErrorCode};
use auralune_desktop::commands::integrations::search::PROVIDER_SECRET_KEYS;
use auralune_desktop::commands::ui_settings::{
    UI_READ_ONLY_SETTING_KEYS, UI_SETTING_KEYS, ensure_ui_may_read, ensure_ui_may_write,
};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// Extracts the command names from the `generate_handler![ ... ]` block.
fn registered_commands() -> BTreeSet<String> {
    let lib_rs = fs::read_to_string(manifest_dir().join("src/lib.rs")).unwrap();
    let start = lib_rs
        .find("generate_handler![")
        .expect("lib.rs must contain generate_handler!")
        + "generate_handler![".len();
    let end = start
        + lib_rs[start..]
            .find(']')
            .expect("closing of generate_handler!");
    lib_rs[start..end]
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with("//"))
        .map(|s| s.rsplit("::").next().unwrap().to_string())
        .collect()
}

fn collect_frontend_sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            collect_frontend_sources(&path, out);
            continue;
        }
        let name = path.file_name().unwrap().to_string_lossy();
        let is_source = name.ends_with(".ts") || name.ends_with(".tsx");
        let is_test = name.contains(".test.");
        if is_source && !is_test {
            out.push(path);
        }
    }
}

/// Finds command name literals in `invoke('name'…)` and `invoke<T>('name'…)` calls
/// (also split across lines). Calls with the name in a variable are skipped.
fn invoked_commands_in(source: &str) -> Vec<String> {
    let bytes = source.as_bytes();
    let mut found = Vec::new();
    let mut search_from = 0;
    while let Some(rel) = source[search_from..].find("invoke") {
        let start = search_from + rel;
        search_from = start + "invoke".len();
        // Only a standalone `invoke` identifier (not e.g. `safeInvoke` / `invokeAll`).
        if start > 0 && (bytes[start - 1].is_ascii_alphanumeric() || bytes[start - 1] == b'_') {
            continue;
        }
        let mut i = search_from;
        let skip_ws = |i: &mut usize| {
            while *i < bytes.len() && bytes[*i].is_ascii_whitespace() {
                *i += 1;
            }
        };
        skip_ws(&mut i);
        if i < bytes.len() && bytes[i] == b'<' {
            let mut depth = 0;
            while i < bytes.len() {
                match bytes[i] {
                    b'<' => depth += 1,
                    b'>' => {
                        depth -= 1;
                        if depth == 0 {
                            i += 1;
                            break;
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
            skip_ws(&mut i);
        }
        if i >= bytes.len() || bytes[i] != b'(' {
            continue;
        }
        i += 1;
        skip_ws(&mut i);
        if i >= bytes.len() || !(bytes[i] == b'\'' || bytes[i] == b'"' || bytes[i] == b'`') {
            continue;
        }
        let quote = bytes[i];
        let name_start = i + 1;
        let mut j = name_start;
        while j < bytes.len() && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'_') {
            j += 1;
        }
        if j < bytes.len() && bytes[j] == quote && j > name_start {
            found.push(source[name_start..j].to_string());
        }
    }
    found
}

#[test]
fn test_invoked_command_scanner_handles_generics_and_multiline_calls() {
    let src = r#"
        await invoke('play');
        const s = await invoke<PlaybackStatus>('get_status');
        const r = await invoke<Record<string, Array<number>>>(
            'get_library_stats',
            { a: 1 },
        );
        safeInvoke('not_a_command');
        invoke(dynamicName);
    "#;
    assert_eq!(
        invoked_commands_in(src),
        vec!["play", "get_status", "get_library_stats"]
    );
}

#[test]
fn test_every_frontend_invoke_targets_a_registered_command() {
    let registered = registered_commands();
    assert!(
        registered.len() > 100,
        "The generate_handler! parser returned suspiciously few commands: {}",
        registered.len()
    );

    let mut files = Vec::new();
    collect_frontend_sources(&manifest_dir().join("../src"), &mut files);
    assert!(!files.is_empty(), "No frontend sources found");

    let mut missing = BTreeSet::new();
    for file in &files {
        let source = fs::read_to_string(file).unwrap();
        for cmd in invoked_commands_in(&source) {
            if !registered.contains(&cmd) {
                let rel = file.strip_prefix(manifest_dir().join("..")).unwrap_or(file);
                missing.insert(format!("{cmd} ({})", rel.display()));
            }
        }
    }
    assert!(
        missing.is_empty(),
        "The frontend calls unregistered Tauri commands:\n  {}",
        missing.into_iter().collect::<Vec<_>>().join("\n  ")
    );
}

/// `src/api/commands.generated.ts` (the `CommandName` type used by `invoke` in the frontend)
/// must contain exactly the registered commands. After changing the list, run `npm run gen:commands`.
#[test]
fn test_generated_frontend_command_names_match_registered_commands() {
    let generated =
        fs::read_to_string(manifest_dir().join("../src/api/commands.generated.ts")).unwrap();
    let in_ts: BTreeSet<String> = generated
        .lines()
        .map(str::trim)
        .filter_map(|l| l.strip_prefix('\'').and_then(|l| l.strip_suffix("',")))
        .map(str::to_string)
        .collect();
    let registered = registered_commands();

    let missing: Vec<_> = registered.difference(&in_ts).collect();
    let stale: Vec<_> = in_ts.difference(&registered).collect();
    assert!(
        missing.is_empty() && stale.is_empty(),
        "src/api/commands.generated.ts is out of date: run `npm run gen:commands` in the repository root.\n  missing: {missing:?}\n  stale: {stale:?}"
    );
}

/// The keys of `export const <name> = [ … ]` in `src/api/settings.ts`.
fn frontend_setting_keys(name: &str) -> BTreeSet<String> {
    let source = fs::read_to_string(manifest_dir().join("../src/api/settings.ts")).unwrap();
    let list = source
        .split_once(&format!("export const {name} = ["))
        .and_then(|(_, rest)| rest.split_once(']'))
        .map_or_else(
            || panic!("settings.ts must export {name}"),
            |(list, _)| list,
        );
    list.split('\'')
        .skip(1)
        .step_by(2)
        .map(str::to_string)
        .collect()
}

#[test]
fn ui_setting_keys_match_the_frontend_lists() {
    for (name, host) in [
        ("SETTING_KEYS", UI_SETTING_KEYS),
        ("READ_ONLY_SETTING_KEYS", UI_READ_ONLY_SETTING_KEYS),
    ] {
        let frontend = frontend_setting_keys(name);
        let host: BTreeSet<String> = host.iter().map(ToString::to_string).collect();
        assert!(!frontend.is_empty(), "{name} is empty");

        let missing: Vec<_> = frontend.difference(&host).collect();
        let stale: Vec<_> = host.difference(&frontend).collect();
        assert!(
            missing.is_empty() && stale.is_empty(),
            "commands/ui_settings.rs does not match {name} in src/api/settings.ts.\n  missing: {missing:?}\n  stale: {stale:?}"
        );
    }
}

fn assert_refused(result: Result<(), CommandError>, key: &str) {
    let error = result.expect_err(&format!("{key} must be refused"));
    assert_eq!(error.code, ErrorCode::Validation, "{key}");
}

#[test]
fn the_ui_cannot_write_provider_or_library_settings() {
    let internal = [
        "jellyfin_server_url",
        "jellyfin_user_id",
        "navidrome_server_url",
        "search_active_provider",
        "library.scanRoots",
        "library.mountPoints",
        "youtube_stream_quality",
        "no_such_setting",
    ];
    for key in PROVIDER_SECRET_KEYS.into_iter().chain(internal) {
        assert_refused(ensure_ui_may_write(key), key);
    }

    for key in [
        "app_language",
        "lastfm_session_key",
        "listenbrainz_token",
        "ytdlp_default_dir",
    ] {
        ensure_ui_may_write(key).unwrap_or_else(|e| panic!("{key}: {e:?}"));
    }
}

#[test]
fn the_ui_reads_only_listed_settings() {
    for key in [
        "app_language",
        "lastfm_session_key",
        "listenbrainz_token",
        "youtube_stream_quality",
    ] {
        ensure_ui_may_read(key).unwrap_or_else(|e| panic!("{key}: {e:?}"));
    }

    let internal = [
        "jellyfin_server_url",
        "navidrome_server_url",
        "library.scanRoots",
        "no_such_setting",
    ];
    for key in PROVIDER_SECRET_KEYS.into_iter().chain(internal) {
        assert_refused(ensure_ui_may_read(key), key);
    }
}

/// The guard must run before the database or any side effect is reached.
#[test]
fn the_settings_commands_check_the_key_first() {
    let source = fs::read_to_string(manifest_dir().join("src/commands/system.rs")).unwrap();
    for (command, guard) in [
        ("get_app_setting", "ensure_ui_may_read(&key)?;"),
        ("set_app_setting", "ensure_ui_may_write(&key)?;"),
    ] {
        let (_, body) = source
            .split_once(&format!("pub async fn {command}("))
            .and_then(|(_, rest)| rest.split_once("CommandError> {"))
            .unwrap_or_else(|| panic!("{command} not found"));
        let first = body.trim_start().lines().next().unwrap();
        assert!(
            first.ends_with(guard),
            "{command} must start with `{guard}`, found `{first}`"
        );
    }
}

fn collect_rust_sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            collect_rust_sources(&path, out);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            out.push(path);
        }
    }
}

/// The name and return type (`""` when there is none) of every `#[tauri::command]` function.
fn command_signatures_in(source: &str) -> Vec<(String, String)> {
    let mut found = Vec::new();
    let mut offset = 0;
    for line in source.split_inclusive('\n') {
        offset += line.len();
        // Only the attribute itself, not a comment that mentions it.
        if !line.trim_start().starts_with("#[tauri::command") {
            continue;
        }
        let (_, function) = source[offset..]
            .split_once("fn ")
            .expect("a function follows #[tauri::command]");
        let name_end = function
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '_')
            .unwrap();
        let params = function.find('(').unwrap();
        let mut depth = 0;
        let after_params = function[params..]
            .find(|c| {
                match c {
                    '(' => depth += 1,
                    ')' => depth -= 1,
                    _ => {}
                }
                depth == 0
            })
            .map(|end| &function[params + end + 1..])
            .expect("the parameter list is closed");
        let (returns, _) = after_params.split_once('{').unwrap();
        let returns = returns.trim().trim_start_matches("->").trim();
        found.push((function[..name_end].to_string(), returns.to_string()));
    }
    found
}

#[test]
fn the_command_signature_scanner_reads_every_shape() {
    let source = r#"
        /// Like every #[tauri::command], this one has a comment.
        #[tauri::command]
        #[allow(clippy::too_many_arguments)]
        pub async fn long_one(
            range: Option<(f64, f64)>,
            state: State<'_, AppState>,
        ) -> Result<(String, String), CommandError> {
        }
        #[tauri::command(rename_all = "snake_case")]
        pub fn plain() -> String { String::new() }
        #[tauri::command]
        fn nothing(app: AppHandle) {}
    "#;
    let found = command_signatures_in(source);
    let found: Vec<_> = found
        .iter()
        .map(|(name, returns)| (name.as_str(), returns.as_str()))
        .collect();
    assert_eq!(
        found,
        [
            ("long_one", "Result<(String, String), CommandError>"),
            ("plain", "String"),
            ("nothing", ""),
        ]
    );
}

#[test]
fn every_command_returns_a_command_error() {
    let mut files = Vec::new();
    collect_rust_sources(&manifest_dir().join("src"), &mut files);
    let commands: Vec<_> = files
        .iter()
        .flat_map(|file| command_signatures_in(&fs::read_to_string(file).unwrap()))
        .collect();

    // A command the scanner cannot see would escape the check below.
    let names: BTreeSet<String> = commands.iter().map(|(name, _)| name.clone()).collect();
    let registered = registered_commands();
    let unseen: Vec<_> = registered.difference(&names).collect();
    let unregistered: Vec<_> = names.difference(&registered).collect();
    assert!(
        unseen.is_empty() && unregistered.is_empty() && commands.len() == registered.len(),
        "found {} commands, {} are registered.\n  not found in the sources: {unseen:?}\n  not registered: {unregistered:?}",
        commands.len(),
        registered.len()
    );

    let wrong: Vec<_> = commands
        .iter()
        .filter(|(_, returns)| {
            !(returns.starts_with("Result<") && returns.ends_with("CommandError>"))
        })
        .map(|(name, returns)| format!("{name} -> {returns}"))
        .collect();
    assert!(
        wrong.is_empty(),
        "Commands must return Result<_, CommandError>:\n  {}",
        wrong.join("\n  ")
    );
}
