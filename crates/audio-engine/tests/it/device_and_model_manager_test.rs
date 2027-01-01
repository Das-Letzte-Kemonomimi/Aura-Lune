use audio_engine::device::{WASAPI2_DEFAULT_DEVICE_ID, WindowsDeviceCandidate};
use audio_engine::{DeviceManager, cached_file_sha256, calculate_file_sha256};
use domain::device::{AudioSinkKind, BluetoothCodec};
use std::fs;

#[test]
fn test_parse_sample_pactl_output() {
    let sample = r#"
Card #44
	Name: alsa_card.usb-Focusrite_Scarlett_Solo
	Active Profile: HiFi
	Profiles:
		HiFi: Default (sinks: 1, sources: 2, priority: 8500, available: yes)
		pro-audio: Dźwięk w zastosowaniach profesjonalnych (sinks: 1, sources: 1, priority: 1, available: yes)
	Ports:
		[Out] Direct: Direct

Card #766
	Name: bluez_card.78_44_05_D6_DF_61
	Active Profile: a2dp-sink-sbc_xq
	Profiles:
		a2dp-sink: High Fidelity Playback (A2DP Sink, codec LDAC) (sinks: 1, sources: 0, priority: 140, available: yes)
		a2dp-sink-sbc_xq: High Fidelity Playback (A2DP Sink, codec SBC-XQ) (sinks: 1, sources: 0, priority: 131, available: yes)
		a2dp-sink-sbc: High Fidelity Playback (A2DP Sink, codec SBC) (sinks: 1, sources: 0, priority: 130, available: yes)
	Ports:
		headset-output: Słuchawki
"#;
    let cards = DeviceManager::parse_cards(sample);
    assert_eq!(cards.len(), 2);

    let scarlett = &cards[0];
    assert_eq!(scarlett.name, "alsa_card.usb-Focusrite_Scarlett_Solo");
    assert!(scarlett.profiles.iter().any(|p| p.is_pro_audio));
    assert!(!scarlett.is_bluetooth);

    let bt = &cards[1];
    assert!(bt.is_bluetooth);
    // PipeWire gives the plain name to the best codec and names it only in the description.
    let codecs: Vec<_> = bt
        .profiles
        .iter()
        .map(|p| (p.name.as_str(), p.bluetooth_codec.clone()))
        .collect();
    assert_eq!(
        codecs,
        [
            ("a2dp-sink", Some(BluetoothCodec::Ldac)),
            ("a2dp-sink-sbc_xq", Some(BluetoothCodec::SbcXq)),
            ("a2dp-sink-sbc", Some(BluetoothCodec::Sbc)),
        ]
    );
}

#[test]
fn test_cached_file_sha256_rehashes_when_the_file_changes() {
    let test_file =
        std::env::temp_dir().join(format!("auralune_sha256_cache_{}.txt", std::process::id()));
    fs::write(&test_file, b"first contents").unwrap();
    let first = cached_file_sha256(&test_file).unwrap();
    assert_eq!(first, calculate_file_sha256(&test_file).unwrap());
    assert_eq!(
        first, "f86b5a2596473aa9a1f0ae8f9fccf1bd39ae842a80001441b26c98296b718dd3",
        "stem caches and model checks compare this text"
    );
    assert_eq!(cached_file_sha256(&test_file).unwrap(), first);

    // A different size invalidates the entry even when the mtime does not move.
    fs::write(&test_file, b"second, longer contents").unwrap();
    let second = cached_file_sha256(&test_file).unwrap();
    assert_ne!(second, first);
    assert_eq!(second, calculate_file_sha256(&test_file).unwrap());

    let _ = fs::remove_file(test_file);
}

#[test]
fn test_parse_profile_names_containing_colons() {
    let sample = "
Card #44
\tName: alsa_card.usb-fifine_Microphone-00
\tProfiles:
\t\toff: Off (sinks: 0, sources: 0, priority: 0, available: yes)
\t\tinput:analog-stereo: Analog Stereo Input (sinks: 0, sources: 1, priority: 65, available: yes)
\t\toutput:analog-stereo+input:analog-stereo: Analog Stereo Duplex (sinks: 1, sources: 1, priority: 6565, available: yes)
\t\toutput:hdmi-stereo-extra2: Digital Stereo (HDMI 3) Output (sinks: 1, sources: 0, priority: 5700, available: no)
\t\tpro-audio: Pro Audio (sinks: 1, sources: 1, priority: 1, available: yes)
\tActive Profile: output:analog-stereo+input:analog-stereo
\tPorts:
";
    let card = &DeviceManager::parse_cards(sample)[0];

    let names: Vec<&str> = card.profiles.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "off",
            "input:analog-stereo",
            "output:analog-stereo+input:analog-stereo",
            "output:hdmi-stereo-extra2",
            "pro-audio",
        ]
    );
    assert_eq!(
        card.profiles[3].description,
        "Digital Stereo (HDMI 3) Output"
    );
    assert!(!card.profiles[3].available);
    assert_eq!(card.active_profile.as_deref(), Some(names[2]));
    // Leaving Pro Audio must never land on a profile without a speaker output.
    assert_eq!(
        card.standard_output_profile().map(|p| p.name.as_str()),
        Some(names[2])
    );
}

