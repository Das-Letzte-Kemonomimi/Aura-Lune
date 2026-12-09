# ADR 0014: AutoEQ catalog (built-in and online) and matching to the engine

- **Status**: Accepted
- **Date**: 2026-12-09
- **Context**: The AutoEQ modal listed 65 hand-typed 10-band approximations (the UI text claimed "160+"). Nothing checked that they matched real measurements. Users wanted a much larger catalog, with the source of every measurement, and profiles that sound the way they were designed.

---

## 1. Data source

[AutoEq](https://github.com/jaakkopasanen/AutoEq) (MIT licence, Jaakko Pasanen) publishes, for each headphone and measurement source, a `FixedBandEQ.txt`: a preamp and ten peaking filters (Q 1.41) at 31 Hz, 62 Hz, 125 Hz, 250 Hz, 500 Hz, 1 kHz, 2 kHz, 4 kHz, 8 kHz and 16 kHz. Those are the ten bands of the graphic equalizer, so profiles need no conversion from a different filter layout. `results/INDEX.md` lists about 8,850 profiles from sources such as oratory1990, crinacle, Rtings, Innerfidelity and HypetheSonics, often several per model.

The measurements belong to their sources. The licence covers AutoEq's code and results; the sources' own terms were not checked. The UI therefore shows the source (and rig) of every profile and credits AutoEq.

## 2. Two catalogs

### Built-in (offline)

`npm run autoeq:generate` (`scripts/generate-autoeq-bundle.mjs`, Node, no Python) reads the index and the `FixedBandEQ.txt` files from a local AutoEq checkout (`--repo`) or from a pinned commit over the network (`--commit`). It keeps **one profile per model** (by form and normalised name), chosen by a source priority (oratory1990, crinacle, Rtings, HypetheSonics, ...), and writes `src/data/autoeq/bundle.json` with the upstream commit. The current bundle has 6,010 profiles from upstream commit `7ae0f56` and is about 414 KB (139 KB gzipped). It is a lazy chunk, so it never weighs on the main bundle.

### Online (on request)

The Online tab lists every index entry, so a model with several measurements shows each one. All traffic runs in Rust (`metadata::autoeq`); the WebView CSP is unchanged (`connect-src` stays `'self' ipc:`).

- **Explicit.** Nothing is downloaded until the user clicks "Load online catalog". The index is then cached; "Refresh" downloads it again. A copy older than 7 days is flagged, never refreshed silently.
- **Pinned host.** Only `https://raw.githubusercontent.com` is requested.
- **No UI paths.** The UI names an entry (`source`, `rig`, `form`, `name`); the client requests it only if that entry is in the cached index, and builds the URL from validated, percent-encoded segments (no `..`, separators, control characters; 200 characters at most).
- **Size caps.** The index is capped at 4 MB (the real one is 850 KB), a profile at 8 KB (real: about 500 bytes), checked while streaming.
- **Strict parsing.** `domain::autoeq::parse_fixed_band_eq` accepts only a preamp and exactly ten `PK` filters at the expected frequencies with Q 1.41. Gains are clamped to -24..+12 dB and the preamp to at most 0 dB. Anything else is rejected and never cached.
- **Cache.** `<cache>/autoeq/index.json` and `<cache>/autoeq/profiles/<md5>.json`, written atomically, 7-day TTL. A bad answer never replaces a good cache, and a stale profile is still served when the network is down.
- **Search in Rust.** Searching returns pages (at most 200, the UI asks for 60), so the full index never crosses IPC.

Commands: `autoeq_catalog_status`, `autoeq_refresh_catalog`, `autoeq_search_catalog`, `autoeq_fetch_profile`.

The online catalog follows upstream `master`. A format change upstream is rejected by the strict parser, and the built-in catalog keeps working.

## 3. Matching to the engine

The engine's ten bands are not ten peaks: the first and last are shelves, and the centres are 29 Hz ... 15 kHz (ADR 0010). Applying AutoEQ gains one to one therefore gives a different curve, mostly at the two ends. `src/utils/graphicEqMatch.ts` solves for ten engine gains whose response follows the AutoEQ target (damped Gauss-Newton least squares on a log grid, 30 Hz to 16 kHz, the span AutoEq designed for). The fit never ends worse than the plain gains, the gains stay inside the engine range, and the preamp is recomputed so the loudest point of the result (over 20 Hz to 20 kHz) does not clip, never using less headroom than the profile asks for.

On the real Sennheiser HD 600 profile, the largest deviation over 30 Hz to 16 kHz falls from 6.1 dB to 3.1 dB and the RMS deviation from 1.8 dB to 0.8 dB. A single low shelf cannot reproduce a narrow +7 dB peak at 31 Hz, so some deviation stays; the preview shows the target as a dashed line next to the curve the equalizer will produce. The "Match equalizer response" switch is on by default and is remembered; switching it off applies the profile exactly as published.
