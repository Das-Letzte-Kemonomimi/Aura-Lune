//! Crossfade rules: how long two tracks overlap, and how loud each is while they do.

use std::time::Duration;

/// How long the next track overlaps the current one: the requested time, limited by what is left of
/// the current track and by half of the next one, so a short track is never all fade.
pub fn overlap(
    requested: Duration,
    current_left: Duration,
    next_length: Option<Duration>,
) -> Duration {
    let limit = next_length.map_or(Duration::MAX, |length| length / 2);
    requested.min(current_left).min(limit)
}

/// Equal-power gains `(outgoing, incoming)` at `progress` through the overlap (0 = its start,
/// 1 = its end). Their squares always add up to one, so the loudness does not dip in the middle.
pub fn equal_power_gains(progress: f64) -> (f64, f64) {
    let angle = progress.clamp(0.0, 1.0) * std::f64::consts::FRAC_PI_2;
    (angle.cos(), angle.sin())
}
