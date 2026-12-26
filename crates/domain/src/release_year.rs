//! Release year of a song, read from the date fields of its tags.

const YEAR_DIGITS: usize = 4;

/// The year of the first readable value: when it was recorded, the bare year, then the original
/// release. Tags hold a year (`2019`) or a date in many forms (`2019-05-03`, `2012/06`,
/// `20240115`), so only the first four digits count.
pub fn release_year<'a>(
    recording_date: Option<&'a str>,
    year: Option<&'a str>,
    original_date: Option<&'a str>,
) -> Option<u16> {
    [recording_date, year, original_date]
        .into_iter()
        .flatten()
        .find_map(leading_year)
}

fn leading_year(text: &str) -> Option<u16> {
    let digits = text.trim().get(..YEAR_DIGITS)?;
    if !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    digits
        .parse()
        .ok()
        .filter(|year| (1000..=9999).contains(year))
}
