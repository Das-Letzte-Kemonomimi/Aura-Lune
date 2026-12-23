use super::*;

#[test]
fn a_panic_in_one_file_does_not_stop_the_others() {
    let bad = PathBuf::from("bad-loudness-test.webm");
    let good = PathBuf::from("good-loudness-test.webm");
    let (tx, rx) = mpsc::channel();
    for path in [&bad, &good] {
        queued().lock_safe().insert(path.clone());
        tx.send(path.clone()).unwrap();
    }
    drop(tx);

    let analysed = Mutex::new(Vec::new());
    run_worker(rx, Duration::ZERO, |path| {
        assert!(path != bad, "the broken file");
        analysed.lock_safe().push(path.to_path_buf());
    });

    assert_eq!(*analysed.lock_safe(), vec![good.clone()]);
    let waiting = queued().lock_safe();
    assert!(!waiting.contains(&bad) && !waiting.contains(&good));
}
