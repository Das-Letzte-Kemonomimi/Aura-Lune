//! Spectrum frames, released when they are heard.

use super::*;

impl AudioEngine {
    /// Queues the new analyser messages by stream time and returns the bands of the one
    /// the sink is playing now. The analyser sits upstream of the sink's ring buffer, so
    /// its messages arrive before their audio is heard (measured: 0.7-0.8 s when it sat
    /// before the 600 ms queue, still 0.1-1.7 s after it depending on the sink buffer);
    /// emitting them on arrival made the bars run ahead.
    pub(super) fn release_heard_spectrum(&self, msgs: Vec<gst::Message>) -> Option<Vec<f32>> {
        if msgs.is_empty() && self.spectrum_sync.lock_safe().is_empty() {
            return None; // visualiser off: skip the position query
        }
        let heard = Self::query_raw_sink_position(&self.inner.lock_safe());
        let sample_rate = match self.analyser_rate.load(Ordering::Relaxed) {
            0 => crate::spectrum::DEFAULT_SAMPLE_RATE,
            rate => rate,
        };
        let mut sync = self.spectrum_sync.lock_safe();
        let mut untimed = None;
        for msg in msgs {
            let time = msg
                .structure()
                .and_then(|s| spectrum_frame_time(s, sample_rate));
            match time {
                Some(at) => sync.push(at, msg),
                // No timestamps: fall back to showing it on arrival.
                None => untimed = Some(msg),
            }
        }
        let msg = heard.and_then(|pos| sync.release(pos)).or(untimed)?;
        drop(sync);
        let mut bands = self.display_bands.lock_safe();
        msg.structure()
            .and_then(|s| spectrum_from_structure(s, sample_rate, &mut bands))
    }

    /// Drops pending spectrum frames (playback stopped).
    pub(crate) fn clear_spectrum_sync(&self) {
        self.spectrum_sync.lock_safe().clear();
    }

    pub(super) fn is_spectrum_message(&self, msg: &gst::Message) -> bool {
        matches!(
            msg.view(),
            gst::MessageView::Element(elem_msg)
                if elem_msg
                    .structure()
                    .is_some_and(|s| s.name() == "spectrum")
        )
    }
}

/// Mid-point of the window a spectrum message was computed from, in stream time: the same timeline
/// the sink position query reports.
fn spectrum_frame_time(structure: &gst::StructureRef, sample_rate: u32) -> Option<Duration> {
    let stream_time = structure.get::<u64>("stream-time").ok()?;
    if stream_time == u64::MAX {
        return None; // GST_CLOCK_TIME_NONE
    }
    let interval = structure
        .get::<u64>("duration")
        .ok()
        .filter(|&d| d != u64::MAX)
        .map_or(Duration::ZERO, Duration::from_nanos);
    let bins = crate::spectrum::analyser_bands(sample_rate) as usize;
    let centre = crate::spectrum::window_centre_secs(bins, sample_rate, interval);
    let start = Duration::from_nanos(stream_time).as_secs_f64();
    Some(Duration::from_secs_f64((start + centre).max(0.0)))
}

/// Follows the sample rate of the analyser's input (needed to map FFT bins to Hz); 0 = unknown.
pub(crate) fn watch_analyser_rate(spectrum: &gst::Element) -> Arc<AtomicU32> {
    let rate = Arc::new(AtomicU32::new(0));
    let from_caps = Arc::clone(&rate);
    let element = spectrum.downgrade();
    if let Some(pad) = spectrum.static_pad("sink") {
        pad.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |_, info| {
            if let Some(gst::EventView::Caps(caps)) = info.event().map(|event| event.view()) {
                let rate = caps
                    .caps()
                    .structure(0)
                    .and_then(|s| s.get::<i32>("rate").ok())
                    .map_or(0, |rate| rate.max(0) as u32);
                from_caps.store(rate, Ordering::Relaxed);
                // Same bin width at every rate. Runs on Caps events only, never per buffer.
                if rate > 0
                    && let Some(element) = element.upgrade()
                {
                    element.set_property("bands", crate::spectrum::analyser_bands(rate));
                }
            }
            gst::PadProbeReturn::Ok
        });
    }
    rate
}

/// Builds the stereo spectrum (left channel bands, then right) from the `magnitude` field of a
/// `spectrum` message:
///
/// - two or more channels → true stereo (L + R),
/// - one channel or a flat list → mono duplicated to both channels,
/// - no data → `None`.
pub(super) fn spectrum_from_structure(
    structure: &gst::StructureRef,
    sample_rate: u32,
    bands: &mut crate::spectrum::DisplayBands,
) -> Option<Vec<f32>> {
    if structure.name() != "spectrum" {
        return None;
    }
    let magnitude = values_of(structure.value("magnitude").ok()?)?;
    let mut spectrum = Vec::with_capacity(2 * crate::spectrum::DISPLAY_BANDS);
    let mut append = |levels: &[glib::SendValue], out: &mut Vec<f32>| {
        bands.append(levels.len(), sample_rate, |bin| decibels(&levels[bin]), out);
    };
    let mut channels = magnitude.iter().map_while(|channel| values_of(channel));
    match (channels.next(), channels.next()) {
        (Some(left), Some(right)) => {
            append(left, &mut spectrum);
            append(right, &mut spectrum);
        }
        (mono, _) => {
            append(mono.unwrap_or(magnitude), &mut spectrum);
            spectrum.extend_from_within(..);
        }
    }
    (!spectrum.is_empty()).then_some(spectrum)
}

/// The elements of a GStreamer list or array.
fn values_of(value: &glib::Value) -> Option<&[glib::SendValue]> {
    if let Ok(list) = value.get::<gst::ListRef>() {
        return Some(list.as_slice());
    }
    Some(value.get::<gst::ArrayRef>().ok()?.as_slice())
}

fn decibels(value: &glib::Value) -> f32 {
    value
        .get::<f32>()
        .or_else(|_| value.get::<f64>().map(|db| db as f32))
        .unwrap_or(crate::spectrum::SPECTRUM_FLOOR_DB)
}
