# ADR 0013: Moises-Style Stem Projects, Hierarchical Fine-Grained Stem Taxonomy, and Cascaded Separation Architecture

- **Status**: Accepted
- **Date**: 2026-11-14
- **Author**: Das Letzte Kemonomimi
- **Context**: Introduces an advanced "Stem Projects" module (in the style of Moises / RipX / a DAW) for creating multitrack mixing projects from any track in the library, with a hierarchical split into detailed instruments, 0–100% volume sliders (default 75% = 0 dB), a studio mixer, saved mixes and export.

---

## 1. Problem and Context

In the existing implementation (ADR 0012) the player supported 4 basic stems (*Vocals*, *Drums*, *Bass*, *Other*) as a global cache for the track. The user, however, needs a workflow in the style of the Moises app:
1. **Project Entity (Stem Project)**: An independent project (or several projects with different mixes and model versions) can be created from any track. Neither the original audio file nor the library entry is ever modified or duplicated on disk.
2. **Fine-Grained Stem Taxonomy**: Instead of being limited to 4 stems, the system should support a hierarchical breakdown:
   - *Vocals*: Lead Vocal, Backing Vocals / Choir.
   - *Drums*: Kick, Snare, Hi-Hat, Toms, Cymbals, Percussion (and the parent *Full Drums*).
   - *Bass*: Bass (Electric / Upright / Synth).
   - *Guitars*: Lead Electric, Rhythm Electric, Acoustic Guitar (and the parent *All Guitars*).
   - *Keys*: Piano, Electric Piano / Organ, Synth / Pads.
   - *Orchestral & Other*: Strings, Brass, Woodwinds, Other / Residual.
3. **Cascaded Separation Architecture**: Because no single ML model splits a track into 15 high-quality instruments at once, we use a 2-stage cascade:
   - **Stage 1 (Base)**: A base model (4-stem, or 6-stem HTDemucs 6s) or the built-in Linkwitz-Riley DSP filter.
   - **Stage 2 (Specialists)**: Dedicated models run on the extracted parent stems (e.g. a drum model on the *Drums* stem, a vocal model on the *Vocals* stem).
   - **Reconstruction Condition**: Every stage keeps the spectral residual, which guarantees that the sum of all leaves in the stem tree mathematically reconstructs the original without phase distortion.
4. **Volume Mapping**:
   - $0\%$ = mute (silence / $-\infty\text{ dB}$).
   - $75\%$ = unity gain ($0.0\text{ dB}$, linear multiplier $1.0\times$ — the default mix sounds identical to the original track).
   - $100\%$ = headroom boost ($+6.02\text{ dB}$, linear multiplier $\approx 2.0\times$).
   - Smooth adjustment in the GStreamer audio callback that prevents clicks, and an integrated True-Peak Limiter on the Master bus.

---

## 2. Architectural Decisions

### 2.1. SQLite Data Model
We introduce additive tables in `storage`:
- `stem_projects`: `id`, `track_id`, `track_hash`, `title`, `cover_uri`, `created_at`, `updated_at`, `status` (`queued`, `separating`, `ready`, `failed`), `stage_mask`, `disk_size_bytes`, `metadata_json`.
- `stem_project_channels`: `id`, `project_id`, `stem_type` (e.g. `lead_vocal`, `kick`, `snare`, `bass`), `parent_stem`, `file_path`, `sample_rate`, `channels`, `duration_ms`, `quality_tier` (`high_quality`, `experimental`, `dsp_fallback`), `color_hex`.
- `stem_project_mixes`: `id`, `project_id`, `name`, `is_default`, `volumes_json` (a map `stem_type -> { volume: 0.75, pan: 0.0, mute: false, solo: false }`), `master_volume`, `updated_at`.

### 2.2. Slider to Gain Mapping
For a slider value $v \in [0.0, 1.0]$:
```rust
pub fn slider_to_linear_gain(v: f32) -> f32 {
    let v = v.clamp(0.0, 1.0);
    if v <= 0.0001 {
        0.0
    } else if v <= 0.75 {
        // Smooth power curve from silence (-60 dB) to 0 dB (1.0x) at 75%
        let normalized = v / 0.75;
        normalized.powf(2.2)
    } else {
        // Smooth boost from 1.0x (0 dB) to 2.0x (+6.02 dB) at 100%
        let boost_norm = (v - 0.75) / 0.25;
        1.0 + boost_norm * (2.0f32.powf(6.0206 / 20.0) - 1.0)
    }
}
```
This function guarantees:
1. $v = 0.75 \implies g = 1.0$ ($0.0\text{ dB}$).
2. $v = 1.0 \implies g \approx 2.0$ ($+6.02\text{ dB}$).
3. $v = 0.0 \implies g = 0.0$ (silence).
4. A subtle, natural curve in the style of studio faders.

### 2.3. Model Packs in the Model Manager
We split the models into clear packs:
1. **Core 4-Stem Pack**: HTDemucs v4 (Vocals, Drums, Bass, Other).
2. **Extended 6-Stem Pack**: HTDemucs 6s (adds Guitars, Piano).
3. **Vocal Isolation & Harmonies Pack**: UVR MDX-B Karaoke (Lead Vocal vs Backing Vocals).
4. **Drum Kit Decomposition Pack**: Demucs Drums / Spleeter drum piece model (Kick, Snare, Hi-Hat, Toms, Cymbals).
5. **Acoustic & Orchestral Pack**: Open-Unmix / MDX23C (Strings, Brass, Woodwinds).
6. **Native DSP Cascaded Fallback**: Built into the Auralune code, no data to download, $100\%$ mathematical reconstruction.

### 2.4. GStreamer Integration and Audio Thread Isolation
- Every extracted project channel gets a dedicated branch in the `audiomixer` element connected to `queue_in -> AuraluneDsp`.
- Volume and pan change through GStreamer element properties, without blocking the thread and without allocation in the audio callback.
- The player keeps full support for Rubber Band, SoundTouch, the 10-band graphic equalizer, PEQ, the limiter and the A-B loop.

---

## 3. Consequences and Safety
- **Data safety**: None of the user's source files are overwritten.
- **Disk space**: Stems are cached as compressed FLAC or WAV under `~/.cache/auralune/stem_projects/<project_id>/` and can be cleared with one click.
- **Licences**: All models have explicitly declared licences and SHA-256 checksums.
