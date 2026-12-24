use domain::{fnv, percent};

#[test]
fn percent_coding_round_trips_and_keeps_unreserved_characters() {
    let raw = "a-Z_0.9~ /ż%?&";
    let encoded = percent::encode(raw);
    assert_eq!(encoded, "a-Z_0.9~%20%2F%C5%BC%25%3F%26");
    assert_eq!(percent::decode(&encoded).as_deref(), Some(raw));
    assert_eq!(percent::decode("%c5%bc").as_deref(), Some("ż"));
}

#[test]
fn malformed_percent_sequences_are_rejected() {
    for bad in ["100%", "%4", "%zz", "%+1", "%é", "%FF"] {
        assert_eq!(percent::decode(bad), None, "{bad}");
    }
}

#[test]
fn fnv_matches_the_published_values() {
    assert_eq!(fnv::hash(""), 0xcbf2_9ce4_8422_2325);
    assert_eq!(fnv::hash("a"), 0xaf63_dc4c_8601_ec8c);
    assert_eq!(fnv::hash("foobar"), 0x8594_4171_f739_67e8);
}
