use domain::redact::redact_urls;

#[test]
fn strips_the_query_of_a_subsonic_stream_url() {
    let text =
        "request failed for https://music.example/rest/stream?u=bob&t=0a1b2c&s=salt&v=1.16.1&id=42";
    let out = redact_urls(text);
    assert_eq!(out, "request failed for https://music.example/rest/stream");
    assert!(!out.contains("t=0a1b2c") && !out.contains("salt"));
}

#[test]
fn redacts_a_souphttpsrc_style_message() {
    let text = "GStreamer error from /GstPipeline:pipeline0/GstURIDecodeBin:uridecodebin0/GstSoupHTTPSrc:source: Could not read from resource. \
(\"gstsouphttpsrc.c(1218): gst_soup_http_src_parse_status (): /GstPipeline:pipeline0/GstSoupHTTPSrc:source: \
Bad Request (400), URL: https://music.example/rest/stream?u=bob&t=0a1b2c&s=salt&ids=1,2, Redirect to URL: (NULL)\")";
    let out = redact_urls(text);
    assert!(out.contains("URL: https://music.example/rest/stream,"));
    assert!(!out.contains("0a1b2c"));
    assert!(!out.contains("salt"));
    assert!(!out.contains("ids=1,2"));
    assert!(out.contains("Bad Request (400)"));
}

#[test]
fn strips_credentials_in_the_authority_and_the_fragment() {
    assert_eq!(
        redact_urls("open https://bob:hunter2@host.example:4533/rest/ping#frag now"),
        "open https://host.example:4533/rest/ping now"
    );
}

#[test]
fn redacts_every_url_in_the_text() {
    let out = redact_urls("a http://x.test/a?k=1 b (https://y.test/b?token=2) c");
    assert_eq!(out, "a http://x.test/a b (https://y.test/b) c");
}

#[test]
fn keeps_text_without_urls_and_urls_without_a_query() {
    let plain = "Failed to load /home/me/Music/a.flac: file not found";
    assert_eq!(redact_urls(plain), plain);
    assert_eq!(
        redact_urls("see https://example.org/docs/page for details"),
        "see https://example.org/docs/page for details"
    );
}

#[test]
fn keeps_the_sentence_punctuation_after_a_redacted_url() {
    assert_eq!(
        redact_urls("could not open https://x.test/s?t=1."),
        "could not open https://x.test/s."
    );
}

#[test]
fn leaves_an_url_scheme_without_a_host_alone() {
    assert_eq!(
        redact_urls("https:// is the scheme"),
        "https:// is the scheme"
    );
}
