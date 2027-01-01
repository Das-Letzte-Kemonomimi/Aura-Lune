//! Effects processed in pad probes (the GStreamer streaming thread).
//!
//! Probe closures run for every audio buffer, so the real-time rules apply
//! (crates/AGENTS.md, "Real-Time Audio Safety"): configuration is read lock-free from `RtCell`,
//! samples are cast through `crate::rt`, and the hot path never allocates or queries caps.

use super::*;
use crate::elements::{make_with, pad};
use crate::rt;
use crate::rt_cell::{RtCell, RtWords, pack_f32s, unpack_f32s};
use domain::dynamics::{SaturatorMode, StereoWidenerConfig};

/// The saturator settings shared with its probe.
pub(super) type SaturatorControl = Arc<RtCell<SaturatorConfig, 2>>;
/// The stereo widener settings shared with its probe.
pub(super) type WidenerControl = Arc<RtCell<StereoWidenerConfig, 1>>;

impl RtWords<2> for SaturatorConfig {
    fn to_words(self) -> [u64; 2] {
        let mode = match self.mode {
            SaturatorMode::Off => 0u64,
            SaturatorMode::TubeWarmth => 1,
            SaturatorMode::TapeSaturation => 2,
            SaturatorMode::Overdrive => 3,
        };
        let switches = mode << 1 | u64::from(self.enabled);
        [
            pack_f32s(self.drive, self.warmth),
            switches << 32 | u64::from(self.mix.to_bits()),
        ]
    }

    fn from_words([shape, rest]: [u64; 2]) -> Self {
        let (drive, warmth) = unpack_f32s(shape);
        Self {
            enabled: rest >> 32 & 1 == 1,
            mode: match rest >> 33 {
                1 => SaturatorMode::TubeWarmth,
                2 => SaturatorMode::TapeSaturation,
                3 => SaturatorMode::Overdrive,
                _ => SaturatorMode::Off,
            },
            drive,
            warmth,
            mix: f32::from_bits(rest as u32),
        }
    }
}

impl RtWords<1> for StereoWidenerConfig {
    fn to_words(self) -> [u64; 1] {
        [u64::from(self.enabled) << 32 | u64::from(self.width.to_bits())]
    }

    fn from_words([word]: [u64; 1]) -> Self {
        Self {
            enabled: word >> 32 == 1,
            width: f32::from_bits(word as u32),
        }
    }
}

/// Runs `process` on every buffer that passes `pad`, on the streaming thread.
pub(super) fn process_buffers(
    pad: &gst::Pad,
    process: impl Fn(&mut gst::Buffer) + Send + Sync + 'static,
) {
    pad.add_probe(gst::PadProbeType::BUFFER, move |_, info| {
        if let Some(gst::PadProbeData::Buffer(buffer)) = &mut info.data {
            process(buffer);
        }
        gst::PadProbeReturn::Ok
    });
}

/// Calls `on_change` with the pad and the new format whenever caps pass it, so they are not queried
/// for every buffer.
pub(super) fn watch_caps(
    pad: &gst::Pad,
    on_change: impl Fn(&gst::Pad, &gst::StructureRef) + Send + Sync + 'static,
) {
    pad.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |pad, info| {
        if let Some(gst::EventView::Caps(caps)) = info.event().map(|event| event.view())
            && let Some(format) = caps.caps().structure(0)
        {
            on_change(pad, format);
        }
        gst::PadProbeReturn::Ok
    });
}

/// An `identity` to attach a buffer probe to.
fn make_relay(name: &str) -> Result<(gst::Element, gst::Pad), AudioEngineError> {
    let relay = make_with("identity", |e| e.name(name).property("silent", true))?;
    let output = pad(&relay, "src")?;
    Ok((relay, output))
}

/// Analog saturator (tube / tape): an `identity` element with an F32LE buffer probe.
pub(super) fn build_saturator() -> Result<(gst::Element, SaturatorControl), AudioEngineError> {
    let (saturator, output) = make_relay("analog_saturator")?;
    let config = SaturatorControl::default();
    let control = Arc::clone(&config);
    process_buffers(&output, move |buffer| {
        let saturator = config.load_rt().prepare();
        if !saturator.is_bypassed()
            && let Ok(mut map) = buffer.make_mut().map_writable()
        {
            rt::process_f32_in_place(map.as_mut_slice(), |samples| {
                saturator.process_samples_in_place(samples);
            });
        }
    });
    Ok((saturator, control))
}

/// Stereo widener (mid-side matrix): an `identity` element with an F32LE buffer probe.
/// The channel count is tracked from the Caps event; non-stereo streams pass unchanged.
pub(super) fn build_stereo_widener() -> Result<(gst::Element, WidenerControl), AudioEngineError> {
    let (widener, output) = make_relay("stereo_widener")?;
    let config = WidenerControl::default();
    let control = Arc::clone(&config);
    let is_stereo = Arc::new(AtomicBool::new(false));
    let seen = Arc::clone(&is_stereo);
    watch_caps(&output, move |_, format| {
        seen.store(format.get("channels") == Ok(2i32), Ordering::Relaxed);
    });
    process_buffers(&output, move |buffer| {
        let config = config.load_rt();
        // Also false for a width that is not a number.
        let is_active = config.enabled && config.width > 0.0 && config.width.is_finite();
        if is_active
            && is_stereo.load(Ordering::Relaxed)
            && let Ok(mut map) = buffer.make_mut().map_writable()
        {
            rt::process_f32_in_place(map.as_mut_slice(), |samples| {
                config.process_stereo_in_place(samples);
            });
        }
    });
    Ok((widener, control))
}

