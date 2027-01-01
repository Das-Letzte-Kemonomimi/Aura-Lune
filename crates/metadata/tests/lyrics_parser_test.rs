use metadata::lyrics::{LyricWordDto, parse_lrc_content};

#[test]
fn test_parse_lrc_content() {
    let sample = "\
[ti:Connect]
[ar:ClariS]
[00:15.20]交わした約束忘れないよ
[00:18.50]目を閉じ確かめる
[00:23.10]押し寄せた闇
";
    let lines = parse_lrc_content(sample);
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[0].time_ms, 15_200);
    assert_eq!(lines[0].text, "交わした約束忘れないよ");
    assert_eq!(lines[1].time_ms, 18_500);
    assert_eq!(lines[1].text, "目を閉じ確かめる");
    assert_eq!(lines[2].time_ms, 23_100);
}

fn word(time_ms: u64, end_ms: Option<u64>, text: &str) -> LyricWordDto {
    LyricWordDto {
        time_ms,
        end_ms,
        text: text.to_string(),
    }
}

#[test]
fn word_tags_time_each_word_and_leave_a_clean_line() {
    let lines =
        parse_lrc_content("[00:12.00] <00:12.00> When <00:12.50> the <00:13.00> night <00:14.20>");

    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0].time_ms, 12_000);
    assert_eq!(lines[0].text, "When the night");
    assert_eq!(
        lines[0].words,
        vec![
            word(12_000, Some(12_500), "When "),
            word(12_500, Some(13_000), "the "),
            // The closing tag ends the last word.
            word(13_000, Some(14_200), "night"),
        ]
    );
}

#[test]
fn syllables_without_spaces_stay_joined() {
    let lines = parse_lrc_content("[00:01.00]<00:01.00>こん<00:01.40>ばん<00:01.80>は");

    assert_eq!(lines[0].text, "こんばんは");
    assert_eq!(
        lines[0].words,
        vec![
            word(1_000, Some(1_400), "こん"),
            word(1_400, Some(1_800), "ばん"),
            word(1_800, None, "は"),
        ]
    );
}

#[test]
fn text_before_the_first_tag_starts_with_the_line() {
    let lines = parse_lrc_content("[00:05.00]Oh <00:05.80>yes");

    assert_eq!(lines[0].text, "Oh yes");
    assert_eq!(
        lines[0].words,
        vec![word(5_000, Some(5_800), "Oh "), word(5_800, None, "yes")]
    );
}

#[test]
fn an_empty_tag_pair_is_a_pause_between_words() {
    let lines = parse_lrc_content("[00:01.00]<00:01.00>stop <00:01.50> <00:03.00>go");

    assert_eq!(lines[0].text, "stop go");
    assert_eq!(
        lines[0].words,
        vec![word(1_000, Some(1_500), "stop "), word(3_000, None, "go")]
    );
}

#[test]
fn a_repeated_line_moves_its_word_times_along() {
    let lines = parse_lrc_content("[01:10.00][00:10.00]<00:10.00>la <00:10.50>la");

    assert_eq!(lines[0].time_ms, 10_000);
    assert_eq!(lines[0].words[1].time_ms, 10_500);
    assert_eq!(lines[1].time_ms, 70_000);
    assert_eq!(lines[1].words[1].time_ms, 70_500);
}

#[test]
fn angle_brackets_that_are_not_times_are_text() {
    let lines = parse_lrc_content("[00:01.00]I <3 you <so> much\n[00:02.00]<00:02.00>a <3");

    assert_eq!(lines[0].text, "I <3 you <so> much");
    assert!(lines[0].words.is_empty());
    assert_eq!(lines[1].text, "a <3");
    assert_eq!(lines[1].words, vec![word(2_000, None, "a <3")]);
}

#[test]
fn an_absurd_time_is_not_a_time() {
    let lines = parse_lrc_content("[999999999999999999:00.00]broken\n[00:01.00]fine");

    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0].time_ms, 1_000);
}

#[test]
fn an_offset_moves_lines_and_words_wherever_it_is_written() {
    let lines = parse_lrc_content("[00:01.00]<00:01.00>one <00:02.00>two\n[offset:+500]");
    assert_eq!(lines[0].time_ms, 500);
    assert_eq!(lines[0].words[1].time_ms, 1_500);

    let later = parse_lrc_content("[offset: -250]\n[00:01.00]one");
    assert_eq!(later[0].time_ms, 1_250);
    // Never before the start of the song.
    assert_eq!(
        parse_lrc_content("[offset:9000]\n[00:01.00]one")[0].time_ms,
        0
    );
}

#[test]
fn an_empty_line_ends_the_one_before_it() {
    let lines = parse_lrc_content(
        "[00:00.00]\n[00:01.00]one\n[00:03.00]\n[00:20.00]<00:20.00>two <00:21.00>three\n[00:22.00]",
    );

    assert_eq!(lines.len(), 2);
    assert_eq!((lines[0].time_ms, lines[0].end_ms), (1_000, Some(3_000)));
    assert_eq!(lines[1].end_ms, Some(22_000));
    assert_eq!(lines[1].words[1].end_ms, Some(22_000));
}

#[test]
fn a_second_text_at_the_same_time_is_a_translation() {
    let lines = parse_lrc_content(
        "[00:01.00]きつね\n[00:05.00]つき\n[00:01.00]A fox\n[00:05.00]つき\n[00:05.00]The moon",
    );

    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].text, "きつね");
    assert_eq!(lines[0].translation.as_deref(), Some("A fox"));
    // The same text twice is not a translation.
    assert_eq!(lines[1].translation.as_deref(), Some("The moon"));
}

#[test]
fn hundredths_may_follow_a_dot_or_a_colon() {
    for (tag, ms) in [
        ("00:12.5", 12_500),
        ("00:12.50", 12_500),
        ("00:12.345", 12_345),
        ("00:12:50", 12_500),
        ("00:12", 12_000),
    ] {
        assert_eq!(
            parse_lrc_content(&format!("[{tag}]one"))[0].time_ms,
            ms,
            "{tag}"
        );
    }
}
