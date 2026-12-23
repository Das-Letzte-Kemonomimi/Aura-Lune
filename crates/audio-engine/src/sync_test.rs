use super::{LockExt, RwLockExt};
use std::sync::{Arc, Mutex, RwLock};

#[test]
fn lock_safe_recovers_poisoned_mutex() {
    let m = Arc::new(Mutex::new(5));
    let m2 = Arc::clone(&m);
    let _ = std::thread::spawn(move || {
        let _guard = m2.lock().unwrap();
        panic!("poisoning the lock in a test");
    })
    .join();

    assert!(m.is_poisoned());
    *m.lock_safe() += 1;
    assert_eq!(*m.lock_safe(), 6);
}

#[test]
fn read_safe_and_write_safe_recover_poisoned_rwlock() {
    let lock = Arc::new(RwLock::new(5));
    let poisoner = Arc::clone(&lock);
    let _ = std::thread::spawn(move || {
        let _guard = poisoner.write().unwrap();
        panic!("poisoning the lock in a test");
    })
    .join();

    assert!(lock.is_poisoned());
    *lock.write_safe() += 1;
    assert_eq!(*lock.read_safe(), 6);
}
