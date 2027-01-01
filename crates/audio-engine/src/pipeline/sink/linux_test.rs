use super::*;

/// Otherwise WirePlumber applies the volume of an earlier run on top of the app's own.
#[test]
fn the_system_is_told_not_to_restore_an_earlier_volume_or_device() {
    gst::init().unwrap();
    let sink = build_audio_sink().unwrap();
    // `autoaudiosink`, the last resort, takes no properties for its stream.
    if sink.find_property("stream-properties").is_none() {
        return;
    }

    let props = sink.property::<gst::Structure>("stream-properties");
    for name in ["state.restore-props", "state.restore-target"] {
        assert_eq!(props.get::<String>(name).as_deref(), Ok("false"), "{name}");
    }
}
