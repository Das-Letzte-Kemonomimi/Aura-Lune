//! Reading LRCLIB answers and choosing between its records, against a local server.

use metadata::lyrics::{LrclibAnswer, LrclibClient, LyricsDto};
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

/// Answers `/api/get` and `/api/search` with the given status and body; keeps the paths asked for.
fn serve(get: (u16, Value), search: (u16, Value)) -> (LrclibClient, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let client = LrclibClient::with_base_url(format!("http://{}", listener.local_addr().unwrap()));
    let asked = Arc::new(Mutex::new(Vec::new()));
    let log = asked.clone();
    std::thread::spawn(move || {
        while let Ok((mut stream, _)) = listener.accept() {
            let mut buf = [0u8; 8192];
            let n = stream.read(&mut buf).unwrap_or(0);
            let request = String::from_utf8_lossy(&buf[..n]).to_string();
            let path = request.split(['?', ' ']).nth(1).unwrap_or_default();
            log.lock().unwrap().push(path.to_string());
            let (status, body) = if path == "/api/get" { &get } else { &search };
            let body = body.to_string();
            let _ = write!(
                stream,
                "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    (client, asked)
}

const LINES: [&str; 3] = [
    "The silver fox is running home",
    "Across the quiet river stone",
    "And no one hears it singing",
];

fn plain() -> Value {
    json!({"trackName": "Fox Song", "artistName": "The Foxes", "duration": 100.0, "plainLyrics": LINES.join("\n")})
}

fn synced(lines: [&str; 3], duration: f64) -> Value {
    let lrc: String = lines
        .iter()
        .enumerate()
        .map(|(i, text)| format!("[00:{:02}.00] {text}\n", 10 + i * 5))
        .collect();
    json!({"trackName": "Fox Song", "artistName": "The Foxes", "duration": duration, "syncedLyrics": lrc})
}

fn with_words() -> Value {
    let mut yaml = String::from("version: '1.0'\nmetadata:\n  language: en\nlines:\n");
    for (i, text) in LINES.iter().enumerate() {
        let start = 10_000 + i * 5_000;
        yaml += &format!(
            "- text: {text}\n  start_ms: {start}\n  end_ms: {}\n  words:\n",
            start + 3_000
        );
        for (w, word) in text.split(' ').enumerate() {
            yaml += &format!("  - text: '{word} '\n    start_ms: {}\n", start + w * 300);
        }
    }
    json!({"trackName": "fox song", "artistName": "The Foxes feat. Owl", "duration": 101.2, "lyricsfile": yaml})
}

async fn find(client: &LrclibClient) -> LrclibAnswer {
    client
        .find("Fox Song", "The Foxes", None, Some(100.0))
        .await
        .unwrap()
}

fn has_words(lyrics: &LyricsDto) -> bool {
    lyrics.lines.iter().any(|line| line.words.len() > 1)
}

#[tokio::test]
async fn a_word_timed_record_replaces_a_line_timed_one_with_the_same_text() {
    let (client, _) = serve(
        (200, synced(LINES, 100.0)),
        (200, json!([synced(LINES, 100.0), with_words()])),
    );
    let answer = find(&client).await;
    let lyrics = answer.lyrics.unwrap();

    assert!(answer.complete);
    assert_eq!(lyrics.language.as_deref(), Some("en"));
    let line = &lyrics.lines[0];
    assert_eq!((line.time_ms, line.end_ms), (10_000, Some(13_000)));
    assert_eq!(line.words[1].text, "silver ");
    assert_eq!(line.words[1].time_ms, 10_300);
    let joined: String = line.words.iter().map(|word| word.text.as_str()).collect();
    assert_eq!(joined, line.text);
    assert_eq!(line.words.last().unwrap().end_ms, Some(13_000));
}

#[tokio::test]
async fn a_parody_or_another_version_never_replaces_timed_lyrics() {
    let mut parody = with_words();
    parody["lyricsfile"] = json!(
        "lines:\n- text: My socks are wet\n  start_ms: 1000\n  words:\n  - {text: My, start_ms: 1000}\n  - {text: socks are wet, start_ms: 1500}\n"
    );
    let mut live = with_words();
    live["duration"] = json!(130.0);
    let mut cover = with_words();
    cover["artistName"] = json!("Badgers");
    let (client, _) = serve(
        (200, synced(LINES, 100.0)),
        (200, json!([parody, live, cover])),
    );

    let lyrics = find(&client).await.lyrics.unwrap();
    assert_eq!(lyrics.lines[0].text, LINES[0]);
    assert!(!has_words(&lyrics));
}

#[tokio::test]
async fn untimed_or_missing_lyrics_give_way_to_timed_ones() {
    let (client, _) = serve(
        (200, plain()),
        (200, json!([plain(), synced(LINES, 101.0)])),
    );
    assert!(find(&client).await.lyrics.unwrap().is_synced);

    // Without a record to compare with, the text two uploads agree on wins over a closer length.
    let odd = synced(["Wet socks", "In the rain", "Again"], 100.0);
    let (client, _) = serve(
        (404, json!({})),
        (200, json!([odd, synced(LINES, 101.0), synced(LINES, 99.0)])),
    );
    assert_eq!(find(&client).await.lyrics.unwrap().lines[0].text, LINES[0]);
}

#[tokio::test]
async fn a_record_with_word_times_needs_no_search() {
    let (client, asked) = serve((200, with_words()), (500, json!({})));
    assert!(has_words(&find(&client).await.lyrics.unwrap()));
    assert_eq!(*asked.lock().unwrap(), ["/api/get"]);
}

#[tokio::test]
async fn a_failed_search_keeps_the_first_answer_but_is_not_final() {
    let (client, _) = serve((200, synced(LINES, 100.0)), (500, json!({})));
    let answer = find(&client).await;
    assert!(answer.lyrics.unwrap().is_synced);
    assert!(!answer.complete);

    let (client, _) = serve((500, json!({})), (200, json!([])));
    assert!(
        client
            .find("Fox Song", "The Foxes", None, None)
            .await
            .is_err()
    );
}

/// Lyrics of a record whose Lyricsfile is `yaml`, with the line-timed text as its LRC.
async fn from_lyricsfile(yaml: &str) -> LyricsDto {
    let mut record = synced(LINES, 100.0);
    record["lyricsfile"] = json!(yaml);
    let (client, _) = serve((200, record), (200, json!([])));
    find(&client).await.lyrics.unwrap()
}

#[tokio::test]
async fn an_unreadable_or_untimed_lyricsfile_falls_back_to_the_lrc_text() {
    for yaml in [
        "lines: [",
        "lines:\n- text: no time\n",
        "just text",
        "lines: null",
    ] {
        let lyrics = from_lyricsfile(yaml).await;
        assert_eq!(lyrics.lines[0].text, LINES[0], "{yaml}");
    }
}

#[tokio::test]
async fn lyricsfile_times_that_say_nothing_are_dropped() {
    let lyrics = from_lyricsfile(
        "metadata: {language: ja}\nlines:
- {text: '作词 : きつね', start_ms: 0}
- text: 月をみている
  start_ms: 1000
  end_ms: 4000
  words: [{text: 月をみている, start_ms: 1000}]
- text: 1999
  start_ms: 4000
  words: [{text: other, start_ms: 4000}, {text: words, start_ms: 4500}]
",
    )
    .await;

    assert_eq!(lyrics.language.as_deref(), Some("ja"));
    assert_eq!(lyrics.lines.len(), 2);
    // One word that is the whole line, and an end that is only the start of the next line.
    assert_eq!(lyrics.lines[0].text, "月をみている");
    assert_eq!(lyrics.lines[0].end_ms, None);
    assert!(lyrics.lines[0].words.is_empty());
    // Words that do not spell the line.
    assert_eq!(lyrics.lines[1].text, "1999");
    assert!(lyrics.lines[1].words.is_empty());
}