#[test]
fn test_parse_output_devices() {
    let sample = r#"Sink #49
	State: SUSPENDED
	Name: alsa_output.pci-0000_03_00.1.hdmi-stereo
	Description: Navi 48 HDMI/DP Audio Controller Digital Stereo (HDMI)
	Sample Specification: s32le 2ch 48000Hz
	Properties:
		device.bus = "pci"
		device.api = "alsa"
		device.profile.description = "Digital Stereo (HDMI)"
		node.nick = "LG ULTRAGEAR"
	Ports:
		hdmi-output-0: HDMI / DisplayPort (type: HDMI, priority: 5900, available)
	Active Port: hdmi-output-0

Sink #50
	State: RUNNING
	Name: alsa_output.usb-fifine_Microphone-00.analog-stereo
	Description: fifine Microphone Analog Stereo
	Sample Specification: s16le 2ch 44100Hz
	Properties:
		device.bus = "usb"
		device.api = "alsa"
		device.profile.description = "Analog Stereo"
		node.nick = "fifine Microphone"
	Active Port: analog-output-speaker

Sink #71
	State: RUNNING
	Name: easyeffects_sink
	Description: Easy Effects Sink
	Sample Specification: float32le 2ch 48000Hz
	Properties:
		node.virtual = "true"
"#;
    let sinks = DeviceManager::parse_sinks(sample);

    let summary: Vec<(&str, AudioSinkKind)> =
        sinks.iter().map(|s| (s.label.as_str(), s.kind)).collect();
    assert_eq!(
        summary,
        [
            ("LG ULTRAGEAR", AudioSinkKind::Hdmi),
            ("fifine Microphone", AudioSinkKind::Usb),
            ("Easy Effects Sink", AudioSinkKind::Virtual),
        ]
    );
    assert_eq!(
        sinks[1].name,
        "alsa_output.usb-fifine_Microphone-00.analog-stereo"
    );
    assert_eq!(sinks[1].detail.as_deref(), Some("Analog Stereo"));
    assert_eq!(sinks[1].sample_rate_hz, Some(44_100));
    assert_eq!(sinks[1].sample_format.as_deref(), Some("s16le"));
    assert_eq!(sinks[2].detail, None);
}

#[test]
fn test_select_windows_sink_indices_prefers_wasapi2_and_hides_virtual_default() {
    let real_speakers = r"\\?\SWD#MMDEVAPI#{0.0.0.00000000}.{51865b81-8d05-4833-9306-05ccc84bfa3b}#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
    let real_hdmi = r"\\?\SWD#MMDEVAPI#{0.0.0.00000000}.{afc39ff7-ac01-4d3d-b9f3-7e6603eb2d01}#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
    let candidates = vec![
        WindowsDeviceCandidate {
            id: WASAPI2_DEFAULT_DEVICE_ID.to_string(),
            label: "Default Audio Render Device".to_string(),
            api: Some("wasapi2".to_string()),
            is_default: true,
        },
        WindowsDeviceCandidate {
            id: real_speakers.to_string(),
            label: "Speakers (fifine Microphone)".to_string(),
            api: Some("wasapi2".to_string()),
            is_default: false,
        },
        WindowsDeviceCandidate {
            id: real_speakers.to_string(),
            label: "Speakers (fifine Microphone)".to_string(),
            api: Some("wasapi2".to_string()),
            is_default: false,
        },
        WindowsDeviceCandidate {
            id: real_hdmi.to_string(),
            label: "1 - LG ULTRAGEAR (AMD High Definition Audio Device)".to_string(),
            api: Some("wasapi2".to_string()),
            is_default: false,
        },
        WindowsDeviceCandidate {
            id: "{AFC39FF7-AC01-4D3D-B9F3-7E6603EB2D01}".to_string(),
            label: "1 - LG ULTRAGEAR (DirectSound)".to_string(),
            api: Some("directsound".to_string()),
            is_default: false,
        },
        WindowsDeviceCandidate {
            id: "{0.0.0.00000000}.{51865b81-8d05-4833-9306-05ccc84bfa3b}".to_string(),
            label: "Speakers (legacy wasapi)".to_string(),
            api: Some("wasapi".to_string()),
            is_default: false,
        },
    ];

    let indices = DeviceManager::select_windows_sink_indices(&candidates);
    assert_eq!(indices, vec![1, 3]);
}

