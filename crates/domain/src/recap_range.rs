//! Time ranges for the Recap and Stats views: rolling windows and calendar months/years,
//! resolved to half-open UTC intervals `[from, to)` plus the previous period to compare with.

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
    /// The previous period of the same kind (`[prev_from, prev_to)`), cut to the elapsed span while
    /// the range is in progress; empty for all time.
    pub prev_from: i64,
    pub prev_to: i64,
    /// Calendar days so far; `None` for all time (the storage derives it from the first event).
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

/// Whole and started days between two instants.
fn days_spanned(from: i64, to: i64) -> i64 {
    (to - from + SECS_PER_DAY - 1).div_euclid(SECS_PER_DAY)
}

/// The last `days` calendar days, today included. The previous period is the same number of days
/// before that, up to the same time of day.
fn rolling(now_secs: i64, days: i64, utc_offset_min: i32) -> ResolvedRange {
    let (year, month, day) = local_date(now_secs, utc_offset_min);
    let today = local_midnight_utc(year, month, day, utc_offset_min);
    let from = today - (days - 1) * SECS_PER_DAY;
    let to = now_secs + 1;
    let prev_from = from - days * SECS_PER_DAY;
    ResolvedRange {
        from,
        to,
        prev_from,
        prev_to: prev_from + (to - from),
        days: Some(days),
    }
}

/// A calendar period `[from, end)` whose predecessor starts at `prev_from`.
///
/// A period still in progress ends now and is compared with the same elapsed span of the previous
/// one. A period in the future is empty.
fn calendar(prev_from: i64, from: i64, end: i64, now_secs: i64) -> ResolvedRange {
    let to = end.min(now_secs + 1).max(from);
    let prev_to = if to == end {
        from
    } else {
        from.min(prev_from + (to - from))
    };
    ResolvedRange {
        from,
        to,
        prev_from,
        prev_to,
        days: Some(days_spanned(from, to)),
    }
}

/// Resolves a range against the current time and the user's UTC offset (minutes east of UTC).
///
/// Every range starts at local midnight and none reaches past `now_secs` (inclusive).
pub fn resolve(
    range: RecapRange,
    now_secs: i64,
    utc_offset_min: i32,
) -> Result<ResolvedRange, DomainError> {
    let resolved = match range {
        RecapRange::Last7Days => rolling(now_secs, 7, utc_offset_min),
        RecapRange::Last30Days => rolling(now_secs, 30, utc_offset_min),
        RecapRange::Last90Days => rolling(now_secs, 90, utc_offset_min),
        RecapRange::Month { year, month } => {
            if !(1..=12).contains(&month) {
                return Err(DomainError::Validation(format!("invalid month: {month}")));
            }
            let start = |(y, m)| local_midnight_utc(y, m, 1, utc_offset_min);
            calendar(
                start(shift_month(year, month, -1)),
                start((year, month)),
                start(shift_month(year, month, 1)),
                now_secs,
            )
        }
        RecapRange::Year { year } => {
            let start = |y| local_midnight_utc(y, 1, 1, utc_offset_min);
            calendar(start(year - 1), start(year), start(year + 1), now_secs)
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
