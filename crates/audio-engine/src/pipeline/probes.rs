//! Effects processed in pad probes (the GStreamer streaming thread).
//!
//! Probe closures run for every audio buffer, so the real-time rules apply
//! (crates/AGENTS.md, "Real-Time Audio Safety"): configuration is read lock-free from `RtCell`,
//! samples are cast through `crate::rt`, and the hot path never allocates or queries caps.

use super::*;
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

/// Analog saturator (tube / tape): an `identity` element with an F32LE buffer probe.
pub(super) fn build_saturator() -> Result<(gst::Element, SaturatorControl), AudioEngineError> {
    // 3. Analog saturator (tube / tape) with an F32LE buffer probe
    let saturator = gst::ElementFactory::make("identity")
        .name("analog_saturator")
        .property("silent", true)
        .build()
        .map_err(|_| AudioEngineError::MissingElement("identity"))?;

    let saturator_config = SaturatorControl::default();
    let sat_cfg_clone = Arc::clone(&saturator_config);

    if let Some(src_pad) = saturator.static_pad("src") {
        src_pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, info| {
            let Some(gst::PadProbeData::Buffer(ref mut buffer)) = info.data else {
                return gst::PadProbeReturn::Ok;
            };
            let saturator = sat_cfg_clone.load_rt().prepare();
            if saturator.is_bypassed() {
                return gst::PadProbeReturn::Ok;
            }
            let buffer_mut = buffer.make_mut();
            if let Ok(mut map) = buffer_mut.map_writable() {
                crate::rt::process_f32_in_place(map.as_mut_slice(), |samples| {
                    saturator.process_samples_in_place(samples)
                });
            }
            gst::PadProbeReturn::Ok
        });
    }

    Ok((saturator, saturator_config))
}

/// Stereo widener (mid-side matrix): an `identity` element with an F32LE buffer probe.
/// The channel count is tracked from the Caps event; non-stereo streams pass unchanged.
pub(super) fn build_stereo_widener() -> Result<(gst::Element, WidenerControl), AudioEngineError> {
    // 4. Stereo widener (stereo stage) with a native F32LE buffer probe (mid-side matrix)
    let stereo_widener = gst::ElementFactory::make("identity")
        .name("stereo_widener")
        .property("silent", true)
        .build()
        .map_err(|_| AudioEngineError::MissingElement("identity"))?;

    let stereo_widener_config = WidenerControl::default();
    let widener_cfg_clone = Arc::clone(&stereo_widener_config);

    if let Some(src_pad) = stereo_widener.static_pad("src") {
        // Channel count from the last Caps event (0 = unknown), so caps are not queried
        // on every buffer.
        let channels = Arc::new(AtomicU32::new(0));
        let channels_from_caps = Arc::clone(&channels);
        src_pad.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |_pad, info| {
            if let Some(gst::PadProbeData::Event(ref event)) = info.data
                && let gst::EventView::Caps(c) = event.view()
            {
                let ch = c
                    .caps()
                    .structure(0)
                    .and_then(|s| s.get::<i32>("channels").ok())
                    .unwrap_or(0);
                channels_from_caps.store(ch.max(0) as u32, Ordering::Relaxed);
            }
            gst::PadProbeReturn::Ok
        });

        src_pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, info| {
            let Some(gst::PadProbeData::Buffer(ref mut buffer)) = info.data else {
                return gst::PadProbeReturn::Ok;
            };
            let config = widener_cfg_clone.load_rt();
            // The stereo widener only processes a 2-channel stereo stream.
            if !config.enabled
                || !config.width.is_finite()
                || config.width <= 0.0
                || channels.load(Ordering::Relaxed) != 2
            {
                return gst::PadProbeReturn::Ok;
            }
            let buffer_mut = buffer.make_mut();
            if let Ok(mut map) = buffer_mut.map_writable() {
                crate::rt::process_f32_in_place(map.as_mut_slice(), |samples| {
                    config.process_stereo_in_place(samples)
                });
            }
            gst::PadProbeReturn::Ok
        });
    }

    Ok((stereo_widener, stereo_widener_config))
}

/// Clip detection: read-only F32LE buffer probes that add no element. They share one latch, which
/// sets on the first sample above 0 dBFS and stays set until the host clears it:
///
/// - on the stereo widener's src pad, after the preamp, EQ and dynamics: `bs2b`, which follows,
///   hard-clips its float output to ±1.0, so overs from the preamp or EQ are only visible here;
/// - on rglimiter's sink pad, the signal the limiter receives, which adds ReplayGain boosts.
pub(super) fn install_clip_probes(
    stereo_widener: &gst::Element,
    rglimiter: &gst::Element,
) -> Arc<AtomicBool> {
    let clip_latched = Arc::new(AtomicBool::new(false));
    for (element, pad_name) in [(stereo_widener, "src"), (rglimiter, "sink")] {
        match element.static_pad(pad_name) {
            Some(pad) => add_clip_probe(&pad, Arc::clone(&clip_latched)),
            None => warn!(
                "{} has no {pad_name} pad; clip detection there is unavailable",
                element.name()
            ),
        }
    }
    clip_latched
}

