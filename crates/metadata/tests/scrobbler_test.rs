use metadata::ScrobbleError;
use metadata::lastfm::{LastFmClient, md5_hex};
use metadata::listenbrainz::{
    AdditionalInfoPayload, ListenItemPayload, SubmitListensRequest, TrackMetadataPayload,
};
use std::collections::BTreeMap;

#[test]
fn test_md5_rfc1321_vectors() {
    assert_eq!(md5_hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
    assert_eq!(md5_hex(b"a"), "0cc175b9c0f1b6a831c399e269772661");
    assert_eq!(md5_hex(b"abc"), "900150983cd24fb0d6963f7d28e17f72");
    assert_eq!(
        md5_hex(b"message digest"),
        "f96b697d7cb7938d525a2f31aaf161d0"
    );
    assert_eq!(
        md5_hex(b"abcdefghijklmnopqrstuvwxyz"),
        "c3fcd3d76192e4007dfb496cca67e13b"
    );
}

#[test]
fn test_lastfm_signature_calculation() {
    let client = LastFmClient::new();
    let mut params = BTreeMap::new();
    params.insert("method", "auth.getSession".to_string());
    params.insert("api_key", "test_key".to_string());
    params.insert("token", "test_token".to_string());
    params.insert("format", "json".to_string());

    let secret = "my_secret_key";
    let sig = client.calculate_signature(&params, secret);

    let expected_pre_hash = "api_keytest_keymethodauth.getSessiontokentest_tokenmy_secret_key";
    let expected_sig = md5_hex(expected_pre_hash.as_bytes());

    assert_eq!(sig, expected_sig);
}

#[test]
fn test_listenbrainz_payload_serialization() {
    let payload = SubmitListensRequest {
        listen_type: "single".to_string(),
        payload: vec![ListenItemPayload {
            listened_at: Some(1698200000),
            track_metadata: TrackMetadataPayload {
                artist_name: "Das Letzte Kemonomimi".to_string(),
                track_name: "Skrzydła Białe".to_string(),
                release_name: Some("Auralune OST".to_string()),
                additional_info: AdditionalInfoPayload {
                    duration_ms: Some(215000),
                    ..Default::default()
                },
            },
        }],
    };

    let json = serde_json::to_string(&payload).unwrap();
    assert!(json.contains("\"listen_type\":\"single\""));
    assert!(json.contains("\"artist_name\":\"Das Letzte Kemonomimi\""));
    assert!(json.contains("\"track_name\":\"Skrzydła Białe\""));
    assert!(json.contains("\"media_player\":\"Auralune\""));
    assert!(json.contains("\"listened_at\":1698200000"));
}

#[tokio::test]
async fn test_empty_credentials_are_rejected_as_validation_errors_without_network() {
    use metadata::ScrobbleError;
    use metadata::listenbrainz::ListenBrainzClient;

    let err = ListenBrainzClient::new()
        .validate_token("   ")
        .await
        .unwrap_err();
    assert!(matches!(err, ScrobbleError::Validation(_)), "{err:?}");

    let err = LastFmClient::new()
        .validate_session("", None, None)
        .await
        .unwrap_err();
    assert!(matches!(err, ScrobbleError::Validation(_)), "{err:?}");
}

/// Answers every request with `status` and `body`, and returns the address.
fn serve(status: &'static str, body: &'static str) -> String {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/2.0/", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let _ = stream.read(&mut [0_u8; 4096]);
            let length = body.len();
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}"
            );
        }
    });
    url
}

#[tokio::test]
async fn lastfm_refusals_carry_the_reason_and_not_only_the_status() {
    let refused = serve(
        "403 Forbidden",
        r#"{"error":9,"message":"Invalid session key"}"#,
    );
    let err = LastFmClient::with_base_url(refused)
        .validate_session("key", None, None)
        .await
        .unwrap_err();
    assert!(
        matches!(&err, ScrobbleError::Service(m) if m.contains("Invalid session key")),
        "{err:?}"
    );

    let broken = serve("502 Bad Gateway", "<html>");
    let err = LastFmClient::with_base_url(broken)
        .validate_session("key", None, None)
        .await
        .unwrap_err();
    assert!(
        matches!(&err, ScrobbleError::Service(m) if m.contains("502")),
        "{err:?}"
    );
}

#[tokio::test]
async fn an_accepted_scrobble_counts_even_when_the_answer_is_not_json() {
    let track = metadata::LastFmTrackInfo {
        artist: "A",
        track: "B",
        album: None,
        duration_sec: None,
    };
    let client = LastFmClient::with_base_url(serve("200 OK", "<html>"));
    client
        .scrobble("key", track, 1, Default::default())
        .await
        .unwrap();
}
