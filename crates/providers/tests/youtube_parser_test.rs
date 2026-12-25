use providers::model::CatalogItemKind;
use providers::youtube::innertube::{
    build_sapisidhash_header, extract_sapisid, to_cookie_header, to_netscape_cookies_txt,
};
use providers::youtube::parser::{
    parse_account_name, parse_category_sections, parse_first_playlist_cover,
    parse_moods_and_genres, parse_search_response,
};
use serde_json::json;

#[test]
fn parses_web_remix_search_songs_and_albums() {
    let payload = json!({
        "contents": {
            "tabbedSearchResultsRenderer": {
                "tabs": [{
                    "tabRenderer": {
                        "content": {
                            "sectionListRenderer": {
                                "contents": [{
                                    "musicShelfRenderer": {
                                        "contents": [{
                                            "musicResponsiveListItemRenderer": {
                                                "playlistItemData": { "videoId": "abc123XYZ" },
                                                "thumbnail": {
                                                    "musicThumbnailRenderer": {
                                                        "thumbnail": {
                                                            "thumbnails": [
                                                                { "url": "https://lh3.googleusercontent.com/small" },
                                                                { "url": "https://lh3.googleusercontent.com/large" }
                                                            ]
                                                        }
                                                    }
                                                },
                                                "flexColumns": [
                                                    {
                                                        "musicResponsiveListItemFlexColumnRenderer": {
                                                            "text": { "runs": [{ "text": "IRIS OUT" }] }
                                                        }
                                                    },
                                                    {
                                                        "musicResponsiveListItemFlexColumnRenderer": {
                                                            "text": {
                                                                "runs": [
                                                                    { "text": "Song" },
                                                                    { "text": " • " },
                                                                    { "text": "Kenshi Yonezu" },
                                                                    { "text": " • " },
                                                                    { "text": "3:18" }
                                                                ]
                                                            }
                                                        }
                                                    }
                                                ]
                                            }
                                        }]
                                    }
                                }]
                            }
                        }
                    }
                }]
            }
        }
    });

    let items = parse_search_response(&payload, 20);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].id, "abc123XYZ");
    assert_eq!(items[0].kind, CatalogItemKind::Track);
    assert_eq!(items[0].title, "IRIS OUT");
    assert_eq!(items[0].subtitle.as_deref(), Some("Kenshi Yonezu"));
    assert_eq!(items[0].duration_ms, Some(198_000));
    assert_eq!(
        items[0].cover_url.as_deref(),
        Some("https://lh3.googleusercontent.com/large")
    );
}

#[test]
fn parses_web_fallback_video_renderer() {
    let payload = json!({
        "contents": {
            "twoColumnSearchResultsRenderer": {
                "primaryContents": {
                    "sectionListRenderer": {
                        "contents": [{
                            "itemSectionRenderer": {
                                "contents": [{
                                    "videoRenderer": {
                                        "videoId": "vid999",
                                        "title": { "runs": [{ "text": "City Blue" }] },
                                        "ownerText": { "runs": [{ "text": "Mili" }] },
                                        "lengthText": { "simpleText": "4:02" },
                                        "thumbnail": { "thumbnails": [{ "url": "//i.ytimg.com/vi/vid999/hqdefault.jpg" }] }
                                    }
                                }]
                            }
                        }]
                    }
                }
            }
        }
    });

    let items = parse_search_response(&payload, 10);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].id, "vid999");
    assert_eq!(items[0].title, "City Blue");
    assert_eq!(items[0].subtitle.as_deref(), Some("Mili"));
    assert_eq!(items[0].duration_ms, Some(242_000));
    assert_eq!(
        items[0].cover_url.as_deref(),
        Some("https://i.ytimg.com/vi/vid999/hqdefault.jpg")
    );
}

