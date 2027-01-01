//! Tests for the `auralune_dsp` element in a real GStreamer pipeline.

use audio_engine::dsp_node::{AuraluneDsp, register_dsp_element};
use dsp_api::{DspEngine, DspParams};
use gstreamer as gst;
use gstreamer::prelude::*;
use gstreamer_app as gst_app;

const SOURCE: &str = "audiotestsrc wave=sine freq=440 num-buffers=60 samplesperbuffer=1024 ! \
     audio/x-raw,format=F32LE,rate=44100,channels=2,layout=interleaved";

struct Output {
    bytes: Vec<u8>,
    pts_ns: Vec<u64>,
}

impl Output {
    fn frames(&self) -> usize {
        self.bytes.len() / (2 * size_of::<f32>())
    }
}

/// Runs a `SOURCE [! auralune_dsp] ! appsink` pipeline and collects every output buffer.
fn run(with_dsp: Option<DspParams>, switch_engine_after: Option<(usize, DspEngine)>) -> Output {
    gst::init().unwrap();
    let _ = register_dsp_element();
    let desc = match with_dsp {
        Some(_) => format!("{SOURCE} ! auralune_dsp name=dsp ! appsink name=sink sync=false"),
        None => format!("{SOURCE} ! appsink name=sink sync=false"),
    };
    let pipeline = gst::parse::launch(&desc)
        .unwrap()
        .downcast::<gst::Pipeline>()
        .unwrap();
    let dsp = pipeline
        .by_name("dsp")
        .map(|e| e.downcast::<AuraluneDsp>().unwrap());
    if let (Some(dsp), Some(params)) = (&dsp, with_dsp) {
        dsp.set_params(params).unwrap();
    }
    let sink = pipeline
        .by_name("sink")
        .unwrap()
        .downcast::<gst_app::AppSink>()
        .unwrap();

    pipeline.set_state(gst::State::Playing).unwrap();
    let mut out = Output {
        bytes: Vec::new(),
        pts_ns: Vec::new(),
    };
    let mut buffers = 0usize;
    while let Some(sample) = sink.try_pull_sample(gst::ClockTime::from_seconds(10)) {
        let buffer = sample.buffer().unwrap();
        out.pts_ns
            .push(buffer.pts().map_or(0, gstreamer::ClockTime::nseconds));
        out.bytes
            .extend_from_slice(buffer.map_readable().unwrap().as_slice());
        buffers += 1;
        if let (Some(dsp), Some((after, engine))) = (&dsp, switch_engine_after)
            && buffers == after
        {
            dsp.set_params(dsp.dsp_params().for_engine(engine)).unwrap();
        }
    }
    assert!(sink.is_eos(), "the pipeline must reach EOS (no deadlock)");
    pipeline.set_state(gst::State::Null).unwrap();
    out
}

#[test]
fn test_bypass_is_bit_perfect() {
    let reference = run(None, None);
    let bypassed = run(Some(DspParams::default()), None);
    assert!(!reference.bytes.is_empty());
    assert_eq!(
        bypassed.bytes, reference.bytes,
        "Bypass must pass samples through unchanged"
    );
}

#[test]
fn test_rubberband_double_tempo_halves_duration_with_monotonic_timestamps() {
    let input_frames = run(None, None).frames();
    let params = DspParams {
        engine: DspEngine::RubberBand,
        tempo_ratio: 2.0,
        ..DspParams::default()
    };
    let out = run(Some(params), None);

    let ratio = out.frames() as f64 / input_frames as f64;
    assert!(
        (0.40..=0.60).contains(&ratio),
        "expected ~0.5× the length, got {ratio:.3}"
    );
    assert!(
        out.pts_ns.windows(2).all(|w| w[1] > w[0]),
        "timestamps must increase monotonically"
    );
}

#[test]
fn test_soundtouch_slower_tempo_lengthens_output() {
    let input_frames = run(None, None).frames();
    let params = DspParams {
        engine: DspEngine::SoundTouch,
        tempo_ratio: 0.5,
        ..DspParams::default()
    };
    let out = run(Some(params), None);
    let ratio = out.frames() as f64 / input_frames as f64;
    assert!(
        (1.6..=2.4).contains(&ratio),
        "expected ~2× the length, got {ratio:.3}"
    );
}

