use super::*;
use domain::crossfade::equal_power_gains;

const RATE: u32 = 48_000;
const MS: u64 = 1_000_000;

/// The gain of a fade at one media time, written out the long way.
fn reference_gain(fade: Fade, at_ns: f64) -> f32 {
    let mut gain = 1.0;
    if fade.in_ns > 0 {
        gain *= equal_power_gains(at_ns / fade.in_ns as f64).1;
    }
    if fade.out_ns > 0 {
        gain *= equal_power_gains((at_ns - fade.out_from_ns as f64) / fade.out_ns as f64).0;
    }
    gain as f32
}

fn faded(fade: Fade, start_ns: u64, channels: usize, frames: usize) -> Vec<f32> {
    let mut samples = vec![1.0f32; frames * channels];
    fade.apply(
        bytemuck::cast_slice_mut(&mut samples),
        start_ns,
        channels,
        RATE,
    );
    samples
}

#[test]
fn every_channel_of_a_frame_gets_the_gain_of_its_media_time() {
    let fades = [
        Fade {
            in_ns: 30 * MS,
            ..Fade::default()
        },
        Fade {
            out_from_ns: 20 * MS,
            out_ns: 40 * MS,
            ..Fade::default()
        },
        Fade {
            in_ns: 50 * MS,
            out_from_ns: 30 * MS,
            out_ns: 25 * MS,
        },
    ];
    for fade in fades {
        for start_ms in [0, 10, 25, 45, 80] {
            for channels in [1, 2, 6] {
                let start_ns = start_ms * MS;
                let samples = faded(fade, start_ns, channels, 1024);
                for (frame, gains) in samples.chunks(channels).enumerate() {
                    let at_ns = start_ns as f64 + frame as f64 * 1e9 / f64::from(RATE);
                    let expected = reference_gain(fade, at_ns);
                    for gain in gains {
                        assert!(
                            (gain - expected).abs() < 1e-6,
                            "{fade:?} at {at_ns} ns: {gain} instead of {expected}"
                        );
                    }
                }
            }
        }
    }
}

#[test]
fn audio_outside_both_ramps_is_left_untouched() {
    let fade = Fade {
        in_ns: 100 * MS,
        out_from_ns: 500 * MS,
        out_ns: 100 * MS,
    };
    assert!(!fade.is_unity_between(0, 20 * MS));
    assert!(!fade.is_unity_between(99 * MS, 119 * MS));
    assert!(fade.is_unity_between(100 * MS, 120 * MS));
    assert!(fade.is_unity_between(480 * MS, 500 * MS));
    assert!(!fade.is_unity_between(481 * MS, 501 * MS));
    assert!(!fade.is_unity_between(700 * MS, 720 * MS));
}

#[test]
fn a_shared_buffer_is_copied_only_inside_a_ramp() {
    gst::init().expect("GStreamer");
    let pad = gst::Pad::builder(gst::PadDirection::Src)
        .name("src")
        .build();
    let control = FadeControl::default();
    control.store(Fade {
        out_from_ns: 1_000 * MS,
        out_ns: 100 * MS,
        ..Fade::default()
    });
    install_fade(&pad, Arc::clone(&control));

    let received = Arc::new(Mutex::new(Vec::new()));
    let sink = {
        let received = Arc::clone(&received);
        gst::Pad::builder(gst::PadDirection::Sink)
            .name("sink")
            .chain_function(move |_, _, buffer| {
                let map = buffer.map_readable().expect("readable");
                received.lock_safe().push(map.as_slice().as_ptr() as usize);
                Ok(gst::FlowSuccess::Ok)
            })
            .build()
    };
    pad.set_active(true).expect("active src");
    sink.set_active(true).expect("active sink");
    pad.link(&sink).expect("linked");
    pad.push_event(gst::event::StreamStart::new("fade"));
    let caps = gst::Caps::builder("audio/x-raw")
        .field("format", "F32LE")
        .field("layout", "interleaved")
        .field("channels", 2i32)
        .field("rate", RATE as i32)
        .build();
    pad.push_event(gst::event::Caps::new(&caps));
    pad.push_event(gst::event::Segment::new(&gst::FormattedSegment::<
        gst::ClockTime,
    >::new()));

    let push = |at_ms: u64| {
        let mut buffer = gst::Buffer::from_mut_slice(vec![0u8; 480 * 8]);
        if let Some(buffer) = buffer.get_mut() {
            buffer.set_pts(gst::ClockTime::from_mseconds(at_ms));
        }
        let original = buffer.map_readable().expect("readable").as_slice().as_ptr() as usize;
        // Held on to, so writing to it needs a copy.
        let shared = buffer.clone();
        pad.push(buffer).expect("pushed");
        drop(shared);
        received.lock_safe().pop() == Some(original)
    };
    assert!(push(500), "ten seconds of waiting must not copy audio");
    assert!(!push(1_050), "the ramp itself has to write");
}
