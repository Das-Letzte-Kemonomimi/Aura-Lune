use domain::genre::{genre_key, join_genres, split_genres, statistic_genres};

fn names(raw: &str) -> Vec<String> {
    statistic_genres(raw).into_iter().map(|g| g.name).collect()
}

#[test]
fn splits_on_semicolons_and_nul_but_not_slashes() {
    assert_eq!(split_genres(" アニメ ;J-Pop;; J-Pop"), ["アニメ", "J-Pop"]);
    assert_eq!(split_genres("Rock\0Pop"), ["Rock", "Pop"]);
    assert_eq!(split_genres("R&B/Soul"), ["R&B/Soul"]);
    assert!(split_genres(" ; ").is_empty());
}

#[test]
fn joins_several_fields_into_one_string() {
    assert_eq!(
        join_genres(["上半期", "J-Pop"]).as_deref(),
        Some("上半期; J-Pop")
    );
    assert_eq!(join_genres(["A;B", "B"]).as_deref(), Some("A; B"));
    assert_eq!(join_genres([" "]), None);
}

#[test]
fn key_ignores_case_width_spaces_and_punctuation() {
    assert_eq!(genre_key("J-Pop"), genre_key("Ｊ－ＰＯＰ"));
    assert_eq!(genre_key("ｱﾆﾒ"), genre_key("アニメ"));
    assert_eq!(genre_key("---"), "");
}

#[test]
fn translates_aliases_and_counts_each_genre_once() {
    assert_eq!(names("アニメ;J-Pop"), ["Anime", "J-Pop"]);
    assert_eq!(names("J-Pop;ジェーポップ"), ["J-Pop"]);
    assert_eq!(names("邦楽エレポップ"), ["邦楽エレポップ"]);
}

#[test]
fn drops_labels_that_are_not_genres() {
    assert_eq!(names("上半期;J-Pop"), ["J-Pop"]);
    assert!(names("下半期").is_empty());
}
