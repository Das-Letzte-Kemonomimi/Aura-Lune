//! Semantic version comparison (`X.Y.Z[-pre]`) used by the updater.
//!
//! Rules as in SemVer 2.0: a version with a `-pre` suffix is lower than the release without it
//! (`1.1.6-dev < 1.1.6`), numeric identifiers compare numerically, and numeric ones are
//! lower than alphanumeric ones. Build metadata (`+abc`) is ignored.

use crate::DomainError;

/// A parsed semantic version. The order of the fields and variants is the order of versions.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version {
    major: u64,
    minor: u64,
    patch: u64,
    stage: Stage,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Stage {
    /// The suffix identifiers: `dev.1` is `[Text("dev"), Number(1)]`.
    Prerelease(Vec<Identifier>),
    Stable,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Identifier {
    Number(u64),
    Text(String),
}

impl Identifier {
    fn parse(text: &str) -> Option<Self> {
        if text.is_empty() {
            return None;
        }
        Some(
            text.parse()
                .map_or_else(|_| Self::Text(text.to_string()), Self::Number),
        )
    }
}

impl Version {
    /// Parses `1.2.3`, `v1.2.3`, `1.2.3-dev` and `1.2.3-rc.1+build`.
    pub fn parse(input: &str) -> Result<Self, DomainError> {
        let invalid = || DomainError::Validation(format!("Invalid version number: {input:?}"));
        let trimmed = input.trim();
        let trimmed = trimmed.strip_prefix('v').unwrap_or(trimmed);
        let without_build = trimmed.split('+').next().unwrap_or("");
        let (core, pre) = match without_build.split_once('-') {
            Some((core, pre)) => (core, Some(pre)),
            None => (without_build, None),
        };
        let mut numbers = core.split('.');
        let mut next_number = || -> Result<u64, DomainError> {
            numbers
                .next()
                .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
                .and_then(|s| s.parse().ok())
                .ok_or_else(invalid)
        };
        let (major, minor, patch) = (next_number()?, next_number()?, next_number()?);
        if numbers.next().is_some() {
            return Err(invalid());
        }
        let stage = match pre {
            None => Stage::Stable,
            Some(pre) => {
                let identifiers = pre.split('.').map(Identifier::parse).collect::<Option<_>>();
                Stage::Prerelease(identifiers.ok_or_else(invalid)?)
            }
        };
        Ok(Self {
            major,
            minor,
            patch,
            stage,
        })
    }

    /// Whether this is a pre-release (e.g. `1.1.6-dev`).
    pub fn is_prerelease(&self) -> bool {
        self.stage != Stage::Stable
    }
}

/// Whether `candidate` is a newer version than `current`.
pub fn is_newer(candidate: &str, current: &str) -> Result<bool, DomainError> {
    Ok(Version::parse(candidate)? > Version::parse(current)?)
}
