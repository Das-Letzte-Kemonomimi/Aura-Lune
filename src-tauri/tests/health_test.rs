use auralune_desktop::commands::health::{PluginNeed, bundles_plugins, plugin_health};
use auralune_desktop::platform::health::{
    AudioBackendProbe, parse_pactl_server, parse_pipewire_version,
};
use auralune_desktop::updater::InstallKind;

const AAC: &[PluginNeed] = &[
    PluginNeed {
        elements: &["qtdemux"],
        set: "good",
    },
    PluginNeed {
        elements: &["avdec_aac", "faad"],
        set: "libav",
    },
];

#[test]
fn a_format_works_with_any_of_its_decoders() {
    let health = plugin_health("aac", AAC, |name| ["qtdemux", "faad"].contains(&name));

    assert_eq!(health.found, ["qtdemux", "faad"]);
    assert!(health.missing_sets.is_empty());
}

#[test]
fn a_missing_decoder_names_its_plugin_set() {
    let health = plugin_health("aac", AAC, |name| name == "qtdemux");
    assert_eq!(health.missing_sets, ["libav"]);

    let nothing = plugin_health("aac", AAC, |_| false);
    assert_eq!(nothing.missing_sets, ["good", "libav"]);
}

#[test]
fn a_plugin_set_is_named_once() {
    let needs = [
        PluginNeed {
            elements: &["avdemux_ape"],
            set: "libav",
        },
        PluginNeed {
            elements: &["avdec_ape"],
            set: "libav",
        },
    ];
    assert_eq!(
        plugin_health("ape", &needs, |_| false).missing_sets,
        ["libav"]
    );
}

#[test]
fn only_system_packages_use_the_plugins_of_the_system() {
    assert!(!bundles_plugins(InstallKind::System));
    assert!(!bundles_plugins(InstallKind::DevServer));
    assert!(bundles_plugins(InstallKind::AppImageManaged));
    assert!(bundles_plugins(InstallKind::Flatpak));
    assert!(bundles_plugins(InstallKind::WindowsNsis));
}

#[test]
fn the_sound_server_is_recognised_from_either_tool() {
    assert_eq!(
        parse_pipewire_version("\t*\t\tcore.version = \"1.4.2\"\n").as_deref(),
        Some("1.4.2")
    );
    assert_eq!(parse_pipewire_version("id: 0\n"), None);

    let probe = |name: &str, version: &str| {
        Some(AudioBackendProbe {
            name: name.to_string(),
            version: Some(version.to_string()),
        })
    };
    assert_eq!(
        parse_pactl_server("Server Name: PulseAudio (on PipeWire 1.4.2)\nServer Version: 15.0.0\n"),
        probe("PipeWire", "1.4.2")
    );
    assert_eq!(
        parse_pactl_server("Server Name: pulseaudio\nServer Version: 17.0\n"),
        probe("PulseAudio", "17.0")
    );
    assert_eq!(parse_pactl_server(""), None);
}