#[test]
fn test_select_windows_sink_indices_keeps_virtual_default_when_alone() {
    let only_virtual = vec![WindowsDeviceCandidate {
        id: WASAPI2_DEFAULT_DEVICE_ID.to_string(),
        label: "Default Audio Render Device".to_string(),
        api: Some("wasapi2".to_string()),
        is_default: true,
    }];
    assert_eq!(
        DeviceManager::select_windows_sink_indices(&only_virtual),
        vec![0]
    );
}

#[test]
fn test_resolve_windows_default_sink_matches_endpoint_id_and_falls_back() {
    let wasapi2_speakers = r"\\?\SWD#MMDEVAPI#{0.0.0.00000000}.{51865b81-8d05-4833-9306-05ccc84bfa3b}#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
    let wasapi2_sinks = vec![
        WindowsDeviceCandidate {
            id: r"\\?\SWD#MMDEVAPI#{0.0.0.00000000}.{afc39ff7-ac01-4d3d-b9f3-7e6603eb2d01}#{e6327cad-dcec-4949-ae8a-991e976a79d2}".to_string(),
            label: "HDMI".to_string(),
            api: Some("wasapi2".to_string()),
            is_default: false,
        },
        WindowsDeviceCandidate {
            id: wasapi2_speakers.to_string(),
            label: "Speakers".to_string(),
            api: Some("wasapi2".to_string()),
            is_default: false,
        },
    ];

    assert_eq!(
        DeviceManager::resolve_windows_default_sink(
            &wasapi2_sinks,
            Some("{0.0.0.00000000}.{51865B81-8D05-4833-9306-05CCC84BFA3B}"),
        )
        .as_deref(),
        Some(wasapi2_speakers)
    );

    let legacy_id = "{0.0.0.00000000}.{51865b81-8d05-4833-9306-05ccc84bfa3b}";
    let legacy_sinks = vec![WindowsDeviceCandidate {
        id: legacy_id.to_string(),
        label: "Speakers".to_string(),
        api: Some("wasapi".to_string()),
        is_default: false,
    }];
    assert_eq!(
        DeviceManager::resolve_windows_default_sink(
            &legacy_sinks,
            Some("{0.0.0.00000000}.{51865B81-8D05-4833-9306-05CCC84BFA3B}"),
        )
        .as_deref(),
        Some(legacy_id)
    );

    let fallback_sinks = vec![
        WindowsDeviceCandidate {
            id: "first".to_string(),
            label: "First".to_string(),
            api: Some("wasapi2".to_string()),
            is_default: false,
        },
        WindowsDeviceCandidate {
            id: "flagged".to_string(),
            label: "Flagged".to_string(),
            api: Some("wasapi2".to_string()),
            is_default: true,
        },
    ];
    assert_eq!(
        DeviceManager::resolve_windows_default_sink(&fallback_sinks, None).as_deref(),
        Some("flagged")
    );
    assert_eq!(
        DeviceManager::resolve_windows_default_sink(&wasapi2_sinks, None).as_deref(),
        Some(wasapi2_sinks[0].id.as_str())
    );
}

/// The dictionary format changes between versions of the library that reads it.
#[test]
fn the_lyrics_dictionary_is_built_for_the_lindera_in_use() {
    let catalog = audio_engine::get_default_model_catalog();
    let dictionary = catalog
        .iter()
        .find(|model| model.id == audio_engine::lyrics_dictionary::LYRICS_DICTIONARY_ID)
        .expect("the dictionary is in the catalogue");
    let version = include_str!("../../../../Cargo.toml")
        .lines()
        .find_map(|line| line.strip_prefix("lindera = { version = \"="))
        .and_then(|rest| rest.split('"').next())
        .expect("lindera is pinned to one version");
    let url = dictionary.download_url.as_deref().expect("download URL");
    assert!(url.contains(&format!("/v{version}/")), "{url}");
    assert!(dictionary.file_path.ends_with(&version.replace('.', "_")));
}

/// Retired models stay in the catalogue so that old downloads can be deleted, but nobody is
/// offered one that is not on disk.
#[test]
fn a_retired_model_is_listed_only_while_a_copy_is_on_disk() {
    let catalog = audio_engine::get_default_model_catalog();
    let listed = audio_engine::list_available_models();
    for model in &catalog {
        let is_listed = listed.iter().any(|m| m.id == model.id);
        let expected = model.download_url.is_some() || audio_engine::is_installed(model);
        assert_eq!(is_listed, expected, "{}", model.id);
    }
    assert!(catalog.iter().any(|model| model.download_url.is_none()));
}
