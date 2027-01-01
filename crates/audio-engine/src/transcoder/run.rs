//! Runs the export pipeline from its start point to the end of the stream.

use super::*;
use gst::{ClockTime, MessageType, MessageView, SeekFlags, SeekType};
use std::time::{Duration, Instant};

/// Receives the percentage and the exported and total milliseconds.
pub(super) type Progress<'a> = &'a dyn Fn(f64, u64, u64);

/// How often the progress is reported, and how long to wait for a message in between.
const REPORT_EVERY: Duration = Duration::from_millis(150);

/// The limit applies to stalls, not the whole export: long tracks (and a slow RubberBand) may
/// take as long as they need while the pipeline position keeps advancing.
const STALL_TIMEOUT: Duration = Duration::from_secs(60);

/// Prerolls the pipeline, then seeks accurately to point A with a stop condition at point B.
pub(super) fn seek_to_range(
    pipeline: &gst::Pipeline,
    audioresample: &gst::Element,
    range: TimeRange,
) -> Result<(), AudioEngineError> {
    pipeline.set_state(gst::State::Paused)?;
    let (state_change, state, _) = pipeline.state(ClockTime::from_seconds(5));
    if state_change.is_err() || state != gst::State::Paused {
        return Err(AudioEngineError::Pipeline(
            "Failed to bring the pipeline to Paused before the A-B seek".into(),
        ));
    }

    let start = ClockTime::from_mseconds(range.start_ms);
    let stop = range.end_ms.map(ClockTime::from_mseconds);
    let stop_type = if stop.is_some() {
        SeekType::Set
    } else {
        SeekType::None
    };
    // Seek directly on the audioresample element (before the 'pitch' DSP processor).
    // That way the A and B points are read on the source file's absolute timeline
    // and are not distorted or rescaled by the DSP effect's tempo and rate.
    let seek = |flags| audioresample.seek(1.0, flags, SeekType::Set, start, stop_type, stop);
    seek(SeekFlags::FLUSH | SeekFlags::ACCURATE).or_else(|e| {
        debug!("Accurate (ACCURATE) A-B seek failed ({e}); retrying with a standard FLUSH");
        seek(SeekFlags::FLUSH)
    })?;
    Ok(())
}

/// Plays the pipeline and waits for the end (EOS), an error or a stall.
pub(super) fn run_to_end(
    pipeline: &gst::Pipeline,
    range: Option<TimeRange>,
    speed_ratio: f64,
    progress: Option<Progress>,
) -> Result<(), AudioEngineError> {
    pipeline.set_state(gst::State::Playing)?;
    let bus = pipeline
        .bus()
        .ok_or_else(|| AudioEngineError::Pipeline("The transcoder pipeline has no bus".into()))?;

    let mut last_position: Option<ClockTime> = None;
    let mut last_advance = Instant::now();
    let mut last_report = Instant::now();
    loop {
        let position = pipeline.query_position::<ClockTime>();
        if position.is_some() && position != last_position {
            last_position = position;
            last_advance = Instant::now();
        } else if last_advance.elapsed() >= STALL_TIMEOUT {
            return Err(AudioEngineError::Pipeline(
                "Transcoding has stalled for 60 s (no progress and no EOS)".into(),
            ));
        }

        let wanted = [MessageType::Eos, MessageType::Error, MessageType::Warning];
        if let Some(message) = bus.timed_pop_filtered(clock_time(REPORT_EVERY), &wanted) {
            match message.view() {
                MessageView::Eos(..) => break,
                MessageView::Error(err) => {
                    let text = format!("Transcoding error: {} ({:?})", err.error(), err.debug());
                    error!("{text}");
                    return Err(AudioEngineError::Pipeline(text));
                }
                MessageView::Warning(warning) => {
                    warn!(
                        "Transcoder warning: {} ({:?})",
                        warning.error(),
                        warning.debug()
                    );
                }
                _ => {}
            }
        }

        if let Some(report) = progress
            && let Some(position) = position
            && last_report.elapsed() >= REPORT_EVERY
        {
            last_report = Instant::now();
            // The range is in source time, but the position reported by the pipeline
            // is output time (stretched by the DSP speed), so the expected total is too.
            let source_ms = pipeline.query_duration().map_or(0, ClockTime::mseconds);
            let range = range.unwrap_or(TimeRange {
                start_ms: 0,
                end_ms: None,
            });
            let done = position.mseconds().saturating_sub(range.start_ms);
            let total = range.output_duration_ms(source_ms, speed_ratio);
            let percent = match total {
                0 => 0.0,
                _ => (done as f64 / total as f64 * 100.0).clamp(0.0, 99.0),
            };
            report(percent, done, total);
        }
    }

    debug!("Transcoding finished (EOS)");
    if let Some(report) = progress {
        report(100.0, 0, 0);
    }
    pipeline.set_state(gst::State::Null)?;
    Ok(())
}
