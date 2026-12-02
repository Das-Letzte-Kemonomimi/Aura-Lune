//! Commands for fetching and editing metadata, album covers, lyrics (LRC) and audio fingerprinting.

mod covers;
mod lyrics;
mod tags;

pub use covers::*;
pub use lyrics::*;
pub use tags::*;