/// Clip detection: read-only F32LE buffer probes that add no element. They share one latch, which
/// sets on the first sample above 0 dBFS and stays set until the host clears it:
///
/// - on the stereo widener's src pad, after the preamp, EQ and dynamics: `bs2b`, which follows,
///   hard-clips its float output to ±1.0, so overs from the preamp or EQ are only visible here;
/// - on rglimiter's sink pad, the signal the limiter receives, which adds ReplayGain boosts.
///
/// While latched the probes return before mapping, so a clipped stream costs almost nothing.
pub(super) fn install_clip_probes(
    stereo_widener: &gst::Element,
    rglimiter: &gst::Element,
) -> Result<Arc<AtomicBool>, AudioEngineError> {
    let clip_latched = Arc::new(AtomicBool::new(false));
    for input in [pad(stereo_widener, "src")?, pad(rglimiter, "sink")?] {
        let latch = Arc::clone(&clip_latched);
        process_buffers(&input, move |buffer| {
            if !latch.load(Ordering::Relaxed)
                && let Ok(map) = buffer.map_readable()
                && rt::bytes_exceed_full_scale(map.as_slice())
            {
                latch.store(true, Ordering::Relaxed);
            }
        });
    }
    Ok(clip_latched)
}

/// Dither for the output converter that can be switched while playing. `audioconvert` reads its
/// `dithering` property only when caps are negotiated, so that is turned off and the same
/// triangular noise is added to its F32LE input here.
///
/// The returned value is the bit depth to dither at; 0 leaves the samples untouched.
pub(super) fn install_dither(converter: &gst::Element) -> Result<Arc<AtomicU32>, AudioEngineError> {
    converter.set_property_from_str("dithering", "none");
    let dither_bits = Arc::new(AtomicU32::new(0));
    let bits = Arc::clone(&dither_bits);
    let seed = AtomicU64::new(0x9E37_79B9_7F4A_7C15);
    process_buffers(&pad(converter, "sink")?, move |buffer| {
        let depth = bits.load(Ordering::Relaxed);
        if depth == 0 {
            return;
        }
        // One step of the output format, in float full scale.
        let step = 2.0f32.powi(1 - depth as i32);
        let mut state = seed.load(Ordering::Relaxed);
        if let Ok(mut map) = buffer.make_mut().map_writable() {
            rt::map_f32_samples_in_place(map.as_mut_slice(), |sample| {
                sample + step * triangular_noise(&mut state)
            });
        }
        seed.store(state, Ordering::Relaxed);
    });
    Ok(dither_bits)
}

/// Triangular noise between -1 and 1: the difference of two uniform values from a xorshift
/// generator.
fn triangular_noise(state: &mut u64) -> f32 {
    *state ^= *state << 13;
    *state ^= *state >> 7;
    *state ^= *state << 17;
    let uniform = |bits: u64| (bits & 0x00FF_FFFF) as f32 / 16_777_216.0;
    uniform(*state) - uniform(*state >> 32)
}

/// Keeps bs2b's bypass in step with the crossfeed switch.
///
/// bs2b clears its own `passthrough` flag whenever caps are negotiated (at every play start and
/// format change), so a bypass set only at build time or in `set_crossfeed` is silently lost and
/// crossfeed runs, clamping to ±1.0, while the user has it off. The flag is applied again once
/// the new caps leave bs2b's src pad, i.e. after the element has configured itself.
/// This runs on Caps events only, never per buffer.
pub(super) fn install_crossfeed_passthrough_guard(
    bs2b: &gst::Element,
    bypass: Arc<AtomicBool>,
) -> Result<(), AudioEngineError> {
    watch_caps(&pad(bs2b, "src")?, move |pad, _| {
        // The parent is looked up per event (not captured) so the closure holds no strong ref
        // to its own element.
        if let Some(bs2b) = pad.parent_element() {
            set_passthrough(&bs2b, bypass.load(Ordering::Relaxed));
        }
    });
    Ok(())
}

/// Lets silence reach the output as sound. At volume 0 the `volume` element marks its buffers as
/// gaps, and an audio sink does not write a gap: it waits for its clock to pass it. `pulsesink`
/// only starts a paused stream once enough is written, and its clock stands still until then. So a
/// song that had prerolled at full volume and was then faded in from 0 could hang for good.
///
/// The samples are zeros already, so only the mark goes.
pub(super) fn install_gap_filler(volume: &gst::Element) -> Result<(), AudioEngineError> {
    process_buffers(&pad(volume, "src")?, |buffer| {
        if buffer.flags().contains(gst::BufferFlags::GAP) {
            buffer.make_mut().unset_flags(gst::BufferFlags::GAP);
        }
    });
    Ok(())
}
