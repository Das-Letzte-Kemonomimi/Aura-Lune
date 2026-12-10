use audio_engine::{
    cached_file_sha256, calculate_file_sha256, get_analysis_capabilities, get_models_dir,
    get_stems_cache_dir, verify_file_sha256, DeviceManager,
};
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
		a2dp-sink: SBC (sinks: 1, sources: 0, priority: 131, available: yes)
		a2dp-sink-sbc_xq: SBC-XQ (sinks: 1, sources: 0, priority: 130, available: yes)
		a2dp-sink-ldac: Sony LDAC (sinks: 1, sources: 0, priority: 140, available: yes)
	Ports:
		headset-output: Słuchawki
"#;
    let cards = DeviceManager::parse_cards(sample);
    assert_eq!(cards.len(), 2);

    let scarlett = &cards[0];
    assert_eq!(scarlett.name, "alsa_card.usb-Focusrite_Scarlett_Solo");
    assert!(scarlett.supports_pro_audio());
    assert!(!scarlett.is_bluetooth);

    let bt = &cards[1];
    assert!(bt.is_bluetooth);
    let codecs = bt.available_bluetooth_codecs();
    assert!(codecs.contains(&BluetoothCodec::Sbc));
    assert!(codecs.contains(&BluetoothCodec::SbcXq));
    assert!(codecs.contains(&BluetoothCodec::Ldac));
}

#[test]
fn test_models_and_stems_dir_resolution() {
    let models_dir = get_models_dir();
    assert!(models_dir.to_str().unwrap().contains("models"));

    let stems_dir = get_stems_cache_dir();
    assert!(stems_dir.to_str().unwrap().contains("stems"));
}

#[test]
fn test_file_sha256_calculation() {
    let temp_dir = std::env::temp_dir();
    let test_file = temp_dir.join("auralune_sha256_test.txt");
    fs::write(&test_file, b"Auralune Kitsune Player Test").unwrap();

    let hash = calculate_file_sha256(&test_file).unwrap();
    assert_eq!(hash.len(), 64);

    let verified = verify_file_sha256(&test_file, &hash);
    assert!(verified);

    let failed = verify_file_sha256(
        &test_file,
        "0000000000000000000000000000000000000000000000000000000000000000",
    );
    assert!(!failed);

    let _ = fs::remove_file(test_file);
}

#[test]
fn test_cached_file_sha256_rehashes_when_the_file_changes() {
    let test_file =
        std::env::temp_dir().join(format!("auralune_sha256_cache_{}.txt", std::process::id()));
    fs::write(&test_file, b"first contents").unwrap();
    let first = cached_file_sha256(&test_file).unwrap();
    assert_eq!(first, calculate_file_sha256(&test_file).unwrap());
    assert_eq!(cached_file_sha256(&test_file).unwrap(), first);

    // A different size invalidates the entry even when the mtime does not move.
    fs::write(&test_file, b"second, longer contents").unwrap();
    let second = cached_file_sha256(&test_file).unwrap();
    assert_ne!(second, first);
    assert_eq!(second, calculate_file_sha256(&test_file).unwrap());

    let _ = fs::remove_file(test_file);
}

#[test]
fn test_model_catalog_and_capabilities() {
    let caps = get_analysis_capabilities();
    assert!(!caps.acceleration_provider.is_empty());
    assert!(!caps.models.is_empty());
    assert!(caps.models.iter().any(|m| m.id == "htdemucs_v4"));
    assert!(caps.models.iter().any(|m| m.id == "htdemucs_6s"));
    assert!(caps.models.iter().any(|m| m.id == "uvr_mdx_karaoke"));
    assert!(caps.models.iter().any(|m| m.id == "spotify_basic_pitch"));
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
