//! Crossfade rules: how long two tracks overlap, and how loud each is while they do.

use std::time::Duration;

/// How long the next track overlaps the current one: the requested time, limited by what the
/// current track can spare (all that is left of it on a manual change, half of it at its natural
/// end) and by half of the next one, so a short track is never all fade.
pub fn overlap(
    requested: Duration,
    current_spare: Duration,
    next_length: Option<Duration>,
) -> Duration {
    let limit = next_length.map_or(Duration::MAX, |length| length / 2);
    requested.min(current_spare).min(limit)
}

/// Equal-power gain of the outgoing track at `progress` through the overlap (0 = its start, 1 = its
/// end). Its square and that of [`fade_in_gain`] add up to one, so the loudness does not dip in the
/// middle.
pub fn fade_out_gain(progress: f64) -> f64 {
    angle(progress).cos()
}

/// Equal-power gain of the incoming track, see [`fade_out_gain`].
pub fn fade_in_gain(progress: f64) -> f64 {
    angle(progress).sin()
}

fn angle(progress: f64) -> f64 {
    progress.clamp(0.0, 1.0) * std::f64::consts::FRAC_PI_2
}
