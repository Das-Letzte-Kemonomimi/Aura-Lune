use audio_engine::rt_cell::{pack_f32s, unpack_f32s, RtCell, RtWords};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Three words that always belong together.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
struct Triple([u64; 3]);

impl RtWords<3> for Triple {
    fn to_words(self) -> [u64; 3] {
        self.0
    }
    fn from_words(words: [u64; 3]) -> Self {
        Self(words)
    }
}

#[test]
fn both_sides_see_the_last_write() {
    let cell = RtCell::new(Triple([1, 2, 3]));
    assert_eq!(cell.load_rt(), Triple([1, 2, 3]));
    cell.store(Triple([4, 5, 6]));
    assert_eq!(cell.load(), Triple([4, 5, 6]));
    assert_eq!(cell.load_rt(), Triple([4, 5, 6]));
    cell.update(|Triple([a, b, c])| Triple([a + 1, b, c]));
    assert_eq!(cell.load_rt(), Triple([5, 5, 6]));
}

#[test]
fn floats_survive_packing_bit_for_bit() {
    for (a, b) in [(0.1f32, -0.0f32), (f32::NAN, 5.0), (f32::MIN_POSITIVE, 1.0)] {
        let (x, y) = unpack_f32s(pack_f32s(a, b));
        assert_eq!((x.to_bits(), y.to_bits()), (a.to_bits(), b.to_bits()));
    }
}

#[test]
fn a_reader_never_sees_half_of_a_write() {
    let cell = Arc::new(RtCell::new(Triple::default()));
    let stop = Arc::new(AtomicBool::new(false));
    let writer = {
        let (cell, stop) = (Arc::clone(&cell), Arc::clone(&stop));
        std::thread::spawn(move || {
            let mut n = 0u64;
            while !stop.load(Ordering::Relaxed) {
                n += 1;
                cell.store(Triple([n, n, n]));
            }
        })
    };
    let mut newest = 0;
    for _ in 0..500_000 {
        let Triple([a, b, c]) = cell.load_rt();
        assert!(a == b && b == c, "torn read: {a} {b} {c}");
        assert!(a >= newest, "went back from {newest} to {a}");
        newest = a;
    }
    stop.store(true, Ordering::Relaxed);
    writer.join().expect("writer");
}
