//! Time ranges for the Recap and Stats views: rolling windows and calendar months/years,
//! resolved to half-open UTC intervals `[from, to)` plus the equally long previous period.

use crate::DomainError;
use serde::{Deserialize, Serialize};

const SECS_PER_DAY: i64 = 86_400;

/// A range the user can pick in the Stats tab or the Recap story.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RecapRange {
    #[serde(rename = "last_7_days")]
    Last7Days,
    #[serde(rename = "last_30_days")]
    Last30Days,
    #[serde(rename = "last_90_days")]
    Last90Days,
    /// A calendar month in local time (`month` is 1-12).
    Month {
        year: i32,
        month: u32,
    },
    /// A calendar year in local time.
    Year {
        year: i32,
    },
    AllTime,
}

/// A range resolved to UTC seconds. `from` is inclusive, `to` is exclusive.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedRange {
    pub from: i64,
    pub to: i64,
    /// The previous period of the same kind (`[prev_from, prev_to)`); empty for all time.
    pub prev_from: i64,
    pub prev_to: i64,
    /// Length in days; `None` for all time (the storage derives it from the first event).
    pub days: Option<i64>,
}

impl ResolvedRange {
    /// True when there is no previous period to compare with.
    pub fn has_previous(&self) -> bool {
        self.prev_to > self.prev_from
    }
}

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's algorithm).
fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = i64::from(year) - i64::from(month <= 2);
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = (i64::from(month) + 9) % 12;
    let doy = (153 * mp + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// UTC seconds of local midnight on a date, for a fixed UTC offset in minutes.
fn local_midnight_utc(year: i32, month: u32, day: u32, utc_offset_min: i32) -> i64 {
    days_from_civil(year, month, day) * SECS_PER_DAY - i64::from(utc_offset_min) * 60
}

/// Year and month one month before (`delta = -1`) or after (`delta = 1`).
fn shift_month(year: i32, month: u32, delta: i32) -> (i32, u32) {
    let index = year * 12 + month as i32 - 1 + delta;
    (index.div_euclid(12), index.rem_euclid(12) as u32 + 1)
}

fn calendar_span(from: (i32, u32), to: (i32, u32), utc_offset_min: i32) -> (i64, i64) {
    (
        local_midnight_utc(from.0, from.1, 1, utc_offset_min),
        local_midnight_utc(to.0, to.1, 1, utc_offset_min),
    )
}

fn rolling(now_secs: i64, days: i64) -> ResolvedRange {
    let to = now_secs + 1;
    let from = to - days * SECS_PER_DAY;
    ResolvedRange {
        from,
        to,
        prev_from: from - days * SECS_PER_DAY,
        prev_to: from,
        days: Some(days),
    }
}

/// Resolves a range against the current time and the user's UTC offset (minutes east of UTC).
///
/// Rolling ranges end at `now_secs` (inclusive); calendar ranges start at local midnight.
pub fn resolve(
    range: RecapRange,
    now_secs: i64,
    utc_offset_min: i32,
) -> Result<ResolvedRange, DomainError> {
    let resolved = match range {
        RecapRange::Last7Days => rolling(now_secs, 7),
        RecapRange::Last30Days => rolling(now_secs, 30),
        RecapRange::Last90Days => rolling(now_secs, 90),
        RecapRange::Month { year, month } => {
            if !(1..=12).contains(&month) {
                return Err(DomainError::Validation(format!("invalid month: {month}")));
            }
            let (from, to) =
                calendar_span((year, month), shift_month(year, month, 1), utc_offset_min);
            let (prev_from, prev_to) =
                calendar_span(shift_month(year, month, -1), (year, month), utc_offset_min);
            ResolvedRange {
                from,
                to,
                prev_from,
                prev_to,
                days: Some((to - from) / SECS_PER_DAY),
            }
        }
        RecapRange::Year { year } => {
            let from = local_midnight_utc(year, 1, 1, utc_offset_min);
            let to = local_midnight_utc(year + 1, 1, 1, utc_offset_min);
            ResolvedRange {
                from,
                to,
                prev_from: local_midnight_utc(year - 1, 1, 1, utc_offset_min),
                prev_to: from,
                days: Some((to - from) / SECS_PER_DAY),
            }
        }
        RecapRange::AllTime => ResolvedRange {
            from: 0,
            to: now_secs + 1,
            prev_from: 0,
            prev_to: 0,
            days: None,
        },
    };
    Ok(resolved)
}

/// The local calendar date (`year`, `month`, `day`) of a UTC timestamp.
pub fn local_date(utc_secs: i64, utc_offset_min: i32) -> (i32, u32, u32) {
    let days = (utc_secs + i64::from(utc_offset_min) * 60).div_euclid(SECS_PER_DAY);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = (yoe + era * 400 + i64::from(month <= 2)) as i32;
    (year, month, day)
}
