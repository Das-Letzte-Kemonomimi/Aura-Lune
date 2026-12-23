//! Runs the export pipeline from its start point to the end of the stream.

use super::*;

/// Prerolls the pipeline, then seeks accurately to point A with a stop condition at point B.
pub(super) fn seek_to_range(
    pipeline: &gst::Pipeline,
    audioresample: &gst::Element,
    range: &TimeRange,
) -> Result<(), AudioEngineError> {
    pipeline.set_state(gst::State::Paused)?;
    let (state_change, cur_state, _) = pipeline.state(gst::ClockTime::from_seconds(5));
    if state_change.is_err() || cur_state != gst::State::Paused {
        let _ = pipeline.set_state(gst::State::Null);
        return Err(AudioEngineError::Pipeline(
            "Failed to bring the pipeline to Paused before the A-B seek".into(),
        ));
    }

    let start = gst::ClockTime::from_mseconds(range.start_ms);
    let (stop_type, stop) = match range.end_ms {
        Some(end) => (gst::SeekType::Set, Some(gst::ClockTime::from_mseconds(end))),
        None => (gst::SeekType::None, gst::ClockTime::NONE),
    };

    // Seek directly on the audioresample element (before the 'pitch' DSP processor).
    // That way the A and B points are read on the source file's absolute timeline
    // and are not distorted or rescaled by the DSP effect's tempo and rate.
    let seek_res = audioresample.seek(
        1.0,
        gst::SeekFlags::FLUSH | gst::SeekFlags::ACCURATE,
        gst::SeekType::Set,
        start,
        stop_type,
        stop,
    );
    if let Err(e) = seek_res {
        debug!(
            "Accurate (ACCURATE) A-B seek failed ({}); retrying with a standard FLUSH",
            e
        );
        audioresample.seek(
            1.0,
            gst::SeekFlags::FLUSH,
            gst::SeekType::Set,
            start,
            stop_type,
            stop,
        )?;
    }
    Ok(())
}

/// Plays the pipeline and waits for the end (EOS), an error or a stall.
pub(super) fn run_to_end<F>(
    pipeline: &gst::Pipeline,
    time_range: Option<&TimeRange>,
    speed_ratio: f64,
    progress_cb: Option<F>,
) -> Result<(), AudioEngineError>
where
    F: Fn(f64, u64, u64) + Send + 'static,
{
    pipeline.set_state(gst::State::Playing)?;

    let bus = pipeline
        .bus()
        .ok_or_else(|| AudioEngineError::Pipeline("The transcoder pipeline has no bus".into()))?;

    let mut got_eos = false;
    // The limit applies to stalls, not the whole export: long tracks (and a slow RubberBand) may
    // take as long as they need while the pipeline position keeps advancing.
    let stall_timeout = std::time::Duration::from_secs(60);
    let mut last_advance = std::time::Instant::now();
    let mut last_position: Option<u64> = None;
    let mut last_progress_report = std::time::Instant::now();

    while last_advance.elapsed() < stall_timeout {
        let position = pipeline
            .query_position::<gst::ClockTime>()
            .map(|t| t.nseconds());
        if position.is_some() && position != last_position {
            last_position = position;
            last_advance = std::time::Instant::now();
        }
        if let Some(msg) = bus.timed_pop_filtered(
            gst::ClockTime::from_mseconds(150),
            &[
                gst::MessageType::Eos,
                gst::MessageType::Error,
                gst::MessageType::Warning,
            ],
        ) {
            use gst::MessageView;
            match msg.view() {
                MessageView::Eos(..) => {
                    debug!("Transcoding finished (EOS)");
                    got_eos = true;
                    break;
                }
                MessageView::Error(err) => {
                    let err_msg = format!("Transcoding error: {} ({:?})", err.error(), err.debug());
                    error!("{}", err_msg);
                    let _ = pipeline.set_state(gst::State::Null);
                    return Err(AudioEngineError::Pipeline(err_msg));
                }
                MessageView::Warning(warn) => {
                    warn!("Transcoder warning: {} ({:?})", warn.error(), warn.debug());
                }
                _ => {}
            }
        }

        if let Some(ref cb) = progress_cb
            && last_progress_report.elapsed() >= std::time::Duration::from_millis(150)
        {
            last_progress_report = std::time::Instant::now();
            let mut q_pos = gst::query::Position::new(gst::Format::Time);
            let mut q_dur = gst::query::Duration::new(gst::Format::Time);

            let pos_ms = if pipeline.query(&mut q_pos) {
                match q_pos.result() {
                    gst::GenericFormattedValue::Time(Some(t)) => Some(t.mseconds()),
                    _ => None,
                }
            } else {
                None
            };

            let dur_ms = if pipeline.query(&mut q_dur) {
                match q_dur.result() {
                    gst::GenericFormattedValue::Time(Some(t)) => Some(t.mseconds()),
                    _ => None,
                }
            } else {
                None
            };

            if let Some(p) = pos_ms {
                // The range is in source time, but the position reported by the pipeline
                // is output time (stretched by the DSP speed), so the expected total is too.
                let (effective_p, effective_d) = match time_range {
                    Some(r) => (
                        p.saturating_sub(r.start_ms),
                        r.output_duration_ms(dur_ms.unwrap_or(0), speed_ratio),
                    ),
                    None => (p, scale_by_speed(dur_ms.unwrap_or(0), speed_ratio)),
                };

                let percent = if effective_d > 0 {
                    (effective_p as f64 / effective_d as f64 * 100.0).clamp(0.0, 99.0)
                } else {
                    0.0
                };

                cb(percent, effective_p, effective_d);
            }
        }
    }

    if !got_eos {
        let _ = pipeline.set_state(gst::State::Null);
        return Err(AudioEngineError::Pipeline(
            "Transcoding has stalled for 60 s (no progress and no EOS)".into(),
        ));
    }

    if let Some(ref cb) = progress_cb {
        cb(100.0, 0, 0);
    }

    pipeline.set_state(gst::State::Null)?;
    Ok(())
}
