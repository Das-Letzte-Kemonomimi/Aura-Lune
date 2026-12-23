use super::*;

#[test]
fn the_fader_thread_ends_with_the_last_handle() {
    gst::init().expect("GStreamer");
    let volume = gst::ElementFactory::make("volume")
        .build()
        .expect("volume element");
    let fader = VolumeFader::spawn(volume.clone(), Arc::default());
    let shared = Arc::downgrade(&fader.0.shared);
    let clone = fader.clone();
    drop(fader);
    assert!(shared.upgrade().is_some());
    drop(clone);
    assert!(shared.upgrade().is_none(), "the worker still runs");
}
