//! Telling kana from kanji.

/// Kanji, and the marks that are read as part of one: 々 (時々), 〆 (〆切), 〇, and the small ヶ
/// that is not read "ke" (一ヶ月).
pub fn is_kanji(c: char) -> bool {
    matches!(c,
        '\u{3400}'..='\u{4DBF}'
        | '\u{4E00}'..='\u{9FFF}'
        | '\u{F900}'..='\u{FAFF}'
        | '\u{20000}'..='\u{3FFFF}'
        | '々' | '〆' | '〇' | 'ヶ')
}

pub fn is_kana(c: char) -> bool {
    matches!(c, '\u{3041}'..='\u{309F}' | '\u{30A1}'..='\u{30FA}' | 'ー'..='ヿ' | '\u{FF66}'..='\u{FF9F}')
}

pub fn to_hiragana(c: char) -> char {
    match c {
        // The two alphabets lie in the same order, 0x60 apart.
        'ァ'..='ヶ' => char::from_u32(c as u32 - 0x60).unwrap_or(c),
        _ => c,
    }
}
