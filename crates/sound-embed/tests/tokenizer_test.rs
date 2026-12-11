mod common;

use common::{MERGES, VOCAB};
use sound_embed::Tokenizer;

fn tokenizer() -> Tokenizer {
    Tokenizer::from_text(VOCAB, MERGES).expect("tiny tokenizer")
}

#[test]
fn merges_apply_in_priority_order_between_the_markers() {
    assert_eq!(tokenizer().encode("rain", 16), [0, 10, 2]);
}

#[test]
fn a_space_stays_with_the_word_after_it() {
    // "Ġ" (8) is how the byte-level vocabulary writes a space.
    assert_eq!(tokenizer().encode("  rain rain  ", 16), [0, 10, 8, 10, 2]);
}

#[test]
fn unknown_symbols_are_marked_not_dropped() {
    assert_eq!(tokenizer().encode("z", 16), [0, 3, 2]);
}

#[test]
fn long_text_is_cut_and_still_ends_properly() {
    assert_eq!(tokenizer().encode("rain rain rain", 4), [0, 10, 8, 2]);
}

#[test]
fn a_damaged_vocabulary_is_an_error() {
    assert!(Tokenizer::from_text("not json", MERGES).is_err());
}
