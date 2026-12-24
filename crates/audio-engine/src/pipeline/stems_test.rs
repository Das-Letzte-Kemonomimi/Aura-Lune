//! Building the stem mixer.

use super::*;

#[test]
fn a_stem_mixer_that_cannot_be_built_leaves_nothing_in_the_pipeline() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    let count = |engine: &AudioEngine| {
        let pipeline = engine.inner.lock_safe().pipeline.clone();
        pipeline.children().len()
    };
    let before = count(&engine);
    // `queue_in` takes one link only, so a second mixer cannot be connected to it.
    let (pipeline, queue_sink_pad) = {
        let _source_guard = engine.source_lock.lock_safe();
        engine.teardown_source_unlocked().expect("empty source")
    };
    let mixer = engine
        .build_stem_mixer(&pipeline, &queue_sink_pad, &[])
        .expect("first mixer");
    assert!(
        engine
            .build_stem_mixer(&pipeline, &queue_sink_pad, &[])
            .is_err()
    );
    mixer.remove(&pipeline);
    assert_eq!(count(&engine), before);
}
