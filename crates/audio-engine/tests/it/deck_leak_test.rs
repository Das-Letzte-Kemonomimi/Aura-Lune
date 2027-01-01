//! Moving through the queue must not leave the decoders of earlier tracks behind.
//!
//! Every track gets its own source bin, and a crossfaded change builds a whole new join. The test
//! keeps a weak reference to each of those elements and to everything inside them.

use crate::common::*;
use audio_engine::AudioEngine;
use domain::queue::LoopMode;
use gstreamer as gst;
use gstreamer::glib;
use gstreamer::prelude::*;
use std::time::Duration;

const CHANGES: usize = 40;
const CROSSFADE_MS: u64 = 200;

fn pipeline_of(element: &gst::Element) -> gst::Pipeline {
    let mut object: gst::Object = element.clone().upcast();
    loop {
        if let Some(pipeline) = object.downcast_ref::<gst::Pipeline>() {
            return pipeline.clone();
        }
        object = object.parent().expect("the sink sits inside a pipeline");
    }
}

fn with_descendants(element: &gst::Element, found: &mut Vec<gst::Element>) {
    found.push(element.clone());
    if let Some(bin) = element.downcast_ref::<gst::Bin>() {
        for child in bin.children() {
            with_descendants(&child, found);
        }
    }
}

/// What playing has added to the pipeline: the join, the sources and all they are made of.
fn deck_elements(pipeline: &gst::Pipeline, permanent: &[gst::Element]) -> Vec<gst::Element> {
    let mut found = Vec::new();
    for child in pipeline.children() {
        if !permanent.contains(&child) {
            with_descendants(&child, &mut found);
        }
    }
    found
}

fn remember(seen: &mut Vec<glib::WeakRef<gst::Element>>, elements: Vec<gst::Element>) {
    for element in elements {
        if !seen
            .iter()
            .any(|weak| weak.upgrade().as_ref() == Some(&element))
        {
            seen.push(element.downgrade());
        }
    }
}

/// An engine playing into its own fakesink, its pipeline and the elements that are always there.
fn observed_engine() -> (AudioEngine, gst::Pipeline, Vec<gst::Element>) {
    gst::init().expect("gst init");
    let sink = gst::ElementFactory::make("fakesink")
        .property("sync", true)
        .build()
        .expect("fakesink");
    let engine = AudioEngine::with_sink(sink.clone()).expect("engine");
    let pipeline = pipeline_of(&sink);
    let permanent = pipeline.children();
    (engine, pipeline, permanent)
}

/// Expects the join, the current source and the prepared one in the pipeline, and nothing else
/// of all that was `seen` still alive.
fn assert_only_current_and_prepared(
    pipeline: &gst::Pipeline,
    permanent: &[gst::Element],
    seen: &mut Vec<glib::WeakRef<gst::Element>>,
) {
    let live = deck_elements(pipeline, permanent);
    remember(seen, live.clone());

    let added: Vec<_> = pipeline
        .children()
        .into_iter()
        .filter(|child| !permanent.contains(child))
        .map(|child| child.name())
        .collect();
    assert_eq!(
        added.len(),
        3,
        "expected the join, the current source and the prepared one: {added:?}"
    );
    let left_over: Vec<_> = seen
        .iter()
        .filter_map(glib::WeakRef::upgrade)
        .filter(|element| !live.contains(element))
        .map(|element| element.name())
        .collect();
    assert!(
        left_over.is_empty(),
        "{} of {} elements from earlier tracks are still alive: {left_over:?}",
        left_over.len(),
        seen.len()
    );
}

#[test]
fn many_track_changes_keep_only_the_current_and_prepared_decoders() {
    let (engine, pipeline, permanent) = observed_engine();

    let tones = Tones::new("deck-leak");
    let items = (0..3)
        .map(|i| tones.item(&format!("track{i}"), 440.0, 0.2))
        .collect();
    play_queue(&engine, items);
    engine.set_loop_mode(LoopMode::Queue);

    let mut seen = Vec::new();
    for change in 0..CHANGES {
        // Ten changes without crossfade, then ten with it, so both kinds of deck replace each other.
        let crossfade = (change / 10) % 2 == 1;
        engine.set_crossfade_duration_ms(if crossfade { CROSSFADE_MS } else { 0 });
        run_until(&engine, reached(40));
        remember(&mut seen, deck_elements(&pipeline, &permanent));

        let before = current_id(&engine);
        if change % 4 == 3 {
            // The track runs out and the prepared one takes over.
            engine.seek(Duration::from_millis(2500)).expect("seek");
        } else {
            engine.play_next().expect("next");
        }
        run_until(&engine, |engine| current_id(engine) != before);
    }
    // Lets the last overlap end and the following track get prepared.
    run_until(&engine, reached(CROSSFADE_MS + 500));
    assert_only_current_and_prepared(&pipeline, &permanent, &mut seen);
    // Otherwise the checks above would have had nothing to find.
    assert!(seen.len() > CHANGES, "only {} elements seen", seen.len());
}

/// The changes above come about 40 ms into a track, before the one it replaced is retired. Here
/// the overlaps run their course and the deck plays on.
#[test]
fn a_track_that_has_faded_out_is_unplugged() {
    let (engine, pipeline, permanent) = observed_engine();
    engine.set_crossfade_duration_ms(CROSSFADE_MS);
    let tones = Tones::new("deck-leak-overlap");
    let items = (0..3)
        .map(|i| tones.item(&format!("track{i}"), 440.0, 0.2))
        .collect();
    play_queue(&engine, items);
    engine.set_loop_mode(LoopMode::Queue);
    run_until(&engine, reached(40));

    let mut seen = Vec::new();
    for by_hand in [true, false] {
        let before = current_id(&engine);
        if by_hand {
            engine.play_next().expect("next");
        }
        // Otherwise the track runs into its own crossfade.
        run_until(&engine, |engine| {
            current_id(engine) != before && engine.is_overlapping()
        });
        remember(&mut seen, deck_elements(&pipeline, &permanent));

        run_until(&engine, |engine| !engine.is_overlapping());
        // Lets the following track get prepared.
        run_until(&engine, reached(CROSSFADE_MS + 500));
        assert_only_current_and_prepared(&pipeline, &permanent, &mut seen);
    }
}
