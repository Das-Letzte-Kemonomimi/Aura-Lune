use super::{LyricWord, Morpheme, join_words};

/// Rows as IPADIC gives them: the text, then its columns.
fn words(line: &str, rows: &[&str]) -> Vec<LyricWord> {
    let mut from = 0;
    let morphemes: Vec<Morpheme> = rows
        .iter()
        .map(|row| {
            let (text, details) = row.split_once(' ').unwrap();
            let start = from + line[from..].find(text).unwrap();
            from = start + text.len();
            Morpheme {
                range: start..from,
                details: details.split(',').map(str::to_string).collect(),
            }
        })
        .collect();
    let words = join_words(line, &morphemes);
    let joined: String = words
        .iter()
        .flat_map(|word| &word.parts)
        .map(|part| part.text.as_str())
        .collect();
    assert_eq!(joined, line);
    words
}

fn spoken(words: &[LyricWord]) -> Vec<&str> {
    words
        .iter()
        .map(|word| word.spoken.as_deref().unwrap_or("?"))
        .collect()
}

const KIMI: &str = "君 名詞,代名詞,一般,*,*,*,君,キミ,キミ";
const WA: &str = "は 助詞,係助詞,*,*,*,*,は,ハ,ワ";
const YUME: &str = "夢 名詞,一般,*,*,*,*,夢,ユメ,ユメ";
const WO: &str = "を 助詞,格助詞,一般,*,*,*,を,ヲ,ヲ";
const TA: &str = "た 助動詞,*,*,*,特殊・タ,基本形,た,タ,タ";
const NA: &str = "な 助動詞,*,*,*,特殊・ダ,体言接続,だ,ナ,ナ";
const DA: &str = "だ 助動詞,*,*,*,特殊・ダ,基本形,だ,ダ,ダ";

#[test]
fn endings_join_their_verb_and_particles_stand_alone() {
    let line = words(
        "君は空へ夢を投げていた",
        &[
            KIMI,
            WA,
            "空 名詞,一般,*,*,*,*,空,ソラ,ソラ",
            "へ 助詞,格助詞,一般,*,*,*,へ,ヘ,エ",
            YUME,
            WO,
            "投げ 動詞,自立,*,*,一段,連用形,投げる,ナゲ,ナゲ",
            "て 助詞,接続助詞,*,*,*,*,て,テ,テ",
            "い 動詞,非自立,*,*,一段,連用形,いる,イ,イ",
            TA,
        ],
    );
    assert_eq!(
        spoken(&line),
        ["きみ", "わ", "そら", "え", "ゆめ", "お", "なげていた"]
    );
    let phrases: Vec<bool> = line.iter().map(|word| word.phrase_start).collect();
    assert_eq!(phrases, [true, false, true, false, true, false, true]);
}

#[test]
fn a_greeting_is_said_with_wa_but_keeps_its_spelling() {
    let line = words(
        "こんにちは",
        &["こんにちは 感動詞,*,*,*,*,*,こんにちは,コンニチハ,コンニチワ"],
    );
    assert_eq!(spoken(&line), ["こんにちわ"]);
    assert_eq!(line[0].parts[0].reading, None);
}

#[test]
fn the_copula_stands_alone_except_after_n() {
    let line = words(
        "きれいな夢なんだ",
        &[
            "きれい 名詞,形容動詞語幹,*,*,*,*,きれい,キレイ,キレイ",
            NA,
            YUME,
            NA,
            "ん 名詞,非自立,一般,*,*,*,ん,ン,ン",
            DA,
        ],
    );
    assert_eq!(spoken(&line), ["きれい", "な", "ゆめ", "なんだ"]);
}

#[test]
fn foreign_words_and_punctuation_stay_whole() {
    let line = words(
        " Don't stop! 「夢」、君 ",
        &[
            "Don 名詞,固有名詞,組織,*,*,*,*,*,*",
            "' 名詞,サ変接続,*,*,*,*,*,*,*",
            "t 名詞,一般,*,*,*,*,*,*,*",
            "stop 名詞,一般,*,*,*,*,*,*,*",
            "! 名詞,サ変接続,*,*,*,*,*,*,*",
            "「 記号,括弧開,*,*,*,*,「,「,「",
            YUME,
            "」 記号,括弧閉,*,*,*,*,」,」,」",
            "、 記号,読点,*,*,*,*,、,、,、",
            KIMI,
        ],
    );
    assert_eq!(
        spoken(&line),
        [" ", "Don't ", "stop! ", "「ゆめ」、", "きみ "]
    );
}

#[test]
fn a_kanji_the_dictionary_cannot_read_leaves_its_word_without_a_reading() {
    let line = words("麤は", &["麤 名詞,一般,*,*,*,*,*,*,*", WA]);
    assert_eq!(spoken(&line), ["?", "わ"]);
}

#[test]
fn a_line_without_words_is_kept() {
    assert_eq!(words("", &[]), []);
    assert_eq!(spoken(&words("  ", &[])), ["  "]);
}
