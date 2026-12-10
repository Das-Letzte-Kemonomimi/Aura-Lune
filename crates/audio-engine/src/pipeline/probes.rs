//! Effects processed in pad probes (the GStreamer streaming thread).
//!
//! Probe closures run for every audio buffer, so the real-time rules apply
//! (crates/AGENTS.md, "Real-Time Audio Safety"): configuration is read lock-free from `AtomicCell`,
//! samples are cast through `crate::rt`, and the hot path never allocates or queries caps.

use super::*;

/// Analog saturator (tube / tape): an `identity` element with an F32LE buffer probe.
pub(super) fn build_saturator(
) -> Result<(gst::Element, Arc<AtomicCell<SaturatorConfig>>), AudioEngineError> {
    // 3. Analog saturator (tube / tape) with an F32LE buffer probe
    let saturator = gst::ElementFactory::make("identity")
        .name("analog_saturator")
        .property("silent", true)
        .build()
        .map_err(|_| AudioEngineError::MissingElement("identity"))?;

    // Configuration read lock-free on the streaming thread (AtomicCell; writes are rare and short).
    let saturator_config = Arc::new(AtomicCell::new(SaturatorConfig::default()));
    let sat_cfg_clone = Arc::clone(&saturator_config);

    if let Some(src_pad) = saturator.static_pad("src") {
        src_pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, info| {
            let Some(gst::PadProbeData::Buffer(ref mut buffer)) = info.data else {
                return gst::PadProbeReturn::Ok;
            };
            let config = sat_cfg_clone.load();
            if !config.enabled || config.mode == domain::dynamics::SaturatorMode::Off {
                return gst::PadProbeReturn::Ok;
            }
            let buffer_mut = buffer.make_mut();
            if let Ok(mut map) = buffer_mut.map_writable() {
                crate::rt::map_f32_samples_in_place(map.as_mut_slice(), |s| {
                    config.process_sample(s)
                });
            }
            gst::PadProbeReturn::Ok
        });
    }

    Ok((saturator, saturator_config))
}

/// Stereo widener (mid-side matrix): an `identity` element with an F32LE buffer probe.
/// The channel count is tracked from the Caps event; non-stereo streams pass unchanged.
pub(super) fn build_stereo_widener() -> Result<
    (
        gst::Element,
        Arc<AtomicCell<domain::dynamics::StereoWidenerConfig>>,
    ),
    AudioEngineError,
> {
    // 4. Stereo widener (stereo stage) with a native F32LE buffer probe (mid-side matrix)
    let stereo_widener = gst::ElementFactory::make("identity")
        .name("stereo_widener")
        .property("silent", true)
        .build()
        .map_err(|_| AudioEngineError::MissingElement("identity"))?;

    let stereo_widener_config = Arc::new(AtomicCell::new(
        domain::dynamics::StereoWidenerConfig::default(),
    ));
    let widener_cfg_clone = Arc::clone(&stereo_widener_config);

    if let Some(src_pad) = stereo_widener.static_pad("src") {
        // Channel count from the last Caps event (0 = unknown), so caps are not queried
        // on every buffer.
        let channels = Arc::new(AtomicU32::new(0));
        let channels_from_caps = Arc::clone(&channels);
        src_pad.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |_pad, info| {
            if let Some(gst::PadProbeData::Event(ref event)) = info.data {
                if let gst::EventView::Caps(c) = event.view() {
                    let ch = c
                        .caps()
                        .structure(0)
                        .and_then(|s| s.get::<i32>("channels").ok())
                        .unwrap_or(0);
                    channels_from_caps.store(ch.max(0) as u32, Ordering::Relaxed);
                }
            }
            gst::PadProbeReturn::Ok
        });

        src_pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, info| {
            let Some(gst::PadProbeData::Buffer(ref mut buffer)) = info.data else {
                return gst::PadProbeReturn::Ok;
            };
            let config = widener_cfg_clone.load();
            // The stereo widener only processes a 2-channel stereo stream.
            if !config.enabled || config.width <= 0.0 || channels.load(Ordering::Relaxed) != 2 {
                return gst::PadProbeReturn::Ok;
            }
            let buffer_mut = buffer.make_mut();
            if let Ok(mut map) = buffer_mut.map_writable() {
                crate::rt::map_stereo_frames_in_place(map.as_mut_slice(), |l, r| {
                    config.process_frame(l, r)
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

/// `rgvolume` forgets a stream's ReplayGain tags only at end of stream, which `concat` swallows
/// between gapless tracks, so an untagged track would inherit the previous track's gain. When a new
/// stream follows without one, `rgvolume` alone gets an end of stream just ahead of it.
/// Runs on events only, once per track change.
pub(super) fn install_replaygain_track_reset(rgvolume: &gst::Element) {
    let (Some(sink), Some(src)) = (rgvolume.static_pad("sink"), rgvolume.static_pad("src")) else {
        return;
    };
    let Some(upstream) = sink.peer() else {
        return;
    };
    let swallow = Arc::new(AtomicBool::new(false));
    let swallow_at_src = Arc::clone(&swallow);
    src.add_probe(
        gst::PadProbeType::EVENT_DOWNSTREAM,
        move |_, info| match info.event().map(|event| event.view()) {
            Some(gst::EventView::Eos(..)) if swallow_at_src.load(Ordering::Acquire) => {
                gst::PadProbeReturn::Drop
            }
            _ => gst::PadProbeReturn::Ok,
        },
    );
    let sink = sink.downgrade();
    upstream.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |_, info| {
        let Some(gst::EventView::StreamStart(next)) = info.event().map(|event| event.view()) else {
            return gst::PadProbeReturn::Ok;
        };
        let Some(sink) = sink.upgrade() else {
            return gst::PadProbeReturn::Ok;
        };
        let follows_another = sink
            .sticky_event::<gst::event::StreamStart>(0)
            .is_some_and(|previous| previous.group_id() != next.group_id());
        if follows_another && sink.sticky_event::<gst::event::Eos>(0).is_none() {
            swallow.store(true, Ordering::Release);
            sink.send_event(gst::event::Eos::new());
            swallow.store(false, Ordering::Release);
        }
        gst::PadProbeReturn::Ok
    });
}