#[test]
fn test_switching_engines_mid_stream_keeps_the_stream_flowing() {
    let params = DspParams {
        engine: DspEngine::RubberBand,
        pitch_semitones: 3.0,
        ..DspParams::default()
    };
    let out = run(Some(params), Some((10, DspEngine::Bypass)));
    assert!(out.frames() > 0);

    let out = run(
        Some(DspParams::default()),
        Some((10, DspEngine::SoundTouch)),
    );
    assert!(out.frames() > 0);

    // The two Rubber Band engines are separate processors, so changing between them is a switch.
    for (from, to) in [
        (DspEngine::RubberBand, DspEngine::RubberBandR3),
        (DspEngine::RubberBandR3, DspEngine::RubberBand),
    ] {
        let params = DspParams {
            engine: from,
            tempo_ratio: 0.5,
            ..DspParams::default()
        };
        let frames = run(Some(params), Some((10, to))).frames();
        // 60 buffers of 1024 frames at half speed. The switch drops what the old engine held.
        assert!(
            (80_000..=130_000).contains(&frames),
            "{from} to {to}: {frames} frames"
        );
    }
}

#[test]
fn test_block_size_change_while_idle_is_applied() {
    gst::init().unwrap();
    let _ = register_dsp_element();
    let dsp = AuraluneDsp::new(Some("dsp_block"));
    dsp.set_block_size(100_000);
    assert_eq!(dsp.block_size(), 16384, "the block size is clamped");
    dsp.set_block_size(1024);
    assert_eq!(dsp.block_size(), 1024);
}

#[test]
fn test_very_slow_tempo_keeps_all_audio_and_monotonic_timestamps() {
    // Tempo 0.25 yields ~4× more frames than go in, more than 16 blocks per `chain`
    // call; all output must arrive in order, without lost samples.
    let input_frames = run(None, None).frames();
    let params = DspParams {
        engine: DspEngine::RubberBand,
        tempo_ratio: 0.25,
        ..DspParams::default()
    };
    let out = run(Some(params), None);
    let ratio = out.frames() as f64 / input_frames as f64;
    assert!(
        (3.2..=4.8).contains(&ratio),
        "expected ~4× the length, got {ratio:.3}"
    );
    assert!(out.pts_ns.windows(2).all(|w| w[1] > w[0]));
}

#[test]
fn test_only_active_engine_is_prepared() {
    gst::init().unwrap();
    let _ = register_dsp_element();

    let run_checked = |initial: DspParams, switch_after: Option<(usize, DspEngine)>| {
        let desc = format!("{SOURCE} ! auralune_dsp name=dsp ! appsink name=sink sync=false");
        let pipeline = gst::parse::launch(&desc)
            .unwrap()
            .downcast::<gst::Pipeline>()
            .unwrap();
        let dsp = pipeline
            .by_name("dsp")
            .unwrap()
            .downcast::<AuraluneDsp>()
            .unwrap();
        dsp.set_params(initial).unwrap();
        let sink = pipeline
            .by_name("sink")
            .unwrap()
            .downcast::<gst_app::AppSink>()
            .unwrap();

        pipeline.set_state(gst::State::Playing).unwrap();
        let mut buffers = 0usize;
        while sink
            .try_pull_sample(gst::ClockTime::from_seconds(10))
            .is_some()
        {
            buffers += 1;
            if let Some((after, next_engine)) = switch_after
                && buffers == after
            {
                dsp.set_params(dsp.dsp_params().for_engine(next_engine))
                    .unwrap();
            }
        }
        assert!(sink.is_eos());
        let prepared = dsp.prepared_engine();
        pipeline.set_state(gst::State::Null).unwrap();
        prepared
    };

    // Bypass prepares nothing.
    assert_eq!(run_checked(DspParams::default(), None), None);

    // Each Rubber Band engine prepares only itself.
    for engine in [DspEngine::RubberBand, DspEngine::RubberBandR3] {
        let params = DspParams {
            engine,
            pitch_semitones: 1.0,
            ..DspParams::default()
        };
        assert_eq!(run_checked(params, None), Some(engine));
    }

    // Starting in Bypass and switching to SoundTouch mid-stream prepares only SoundTouch.
    assert_eq!(
        run_checked(DspParams::default(), Some((10, DspEngine::SoundTouch))),
        Some(DspEngine::SoundTouch)
    );
}

