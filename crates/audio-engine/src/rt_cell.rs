//! Settings shared with the streaming thread without locks.
//!
//! `crossbeam`'s `AtomicCell<T>` is lock-free only when `T` has the size *and* alignment of a
//! primitive atomic. Anything else silently shares a pool of global spinlocks, which a preempted
//! writer can hold while the audio thread waits. [`RtCell`] stores its value in plain `AtomicU64`
//! words instead, so it cannot fall back to a lock for any `T`.

use crate::sync::LockExt;
use std::marker::PhantomData;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering, fence};

/// How often a streaming-thread read starts over when a write lands in the middle of it.
const READ_ATTEMPTS: usize = 4;

/// A small `Copy` value that fits losslessly in `N` 64-bit words.
pub trait RtWords<const N: usize>: Copy {
    fn to_words(self) -> [u64; N];
    fn from_words(words: [u64; N]) -> Self;
}

/// One value written by the control plane and read for every buffer by **one** streaming thread.
///
/// A version counter tells the reader whether a write overlapped its read. The reader tries a
/// fixed number of times and then keeps the value of the previous buffer, so it never waits.
pub struct RtCell<T, const N: usize> {
    /// Odd while a write is in progress.
    version: AtomicU64,
    words: [AtomicU64; N],
    /// The last value the streaming thread read; only that thread touches it.
    last_read: [AtomicU64; N],
    /// Serialises writers and control-plane readers. Never taken by [`Self::load_rt`].
    control: Mutex<()>,
    _value: PhantomData<fn() -> T>,
}

impl<T: RtWords<N>, const N: usize> RtCell<T, N> {
    pub fn new(value: T) -> Self {
        let words = value.to_words();
        Self {
            version: AtomicU64::new(0),
            words: words.map(AtomicU64::new),
            last_read: words.map(AtomicU64::new),
            control: Mutex::new(()),
            _value: PhantomData,
        }
    }

    /// Reads the value on the streaming thread: wait-free, no lock, no allocation.
    pub fn load_rt(&self) -> T {
        for _ in 0..READ_ATTEMPTS {
            let before = self.version.load(Ordering::Acquire);
            if !before.is_multiple_of(2) {
                continue;
            }
            let words = self.read_words();
            fence(Ordering::Acquire);
            if self.version.load(Ordering::Relaxed) == before {
                for (last, word) in self.last_read.iter().zip(words) {
                    last.store(word, Ordering::Relaxed);
                }
                return T::from_words(words);
            }
        }
        T::from_words(std::array::from_fn(|i| {
            self.last_read[i].load(Ordering::Relaxed)
        }))
    }

    /// Reads the value on the control plane (may wait for another writer).
    pub fn load(&self) -> T {
        let _control = self.control.lock_safe();
        T::from_words(self.read_words())
    }

    pub fn store(&self, value: T) {
        self.update(|_| value);
    }

    /// Changes the value; concurrent updates do not overwrite each other.
    pub fn update(&self, change: impl FnOnce(T) -> T) {
        let _control = self.control.lock_safe();
        let words = change(T::from_words(self.read_words())).to_words();
        let version = self.version.load(Ordering::Relaxed);
        self.version.store(version | 1, Ordering::Relaxed);
        fence(Ordering::Release);
        for (slot, word) in self.words.iter().zip(words) {
            slot.store(word, Ordering::Relaxed);
        }
        self.version
            .store((version | 1).wrapping_add(1), Ordering::Release);
    }

    fn read_words(&self) -> [u64; N] {
        std::array::from_fn(|i| self.words[i].load(Ordering::Relaxed))
    }
}

impl<T: RtWords<N> + Default, const N: usize> Default for RtCell<T, N> {
    fn default() -> Self {
        Self::new(T::default())
    }
}

/// Two `f32` values in one word, bit for bit.
pub fn pack_f32s(high: f32, low: f32) -> u64 {
    u64::from(high.to_bits()) << 32 | u64::from(low.to_bits())
}

/// The inverse of [`pack_f32s`].
pub fn unpack_f32s(word: u64) -> (f32, f32) {
    (
        f32::from_bits((word >> 32) as u32),
        f32::from_bits(word as u32),
    )
}
