//! Building the stem mixer.

use super::*;

#[test]
fn a_stem_mixer_that_cannot_be_built_leaves_nothing_in_the_pipeline() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    let count = |engine: &AudioEngine| engine.graph.pipeline.children().len();
    let before = count(&engine);
    // `queue_in` takes one link only, so a second mixer cannot be connected to it.
    let mixer = engine.build_stem_mixer(&[]).expect("first mixer");
    assert!(engine.build_stem_mixer(&[]).is_err());
    mixer.remove();
    assert_eq!(count(&engine), before);
}
