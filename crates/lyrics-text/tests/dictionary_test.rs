use lyrics_text::{LyricsReader, LyricsTextError, install_dictionary};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;

const FILES: [&str; 10] = [
    "char_def.bin",
    "dict.trie",
    "dict.vals",
    "dict.valsidx",
    "dict.words",
    "dict.wordsidx",
    "matrix.mtx",
    "metadata.json",
    "unk.bin",
    "NOTICE.txt",
];

struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-lyrics-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn write_archive(path: &Path, names: &[String]) {
    let mut zip = zip::ZipWriter::new(File::create(path).unwrap());
    for name in names {
        zip.start_file(name, SimpleFileOptions::default()).unwrap();
        zip.write_all(name.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
}

fn names_in(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn only_the_expected_files_are_unpacked_and_replace_an_older_copy() {
    let dir = TempDir::new("install");
    let (archive, installed) = (dir.0.join("dictionary.zip"), dir.0.join("dictionary"));
    fs::create_dir(&installed).unwrap();
    fs::write(installed.join("old.bin"), "old").unwrap();

    let mut entries: Vec<String> = FILES.map(|name| format!("lindera-ipadic/{name}")).into();
    entries.push("../escaped.txt".to_string());
    entries.push("lindera-ipadic/extra.exe".to_string());
    write_archive(&archive, &entries);
    install_dictionary(&archive, &installed).unwrap();

    let mut expected = FILES.map(str::to_string);
    expected.sort();
    assert_eq!(names_in(&installed), expected);
    assert_eq!(names_in(&dir.0), ["dictionary", "dictionary.zip"]);
}

#[test]
fn an_incomplete_archive_installs_nothing() {
    let dir = TempDir::new("incomplete");
    let (archive, installed) = (dir.0.join("dictionary.zip"), dir.0.join("dictionary"));
    write_archive(&archive, &["lindera-ipadic/char_def.bin".to_string()]);
    let error = install_dictionary(&archive, &installed).unwrap_err();
    assert!(matches!(error, LyricsTextError::Archive(_)), "{error}");
    assert_eq!(names_in(&dir.0), ["dictionary.zip"]);
}

#[test]
fn a_damaged_dictionary_is_an_error() {
    let dir = TempDir::new("damaged");
    for name in FILES {
        fs::write(dir.0.join(name), "not a dictionary").unwrap();
    }
    assert!(matches!(
        LyricsReader::open(&dir.0),
        Err(LyricsTextError::Load(_))
    ));
}

/// Run by hand: `AURALUNE_IPADIC_ZIP=… cargo test -p lyrics-text -- --ignored`.
#[test]
#[ignore = "needs the downloaded dictionary"]
fn the_real_dictionary_reads_a_song() {
    let archive = std::env::var("AURALUNE_IPADIC_ZIP").expect("path of the dictionary archive");
    let dir = TempDir::new("real");
    let installed = dir.0.join("dictionary");
    install_dictionary(Path::new(&archive), &installed).unwrap();
    let reader = LyricsReader::open(&installed).unwrap();

    for (line, expected) in [
        (
            "君は空へ夢を投げていた",
            "きみ わ そら え ゆめ お なげていた",
        ),
        ("静かな夜じゃないけど", "しずか な よる じゃ ない けど"),
        (
            "二十年、忘れなかったんだ",
            "にじゅうねん、 わすれなかったんだ",
        ),
        ("僕たちの(思い出)", "ぼくたち の (おもいで)"),
        ("Don't stop! 走り出そう", "Don't  stop!  はしりだそう"),
        (
            "お金がなくなってしまいそうで",
            "おかね が なくなって しまいそう で",
        ),
        ("泣いちゃった", "ないちゃった"),
    ] {
        let words = reader.read(line).unwrap();
        let text: String = words
            .iter()
            .flat_map(|word| word.parts.iter().map(|part| part.text.as_str()))
            .collect();
        assert_eq!(text, line);
        let spoken: Vec<&str> = words
            .iter()
            .map(|word| word.spoken.as_deref().unwrap_or("?"))
            .collect();
        assert_eq!(spoken.join(" "), expected);
    }
}
