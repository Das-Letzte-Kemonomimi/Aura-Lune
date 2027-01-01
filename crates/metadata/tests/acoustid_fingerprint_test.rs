use metadata::AcoustidClient;

#[test]
fn test_parse_acoustid_response() {
    let sample_json = serde_json::json!({
        "status": "ok",
        "results": [
            {
                "id": "8d2a117d-37a1-4b84-9840-94fe4050c923",
                "score": 0.969,
                "recordings": [
                    {
                        "id": "7152b32c-28a6-49f9-9c8c-137fbeedd02e",
                        "title": "Omnia Sol Temperat",
                        "artists": [{ "id": "1", "name": "In Extremo" }],
                        "releases": [
                            {
                                "id": "eb49df1b-b398-49b6-b1e6-cd55caf1d401",
                                "title": "Raue Spree 2005",
                                "date": { "year": 2006, "month": 2, "day": 10 },
                                "track_count": 24,
                                "mediums": [
                                    {
                                        "position": 1,
                                        "tracks": [{ "position": 8, "title": "Omnia Sol Temperat" }]
                                    }
                                ]
                            }
                        ]
                    }
                ]
            }
        ]
    });

    let matches = AcoustidClient::parse_acoustid_response(&sample_json);
    assert_eq!(matches.len(), 1);
    let m = &matches[0];
    assert_eq!(m.title, "Omnia Sol Temperat");
    assert_eq!(m.artist, "In Extremo");
    assert_eq!(m.album.as_deref(), Some("Raue Spree 2005"));
    assert_eq!(m.year, Some(2006));
    assert_eq!(m.track_no, Some(8));
    assert_eq!(m.track_total, Some(24));
    assert_eq!(m.disc_no, Some(1));
    assert_eq!(m.score, 96);
}

#[test]
fn equal_matches_are_listed_once_even_with_another_one_between_them() {
    let recording = |title: &str| {
        serde_json::json!({
            "title": title,
            "artists": [{ "name": "In Extremo" }],
            "releases": [{ "title": "Raue Spree" }]
        })
    };
    let json = serde_json::json!({
        "results": [
            { "id": "a", "score": 0.8, "recordings": [recording("Omnia"), recording("Other")] },
            { "id": "b", "score": 0.9, "recordings": [recording("OMNIA"), recording("Omnia")] },
            { "id": "c", "score": 0.8, "recordings": [recording("omnia")] }
        ]
    });

    let matches = AcoustidClient::parse_acoustid_response(&json);
    let found: Vec<_> = matches
        .iter()
        .map(|m| (m.title.as_str(), m.score))
        .collect();
    assert_eq!(found, [("OMNIA", 90), ("Other", 80)]);
}

#[test]
fn a_recording_without_releases_is_still_listed() {
    let json = serde_json::json!({
        "results": [{ "id": "a", "score": 0.9, "recordings": [
            { "id": "r1", "title": "No field" },
            { "id": "r2", "title": "Empty list", "releases": [] }
        ]}]
    });
    let matches = AcoustidClient::parse_acoustid_response(&json);
    let titles: Vec<&str> = matches.iter().map(|m| m.title.as_str()).collect();
    assert_eq!(titles, ["No field", "Empty list"]);
    assert!(matches.iter().all(|m| m.album.is_none()));
}
