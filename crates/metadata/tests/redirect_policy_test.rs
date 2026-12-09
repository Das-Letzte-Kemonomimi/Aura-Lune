use metadata::http::{redirect_verdict, RedirectVerdict, MAX_REDIRECTS};
use reqwest::Url;

fn url(text: &str) -> Url {
    Url::parse(text).unwrap()
}

#[test]
fn a_redirect_from_a_public_host_to_a_local_address_is_refused() {
    let first = url("https://github.com/Das-Letzte-Kemonomimi/asset.zip");
    for target in [
        "http://localhost/admin",
        "http://127.0.0.1:8080/",
        "http://192.168.1.10/router",
        "http://[::1]/",
        "http://printer.localhost/",
    ] {
        assert_eq!(
            redirect_verdict(std::slice::from_ref(&first), &url(target)),
            RedirectVerdict::LocalTarget,
            "{target}"
        );
    }
}

#[test]
fn a_redirect_between_public_hosts_is_followed() {
    let previous = [url("https://github.com/a/b/releases/download/v1/asset.zip")];
    let target = url("https://objects.githubusercontent.com/asset?sig=1");
    assert_eq!(
        redirect_verdict(&previous, &target),
        RedirectVerdict::Follow
    );
}

#[test]
fn a_chain_that_started_local_may_stay_local() {
    let previous = [url("http://127.0.0.1:9000/start")];
    assert_eq!(
        redirect_verdict(&previous, &url("http://127.0.0.1:9000/next")),
        RedirectVerdict::Follow
    );
}

#[test]
fn too_many_redirects_stop_the_chain() {
    let previous: Vec<Url> = (0..MAX_REDIRECTS)
        .map(|i| url(&format!("https://example.org/{i}")))
        .collect();
    assert_eq!(
        redirect_verdict(&previous, &url("https://example.org/end")),
        RedirectVerdict::TooMany
    );
}