/// While latched the probe returns before mapping, so a clipped stream costs almost nothing.
fn add_clip_probe(pad: &gst::Pad, latch: Arc<AtomicBool>) {
    pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, info| {
        if latch.load(Ordering::Relaxed) {
            return gst::PadProbeReturn::Ok;
        }
        let Some(gst::PadProbeData::Buffer(ref buffer)) = info.data else {
            return gst::PadProbeReturn::Ok;
        };
        let Ok(map) = buffer.map_readable() else {
            return gst::PadProbeReturn::Ok;
        };
        if crate::rt::bytes_exceed_full_scale(map.as_slice()) {
            latch.store(true, Ordering::Relaxed);
        }
        gst::PadProbeReturn::Ok
    });
}

/// Dither for the output converter that can be switched while playing. `audioconvert` reads its
/// `dithering` property only when caps are negotiated, so that is turned off and the same
/// triangular noise is added to its F32LE input here.
///
/// The returned value is the bit depth to dither at; 0 leaves the samples untouched.
pub(super) fn install_dither(converter: &gst::Element) -> Arc<AtomicU32> {
    converter.set_property_from_str("dithering", "none");
    let dither_bits = Arc::new(AtomicU32::new(0));
    let Some(sink_pad) = converter.static_pad("sink") else {
        warn!("The output converter has no sink pad; the output is not dithered");
        return dither_bits;
    };
    let bits = Arc::clone(&dither_bits);
    let seed = AtomicU64::new(0x9E37_79B9_7F4A_7C15);
    sink_pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, info| {
        let depth = bits.load(Ordering::Relaxed);
        if depth == 0 {
            return gst::PadProbeReturn::Ok;
        }
        let Some(gst::PadProbeData::Buffer(ref mut buffer)) = info.data else {
            return gst::PadProbeReturn::Ok;
        };
        // One step of the output format, in float full scale.
        let step = 2.0f32.powi(1 - depth as i32);
        let mut state = seed.load(Ordering::Relaxed);
        if let Ok(mut map) = buffer.make_mut().map_writable() {
            crate::rt::map_f32_samples_in_place(map.as_mut_slice(), |sample| {
                sample + step * triangular_noise(&mut state)
            });
        }
        seed.store(state, Ordering::Relaxed);
        gst::PadProbeReturn::Ok
    });
    dither_bits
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
pub(super) fn install_crossfeed_passthrough_guard(bs2b: &gst::Element, bypass: Arc<AtomicBool>) {
    let Some(src_pad) = bs2b.static_pad("src") else {
        return;
    };
    src_pad.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |pad, info| {
        let Some(gst::PadProbeData::Event(ref event)) = info.data else {
            return gst::PadProbeReturn::Ok;
        };
        if event.type_() != gst::EventType::Caps {
            return gst::PadProbeReturn::Ok;
        }
        // The parent is looked up per event (not captured) so the closure holds no strong ref
        // to its own element.
        if let Some(transform) = pad
            .parent_element()
            .and_then(|el| el.dynamic_cast::<gst_base::BaseTransform>().ok())
        {
            transform.set_passthrough(bypass.load(Ordering::Relaxed));
        }
        gst::PadProbeReturn::Ok
    });
}

/// Lets silence reach the output as sound. At volume 0 the `volume` element marks its buffers as
/// gaps, and an audio sink does not write a gap: it waits for its clock to pass it. `pulsesink`
/// only starts a paused stream once enough is written, and its clock stands still until then. So a
/// song that had prerolled at full volume and was then faded in from 0 could hang for good.
///
/// The samples are zeros already, so only the mark goes.
pub(super) fn install_gap_filler(volume: &gst::Element) {
    let Some(src_pad) = volume.static_pad("src") else {
        warn!("The volume element has no src pad; silence reaches the output as gaps");
        return;
    };
    src_pad.add_probe(gst::PadProbeType::BUFFER, |_pad, info| {
        if let Some(gst::PadProbeData::Buffer(ref mut buffer)) = info.data
            && buffer.flags().contains(gst::BufferFlags::GAP)
        {
            buffer.make_mut().unset_flags(gst::BufferFlags::GAP);
        }
        gst::PadProbeReturn::Ok
    });
}