/// Regression (BUG-024): the blocks built by the element carry no DISCONT flag of their own, so
/// the analyser downstream kept its pre-seek timestamps and the FFT bars froze after a seek
/// while Rubber Band / SoundTouch was active.
fn first_block_flags_after_flush_seek(engine: DspEngine) -> (bool, bool) {
    gst::init().unwrap();
    let _ = register_dsp_element();
    let pipeline = gst::parse::launch(
        "audiotestsrc wave=sine freq=440 samplesperbuffer=1024 ! \
         audio/x-raw,format=F32LE,rate=44100,channels=2,layout=interleaved ! \
         auralune_dsp name=dsp ! appsink name=sink sync=false max-buffers=4 drop=false",
    )
    .unwrap()
    .downcast::<gst::Pipeline>()
    .unwrap();
    pipeline
        .by_name("dsp")
        .unwrap()
        .downcast::<AuraluneDsp>()
        .unwrap()
        .set_params(DspParams {
            engine,
            tempo_ratio: 0.88,
            ..DspParams::default()
        })
        .unwrap();
    let sink = pipeline
        .by_name("sink")
        .unwrap()
        .downcast::<gst_app::AppSink>()
        .unwrap();

    pipeline.set_state(gst::State::Playing).unwrap();
    let timeout = gst::ClockTime::from_seconds(10);
    let first = sink.try_pull_sample(timeout).expect("first sample");
    let first_is_discont = first
        .buffer()
        .unwrap()
        .flags()
        .contains(gst::BufferFlags::DISCONT);
    for _ in 0..8 {
        sink.try_pull_sample(timeout).expect("steady-state sample");
    }

    let target = gst::ClockTime::from_seconds(30);
    pipeline
        .seek_simple(gst::SeekFlags::FLUSH, target)
        .expect("flush seek");
    let after_seek_is_discont = loop {
        let sample = sink
            .try_pull_sample(timeout)
            .expect("sample after the seek");
        let buffer = sample.buffer().unwrap();
        // Samples queued before the flush are dropped, but wait for the new timeline anyway.
        if buffer.pts().is_some_and(|pts| pts >= target) {
            break buffer.flags().contains(gst::BufferFlags::DISCONT);
        }
    };
    pipeline.set_state(gst::State::Null).unwrap();
    (first_is_discont, after_seek_is_discont)
}

#[test]
fn test_rubberband_marks_first_block_after_flush_seek_as_discont() {
    let (first, after_seek) = first_block_flags_after_flush_seek(DspEngine::RubberBand);
    assert!(first, "the first block of the stream starts a timeline");
    assert!(
        after_seek,
        "the first block after a flush seek must carry DISCONT so the analyser resyncs"
    );
}

#[test]
fn test_soundtouch_marks_first_block_after_flush_seek_as_discont() {
    let (first, after_seek) = first_block_flags_after_flush_seek(DspEngine::SoundTouch);
    assert!(first);
    assert!(after_seek);
}

#[test]
fn test_rubberband_processes_again_when_the_pipeline_restarts_after_eos() {
    gst::init().unwrap();
    let _ = register_dsp_element();
    let desc = format!("{SOURCE} ! auralune_dsp name=dsp ! appsink name=sink sync=false");
    let pipeline = gst::parse::launch(&desc)
        .unwrap()
        .downcast::<gst::Pipeline>()
        .unwrap();
    let dsp = pipeline
        .by_name("dsp")
        .unwrap()
        .downcast::<AuraluneDsp>()
        .unwrap();
    dsp.set_params(DspParams {
        engine: DspEngine::RubberBand,
        pitch_semitones: 1.0,
        ..DspParams::default()
    })
    .unwrap();
    let sink = pipeline
        .by_name("sink")
        .unwrap()
        .downcast::<gst_app::AppSink>()
        .unwrap();

    let play_to_eos = || {
        pipeline.set_state(gst::State::Playing).unwrap();
        let mut frames = 0;
        while let Some(sample) = sink.try_pull_sample(gst::ClockTime::from_seconds(10)) {
            frames += sample.buffer().unwrap().size() / (2 * size_of::<f32>());
        }
        assert!(sink.is_eos(), "the pipeline must reach EOS");
        pipeline.set_state(gst::State::Null).unwrap();
        frames
    };
    let first = play_to_eos();
    let second = play_to_eos();

    assert!(
        second * 10 >= first * 9,
        "the replay produced {second} frames, the first play {first}"
    );
}
