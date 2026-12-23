//! Lock helpers.
//!
//! Poisoned locks (after a panic in a thread holding one) must not take down the whole app:
//! every later `lock().unwrap()` would panic again, and skipping the work would silently lose
//! updates. The guarded state stays usable, so the guard is recovered and work continues.

use std::sync::{Mutex, MutexGuard, PoisonError, RwLock, RwLockReadGuard, RwLockWriteGuard};

pub trait LockExt<T> {
    /// Like `lock()`, but recovers a lock poisoned by another thread's panic.
    fn lock_safe(&self) -> MutexGuard<'_, T>;
}

impl<T> LockExt<T> for Mutex<T> {
    fn lock_safe(&self) -> MutexGuard<'_, T> {
        self.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

pub trait RwLockExt<T> {
    /// Like `read()`, but recovers a lock poisoned by another thread's panic.
    fn read_safe(&self) -> RwLockReadGuard<'_, T>;
    /// Like `write()`, but recovers a lock poisoned by another thread's panic.
    fn write_safe(&self) -> RwLockWriteGuard<'_, T>;
}

impl<T> RwLockExt<T> for RwLock<T> {
    fn read_safe(&self) -> RwLockReadGuard<'_, T> {
        self.read().unwrap_or_else(PoisonError::into_inner)
    }

    fn write_safe(&self) -> RwLockWriteGuard<'_, T> {
        self.write().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
#[path = "sync_test.rs"]
mod tests;
