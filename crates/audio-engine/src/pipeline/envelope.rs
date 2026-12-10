//! The crossfade envelope of one track, and the mixer's clock. Both run in pad probes on the
//! streaming thread: atomics only, no allocation (crates/AGENTS.md, "Real-Time Audio Safety").

use super::*;
use domain::crossfade::equal_power_gains;

/// How a track's loudness changes over its own timestamps. A short track can still be fading in
/// when its fade-out is already scheduled, so it carries both.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Fade {
    /// Length of the rise from silence at the start of the track; 0 = none.
    pub(super) in_ns: u64,
    /// Media time at which the fall to silence starts.
    pub(super) out_from_ns: u64,
    /// Length of that fall; 0 = none.
    pub(super) out_ns: u64,
}

impl Fade {
    fn is_none(self) -> bool {
        self.in_ns == 0 && self.out_ns == 0
    }

    fn gain(self, at_ns: u64) -> f32 {
        let mut gain = 1.0;
        if self.in_ns > 0 {
            gain *= equal_power_gains(at_ns as f64 / self.in_ns as f64).1;
        }
        if self.out_ns > 0 {
            let progress = at_ns.saturating_sub(self.out_from_ns) as f64 / self.out_ns as f64;
            gain *= equal_power_gains(progress).0;
        }
        gain as f32
    }
}

/// The fade of one track, set by the control plane and read for every buffer.
pub(super) type FadeControl = Arc<AtomicCell<Fade>>;

/// Applies `fade` to the F32LE audio leaving `pad`.
pub(super) fn install_fade(pad: &gst::Pad, fade: FadeControl) {
    let channels = Arc::new(AtomicU32::new(0));
    let rate = Arc::new(AtomicU32::new(0));
    {
        let (channels, rate) = (Arc::clone(&channels), Arc::clone(&rate));
        pad.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |_, info| {
            if let Some(gst::EventView::Caps(caps)) = info.event().map(|event| event.view()) {
                if let Some(s) = caps.caps().structure(0) {
                    let read = |name| s.get::<i32>(name).map_or(0, |v| v.max(0) as u32);
                    channels.store(read("channels"), Ordering::Relaxed);
                    rate.store(read("rate"), Ordering::Relaxed);
                }
            }
            gst::PadProbeReturn::Ok
        });
    }
    pad.add_probe(gst::PadProbeType::BUFFER, move |_, info| {
        let fade = fade.load();
        if fade.is_none() {
            return gst::PadProbeReturn::Ok;
        }
        let Some(gst::PadProbeData::Buffer(ref mut buffer)) = info.data else {
            return gst::PadProbeReturn::Ok;
        };
        let channels = channels.load(Ordering::Relaxed) as usize;
        let rate = u64::from(rate.load(Ordering::Relaxed));
        let Some(pts) = buffer.pts() else {
            return gst::PadProbeReturn::Ok;
        };
        if channels == 0 || rate == 0 {
            return gst::PadProbeReturn::Ok;
        }
        let start_ns = pts.nseconds();
        if let Ok(mut map) = buffer.make_mut().map_writable() {
            let mut index = 0usize;
            let mut gain = 1.0f32;
            crate::rt::map_f32_samples_in_place(map.as_mut_slice(), |sample| {
                if index.is_multiple_of(channels) {
                    let frame = (index / channels) as u64;
                    gain = fade.gain(start_ns + frame * 1_000_000_000 / rate);
                }
                index += 1;
                sample * gain
            });
        }
        gst::PadProbeReturn::Ok
    });
}

/// Follows how far the mixer has got, as running time in nanoseconds: the earliest point at which
/// another track can still join.
pub(super) fn watch_mixer_position(pad: &gst::Pad) -> Arc<AtomicU64> {
    let position = Arc::new(AtomicU64::new(0));
    // The segment maps buffer timestamps to running time: `pts - start + base`.
    let start = Arc::new(AtomicU64::new(0));
    let base = Arc::new(AtomicU64::new(0));
    {
        let (position, start, base) =
            (Arc::clone(&position), Arc::clone(&start), Arc::clone(&base));
        pad.add_probe(
            gst::PadProbeType::EVENT_DOWNSTREAM | gst::PadProbeType::EVENT_FLUSH,
            move |_, info| {
                match info.event().map(|event| event.view()) {
                    Some(gst::EventView::Segment(segment)) => {
                        if let Some(segment) = segment.segment().downcast_ref::<gst::ClockTime>() {
                            let nanos = |t: Option<gst::ClockTime>| t.map_or(0, |t| t.nseconds());
                            start.store(nanos(segment.start()), Ordering::Relaxed);
                            base.store(nanos(segment.base()), Ordering::Relaxed);
                        }
                    }
                    Some(gst::EventView::FlushStop(..)) => position.store(0, Ordering::Release),
                    _ => {}
                }
                gst::PadProbeReturn::Ok
            },
        );
    }
    let reached = Arc::clone(&position);
    pad.add_probe(gst::PadProbeType::BUFFER, move |_, info| {
        if let Some(gst::PadProbeData::Buffer(ref buffer)) = info.data {
            if let Some(pts) = buffer.pts() {
                let end = pts.nseconds() + buffer.duration().map_or(0, |d| d.nseconds());
                let running = end.saturating_sub(start.load(Ordering::Relaxed))
                    + base.load(Ordering::Relaxed);
                reached.store(running, Ordering::Release);
            }
        }
        gst::PadProbeReturn::Ok
    });
    position
}
