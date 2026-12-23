//! The crossfade envelope of one track, and the mixer's clock. Both run in pad probes on the
//! streaming thread: atomics only, no allocation (crates/AGENTS.md, "Real-Time Audio Safety").

use super::*;
use crate::rt_cell::{RtCell, RtWords};
use domain::crossfade::{fade_in_gain, fade_out_gain};

const NANOS_PER_SECOND: u64 = 1_000_000_000;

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

    /// Whether the fade leaves audio between two media times at full level.
    fn is_unity_between(self, start_ns: u64, end_ns: u64) -> bool {
        (self.in_ns == 0 || start_ns >= self.in_ns)
            && (self.out_ns == 0 || end_ns <= self.out_from_ns)
    }

    /// Fades interleaved samples in place; the first one plays at `start_ns`.
    fn apply(self, bytes: &mut [u8], start_ns: u64, channels: usize, rate: u32) {
        let end_ns = start_ns + buffer_ns(bytes.len(), channels, rate);
        let rising = self.in_ns > 0 && start_ns < self.in_ns;
        let falling = self.out_ns > 0 && end_ns > self.out_from_ns;
        let step = NANOS_PER_SECOND as f64 / f64::from(rate);
        let in_ns = self.in_ns as f64;
        let out_ns = self.out_ns as f64;
        let since_fall = start_ns as f64 - self.out_from_ns as f64;

        let mut frame = 0u64;
        let mut left_in_frame = 0usize;
        let mut gain = 1.0f32;
        crate::rt::map_f32_samples_in_place(bytes, |sample| {
            if left_in_frame == 0 {
                let elapsed = frame as f64 * step;
                let mut level = 1.0;
                if rising {
                    level *= fade_in_gain((start_ns as f64 + elapsed) / in_ns);
                }
                if falling {
                    level *= fade_out_gain((since_fall + elapsed) / out_ns);
                }
                gain = level as f32;
                left_in_frame = channels;
                frame += 1;
            }
            left_in_frame -= 1;
            sample * gain
        });
    }
}

/// How long `bytes` of F32LE audio play. `channels` and `rate` must not be zero.
fn buffer_ns(bytes: usize, channels: usize, rate: u32) -> u64 {
    let frames = (bytes / (size_of::<f32>() * channels)) as u64;
    frames * NANOS_PER_SECOND / u64::from(rate)
}

impl RtWords<3> for Fade {
    fn to_words(self) -> [u64; 3] {
        [self.in_ns, self.out_from_ns, self.out_ns]
    }

    fn from_words([in_ns, out_from_ns, out_ns]: [u64; 3]) -> Self {
        Self {
            in_ns,
            out_from_ns,
            out_ns,
        }
    }
}

/// The fade of one track, set by the control plane and read for every buffer.
pub(super) type FadeControl = Arc<RtCell<Fade, 3>>;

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
        let fade = fade.load_rt();
        if fade.is_none() {
            return gst::PadProbeReturn::Ok;
        }
        let Some(gst::PadProbeData::Buffer(ref mut buffer)) = info.data else {
            return gst::PadProbeReturn::Ok;
        };
        let channels = channels.load(Ordering::Relaxed) as usize;
        let rate = rate.load(Ordering::Relaxed);
        let Some(pts) = buffer.pts() else {
            return gst::PadProbeReturn::Ok;
        };
        if channels == 0 || rate == 0 {
            return gst::PadProbeReturn::Ok;
        }
        let start_ns = pts.nseconds();
        // Checked before `make_mut`, which copies a buffer that is shared.
        let end_ns = start_ns + buffer_ns(buffer.size(), channels, rate);
        if fade.is_unity_between(start_ns, end_ns) {
            return gst::PadProbeReturn::Ok;
        }
        if let Ok(mut map) = buffer.make_mut().map_writable() {
            fade.apply(map.as_mut_slice(), start_ns, channels, rate);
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

#[cfg(test)]
#[path = "envelope_test.rs"]
mod tests;
