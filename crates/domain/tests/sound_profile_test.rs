use domain::{plan_switch, ProfileSwitch};

#[test]
fn devices_without_a_profile_keep_sharing_one_sound() {
    assert_eq!(plan_switch(None, None), ProfileSwitch::Keep);
}

#[test]
fn reaching_a_device_with_a_profile_sets_the_shared_sound_aside() {
    assert_eq!(plan_switch(None, Some("headphones")), ProfileSwitch::Enter);
}

#[test]
fn leaving_a_device_with_a_profile_restores_the_shared_sound() {
    assert_eq!(plan_switch(Some("headphones"), None), ProfileSwitch::Leave);
}

#[test]
fn moving_between_two_profiles_swaps_them() {
    assert_eq!(
        plan_switch(Some("headphones"), Some("speakers")),
        ProfileSwitch::Swap
    );
}

#[test]
fn staying_on_the_same_device_changes_nothing() {
    assert_eq!(
        plan_switch(Some("headphones"), Some("headphones")),
        ProfileSwitch::Keep
    );
}
