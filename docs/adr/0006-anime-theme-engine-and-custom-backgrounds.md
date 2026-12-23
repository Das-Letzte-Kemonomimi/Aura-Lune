# ADR 0006: Anime theme engine, custom backgrounds and the CSS token system

- **Status**: Accepted
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Context**: MVP requirement: the player should have an anime aesthetic and support ready-made visual themes, the user's own backgrounds, a configurable overlay and blur, deep personalisation without loss of readability, and safe theme import/export with no risk of code injection (XSS/arbitrary code execution).

---

## 1. Theme architecture and security

1. **JSON schema format (Version 1)**:
   - A theme is represented as a pure JSON object that the deserialiser validates strictly:
     - `id`: unique identifier (e.g. `cyber-kitsune`, `sakura-dream`, `tokyo-midnight`, `retro-synthwave`).
     - `name`: human-readable theme name.
     - `schema_version`: 1.
     - `tokens_json`: CSS variable tokens (HEX/RGBA colours, accents, blurs, radii, card backgrounds).
     - `background_ref`: relative path or URL of the background image.
     - `overlay_opacity`: float from 0.0 to 0.9 (guarantees text contrast over the illustration).
     - `blur_radius`: float from 0.0 to 30.0 px (background blur that preserves readability).
     - `attribution`: information about the author and licence of the graphic asset.
2. **Asset safety (Safety Guarantee)**:
   - No JavaScript or arbitrary CSS rules are evaluated dynamically (`eval`/`dangerouslySetInnerHTML`).
   - Token values are only formatted colours and numbers passed to `document.documentElement.style.setProperty(...)`.
   - The user's images are validated by extension (`.jpg`, `.jpeg`, `.png`, `.webp`) and safely copied to the application's data directory (`~/.local/share/auralune/backgrounds/`).

---

## 2. Default anime themes

We ship 4 polished visual presets based on an anime / cyber-glassmorphism aesthetic:
1. **Cyber-Kitsune (Default)**: neon violet (`#a855f7`), cyan (`#38bdf8`), cyberpunk pink (`#ec4899`), deep glass with a subtle grain.
2. **Sakura Blossom**: pastel cherry blossom pink (`#f472b6`), warm white, fuchsia (`#db2777`), delicate light glass.
3. **Tokyo Midnight**: deep night navy (`#0f172a`), neon accent blue (`#0284c7`), turquoise (`#14b8a6`).
4. **Retro Synthwave**: golden amber (`#f59e0b`), crimson sunset (`#f43f5e`), 80s violet.

---

## 3. Persistence

Themes and the active theme are stored in SQLite in these tables:
- `themes`: theme definitions, tokens and background parameters.
- `app_settings`: key-value pairs (e.g. `active_theme_id`).
