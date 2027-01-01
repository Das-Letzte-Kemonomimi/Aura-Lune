//! One lock per key, for work that must not run twice at once for the same thing.

use std::borrow::Borrow;
use std::collections::HashMap;
use std::hash::Hash;
use std::sync::{Arc, Mutex, PoisonError, Weak};

/// Hands out the lock of a key. `L` is the lock: Tokio's by default, or a standard `Mutex` for
/// blocking code. A lock is forgotten once nobody holds it.
pub struct SingleFlightLocks<K, L = tokio::sync::Mutex<()>> {
    locks: Mutex<HashMap<K, Weak<L>>>,
}

impl<K, L> Default for SingleFlightLocks<K, L> {
    fn default() -> Self {
        Self {
            locks: Mutex::default(),
        }
    }
}

impl<K: Eq + Hash, L: Default> SingleFlightLocks<K, L> {
    pub fn get<Q>(&self, key: &Q) -> Arc<L>
    where
        K: Borrow<Q>,
        Q: Eq + Hash + ToOwned<Owned = K> + ?Sized,
    {
        let mut locks = self.locks.lock().unwrap_or_else(PoisonError::into_inner);
        locks.retain(|_, lock| lock.strong_count() > 0);
        if let Some(held) = locks.get(key).and_then(Weak::upgrade) {
            return held;
        }
        let fresh = Arc::new(L::default());
        locks.insert(key.to_owned(), Arc::downgrade(&fresh));
        fresh
    }
}
