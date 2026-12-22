# ADR 0007: MusicBrainz metadata and Cover Art Archive integration

- **Status**: Accepted
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Context**: MVP requirement: identify music releases by MBID, download official covers from the Cover Art Archive, present candidates when a match is uncertain, and cache covers locally.

---

## 1. MusicBrainz API guidelines and limits

1. **User-Agent**:
   Under the MusicBrainz API rules, every HTTP request must carry an identifying User-Agent header in the format:
   `Auralune/0.1.0 ( https://github.com/Auralune/Auralune )`.
2. **Rate limiting**:
   The official MusicBrainz server allows at most 1 request per second for unregistered clients. The client in the `metadata` crate uses a semaphore / a timer between requests to avoid HTTP 429 (Too Many Requests) errors.
3. **Response format**:
   Communication uses a REST API that returns JSON (`fmt=json`).

---

## 2. Release matching

We do not match releases by track title alone:
1. The client queries the endpoint:
   `https://musicbrainz.org/ws/2/release/?query=release:{album}%20AND%20artist:{artist}&fmt=json`
2. It returns a list of `ReleaseCandidateDto` candidates:
   - `mbid`: UUID of the MusicBrainz release,
   - `title`: album title,
   - `artist`: artist / album artist,
   - `date`: release year/date,
   - `country`: release country,
   - `track_count`: number of tracks,
   - `score`: Lucene match score (0-100).
3. In the interface the user can review the candidates and confirm the right release, or choose automatic assignment for a candidate with a score of 100.

---

## 3. Downloading covers from the Cover Art Archive

1. Once we have the `mbid`, we query:
   `https://coverartarchive.org/release/{mbid}`
   or download the front cover thumbnail directly:
   `https://coverartarchive.org/release/{mbid}/front-500` (or `front-250`).
2. The download is saved in the application's safe cache directory:
   `~/.local/share/auralune/cache/covers/{mbid}.jpg`.
3. The SQLite database (`albums`) is updated with the path to the downloaded thumbnail and the `release_mbid`.