#[test]
fn parses_moods_and_genres_tiles_and_category_carousels() {
    let moods = json!({
        "contents": {
            "singleColumnBrowseResultsRenderer": {
                "tabs": [{
                    "tabRenderer": {
                        "content": {
                            "sectionListRenderer": {
                                "contents": [{
                                    "gridRenderer": {
                                        "items": [
                                            {
                                                "musicNavigationButtonRenderer": {
                                                    "buttonText": { "runs": [{ "text": "J-Pop" }] },
                                                    "clickCommand": {
                                                        "browseEndpoint": {
                                                            "browseId": "FEmusic_moods_and_genres_category",
                                                            "params": "ggMPOg1uX2pwb3A%3D"
                                                        }
                                                    }
                                                }
                                            },
                                            {
                                                "musicNavigationButtonRenderer": {
                                                    "buttonText": { "runs": [{ "text": "Chill" }] },
                                                    "clickCommand": {
                                                        "browseEndpoint": {
                                                            "browseId": "FEmusic_moods_and_genres_category",
                                                            "params": "ggMPOg1uX2NoaWxs"
                                                        }
                                                    }
                                                }
                                            }
                                        ]
                                    }
                                }]
                            }
                        }
                    }
                }]
            }
        }
    });
    let cats = parse_moods_and_genres(&moods);
    assert_eq!(cats.len(), 2);
    assert_eq!(cats[0].title, "J-Pop");
    assert_eq!(cats[0].params.as_deref(), Some("ggMPOg1uX2pwb3A%3D"));

    let detail = json!({
        "contents": {
            "singleColumnBrowseResultsRenderer": {
                "tabs": [{
                    "tabRenderer": {
                        "content": {
                            "sectionListRenderer": {
                                "contents": [
                                    {
                                        "musicCarouselShelfRenderer": {
                                            "header": {
                                                "musicCarouselShelfBasicHeaderRenderer": {
                                                    "title": { "runs": [{ "text": "Featured playlists" }] }
                                                }
                                            },
                                            "contents": [{
                                                "musicTwoRowItemRenderer": {
                                                    "title": { "runs": [{ "text": "J-Hits!" }] },
                                                    "subtitle": { "runs": [{ "text": "Kenshi Yonezu, Mrs. GREEN APPLE" }] },
                                                    "navigationEndpoint": {
                                                        "browseEndpoint": { "browseId": "VLRDCLAK5uy_test" }
                                                    },
                                                    "thumbnailRenderer": {
                                                        "musicThumbnailRenderer": {
                                                            "thumbnail": { "thumbnails": [{ "url": "https://lh3.googleusercontent.com/pl" }] }
                                                        }
                                                    }
                                                }
                                            }]
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }]
            }
        }
    });
    let sections = parse_category_sections(&detail);
    assert_eq!(sections.len(), 1);
    assert_eq!(sections[0].title, "Featured playlists");
    assert_eq!(sections[0].items[0].kind, CatalogItemKind::Playlist);
    assert_eq!(sections[0].items[0].id, "RDCLAK5uy_test");
}

#[test]
fn cookie_normalization_and_sapisidhash_work() {
    let raw_netscape = ".youtube.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tabc123/xyz\n.youtube.com\tTRUE\t/\tFALSE\t2147483647\tPREF\tf6=400\n";
    let header = to_cookie_header(raw_netscape);
    assert_eq!(header, "SAPISID=abc123/xyz; PREF=f6=400");
    assert_eq!(extract_sapisid(&header).as_deref(), Some("abc123/xyz"));
    let auth = build_sapisidhash_header(&header, "https://music.youtube.com").unwrap();
    assert!(auth.starts_with("SAPISIDHASH "));

    let netscape_out = to_netscape_cookies_txt("Cookie: __Secure-3PAPISID=tok99; SID=s1");
    assert!(netscape_out.contains("__Secure-3PAPISID\ttok99"));

    let mixed_domains = ".google.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tgoogle-sapisid\n.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tyt-sapisid\n.google.com\tTRUE\t/\tTRUE\t2147483647\tSID\tgoogle-sid\n";
    let merged = to_cookie_header(mixed_domains);
    assert_eq!(extract_sapisid(&merged).as_deref(), Some("yt-sapisid"));
    assert!(!merged.contains("google-sapisid"));
}

#[test]
fn parses_account_name() {
    let body = json!({
        "actions": [{
            "openPopupAction": {
                "popup": {
                    "multiPageMenuRenderer": {
                        "header": {
                            "activeAccountHeaderRenderer": {
                                "accountName": { "simpleText": "Kitsune" },
                                "channelHandle": { "simpleText": "@kitsune" }
                            }
                        }
                    }
                }
            }
        }]
    });
    assert_eq!(
        parse_account_name(&body).as_deref(),
        Some("Kitsune (@kitsune)")
    );
}

#[test]
fn parses_category_headlines_colors_playlist_cover_and_ytdlp_json() {
    let moods = json!({
        "contents": {
            "singleColumnBrowseResultsRenderer": {
                "tabs": [{
                    "tabRenderer": {
                        "content": {
                            "sectionListRenderer": {
                                "contents": [
                                    {
                                        "gridRenderer": {
                                            "header": {
                                                "gridHeaderRenderer": {
                                                    "title": { "runs": [{ "text": "Moods & moments" }] }
                                                }
                                            },
                                            "items": [{
                                                "musicNavigationButtonRenderer": {
                                                    "buttonText": { "runs": [{ "text": "Chill" }] },
                                                    "solid": { "leftStripeColor": 4294923596_u64 },
                                                    "clickCommand": {
                                                        "browseEndpoint": {
                                                            "browseId": "FEmusic_moods_and_genres_category",
                                                            "params": "chill_p"
                                                        }
                                                    }
                                                }
                                            }]
                                        }
                                    },
                                    {
                                        "gridRenderer": {
                                            "header": {
                                                "gridHeaderRenderer": {
                                                    "title": { "runs": [{ "text": "Genres" }] }
                                                }
                                            },
                                            "items": [{
                                                "musicNavigationButtonRenderer": {
                                                    "buttonText": { "runs": [{ "text": "J-Pop" }] },
                                                    "solid": { "leftStripeColor": 4282924031_u64 },
                                                    "clickCommand": {
                                                        "browseEndpoint": {
                                                            "browseId": "FEmusic_moods_and_genres_category",
                                                            "params": "jpop_p"
                                                        }
                                                    }
                                                }
                                            }]
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }]
            }
        }
    });
    let cats = parse_moods_and_genres(&moods);
    assert_eq!(cats.len(), 2);
    assert_eq!(cats[0].section.as_deref(), Some("Moods & moments"));
    assert_eq!(cats[0].accent_color.as_deref(), Some("#ff554c"));
    assert_eq!(cats[1].section.as_deref(), Some("Genres"));
    assert_eq!(cats[1].accent_color.as_deref(), Some("#483bff"));

    let detail = json!({
        "contents": {
            "singleColumnBrowseResultsRenderer": {
                "tabs": [{
                    "tabRenderer": {
                        "content": {
                            "sectionListRenderer": {
                                "contents": [
                                    {
                                        "musicCarouselShelfRenderer": {
                                            "header": {
                                                "musicCarouselShelfBasicHeaderRenderer": {
                                                    "title": { "runs": [{ "text": "Songs" }] }
                                                }
                                            },
                                            "contents": [{
                                                "musicTwoRowItemRenderer": {
                                                    "title": { "runs": [{ "text": "Track 1" }] },
                                                    "navigationEndpoint": { "watchEndpoint": { "videoId": "v1" } },
                                                    "thumbnailRenderer": {
                                                        "musicThumbnailRenderer": {
                                                            "thumbnail": { "thumbnails": [{ "url": "https://img.example/song.jpg" }] }
                                                        }
                                                    }
                                                }
                                            }]
                                        }
                                    },
                                    {
                                        "musicCarouselShelfRenderer": {
                                            "header": {
                                                "musicCarouselShelfBasicHeaderRenderer": {
                                                    "title": { "runs": [{ "text": "Featured playlists" }] }
                                                }
                                            },
                                            "contents": [{
                                                "musicTwoRowItemRenderer": {
                                                    "title": { "runs": [{ "text": "Playlist 1" }] },
                                                    "navigationEndpoint": { "browseEndpoint": { "browseId": "VLPL_1" } },
                                                    "thumbnailRenderer": {
                                                        "musicThumbnailRenderer": {
                                                            "thumbnail": { "thumbnails": [{ "url": "https://img.example/playlist.jpg" }] }
                                                        }
                                                    }
                                                }
                                            }]
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }]
            }
        }
    });
    assert_eq!(
        parse_first_playlist_cover(&detail).as_deref(),
        Some("https://img.example/playlist.jpg")
    );
}

/// A guest's search for "queen bohemian rhapsody", cut down to the top result, one row under it
/// and one song of the list, with tracking data and image signatures removed.
const TOP_VIDEO: &str = include_str!("fixtures/youtube_search_top_video.json");

#[test]
fn a_top_result_song_names_its_artist_and_length_apart_from_the_rest() {
    let body = serde_json::from_str(TOP_VIDEO).unwrap();
    let items = parse_search_response(&body, 10);

    let top = &items[0];
    assert_eq!(top.kind, CatalogItemKind::Track);
    assert_eq!(top.id, "fJ9rUzIMcZQ");
    assert_eq!(top.title, "Bohemian Rhapsody");
    // The line reads "Video • Queen • 2.1B views • 6:00".
    assert_eq!(top.subtitle.as_deref(), Some("Queen"));
    assert_eq!(top.duration_ms, Some(360_000));
    assert_eq!(top.album, None);
    assert!(top.cover_url.is_some());

    let ids: Vec<&str> = items.iter().map(|item| item.id.as_str()).collect();
    assert_eq!(ids, ["fJ9rUzIMcZQ", "vbvyNnw8Qjg", "BSTsnWoslP4"]);
    // A song among all results comes without its length.
    assert_eq!(items[2].subtitle.as_deref(), Some("Queen"));
    assert_eq!(items[2].duration_ms, None);
}

#[test]
fn a_top_result_song_takes_its_album_from_the_line() {
    let mut body: serde_json::Value = serde_json::from_str(TOP_VIDEO).unwrap();
    let card = body
        .pointer_mut("/contents/tabbedSearchResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents/0/musicCardShelfRenderer")
        .unwrap();
    // Made up in the shape of the real line: a song with two artists and an album.
    let album = json!({
        "text": "A Night at the Opera",
        "navigationEndpoint": { "browseEndpoint": {
            "browseId": "MPREb_x",
            "browseEndpointContextSupportedConfigs": { "browseEndpointContextMusicConfig": {
                "pageType": "MUSIC_PAGE_TYPE_ALBUM"
            }}
        }}
    });
    card["subtitle"] = json!({ "runs": [
        { "text": "Song" }, { "text": " • " },
        { "text": "Queen" }, { "text": " & " }, { "text": "David Bowie" }, { "text": " • " },
        album, { "text": " • " }, { "text": "5:55" }
    ]});

    let top = parse_search_response(&body, 1).remove(0);
    assert_eq!(top.subtitle.as_deref(), Some("Queen, David Bowie"));
    assert_eq!(top.album.as_deref(), Some("A Night at the Opera"));
    assert_eq!(top.duration_ms, Some(355_000));
}
