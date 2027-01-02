# ADR 0002: Pro Audio mode, Bluetooth codecs, Opus support and the file inviolability rule

- **Status**: Accepted
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Update (2026-12-25)**: until this date the backend could still delete a music file through `delete_track_record`. The code was changed to follow section 4; see "History of the rule" there.
- **Context**: The user asked for:
  1. A "Pro Audio" mode (high fidelity, bit-perfect, the Pro Audio profile in PipeWire, no unnecessary resampling).
  2. Detection and switching of advanced Bluetooth codecs (LDAC, aptX HD, aptX, AAC, SBC-XQ, SBC).
  3. Full support for the Opus format (playback and transcoding/conversion to other formats).
  4. A strict file inviolability rule: **no way at all to delete physical files from disk from within the application**.

---

## 1. "Pro Audio" mode (PipeWire)

### Problem
Default sound servers often resample every stream to 48 kHz / 16-bit and use a software mixer with variable latency.

### Decision
- The application integrates with the `pro-audio` profile in PipeWire and configures the properties of the GStreamer stream (`pipewiresink`):
  - Sets the real-time stream priority (`media.category = "Playback"`, `media.role = "Music"`).
  - Can switch an ALSA sound card directly to the `pro-audio` profile (available on the system for, among others, Scarlett Solo interfaces, integrated cards and USB DACs).
  - In Pro Audio mode resampling is disabled, and the stream is negotiated at the native sample rate of the source file (bit-perfect).

---

## 2. Bluetooth codec management (LDAC, aptX HD, aptX, AAC, SBC-XQ, SBC)

### Problem
A user with Bluetooth headphones (A2DP) wants to choose the highest transmission quality (e.g. Sony LDAC at 990 kbps, Qualcomm aptX HD or SBC-XQ) directly from the player.

### Decision
- PipeWire (through the `spa-bluez5` module and the WirePlumber / Pulse interface) represents Bluetooth codecs as profiles of the `bluez_card.*` card:
  - `a2dp-sink-ldac` (Sony LDAC - up to 990 kbps, 96 kHz / 24-bit)
  - `a2dp-sink-aptx_hd` (Qualcomm aptX HD)
  - `a2dp-sink-aptx` (Qualcomm aptX)
  - `a2dp-sink-aac` (MPEG-4 AAC)
  - `a2dp-sink-sbc_xq` (SBC Dual Channel High Quality)
  - `a2dp-sink` (Standard SBC)
- The `crates/audio-engine/src/device.rs` module scans connected Bluetooth devices, parses the available codecs and exposes a method for switching the codec profile in real time.

---

## 3. Opus support and a non-destructive file transcoder

### Problem
Opus offers the best audio quality at low bitrates, and the user needs both playback and conversion of audio files to another format (e.g. FLAC/WAV $\rightarrow$ Opus).

### Decision
- **Playback**: `uridecodebin` automatically uses the `opusdec` and `oggdemux` elements. Playback and DSP modulation (pitch/tempo) were tested successfully on a native 48 kHz Opus stream.
- **Conversion (Transcoder)**: a `Transcoder` module in `audio-engine` builds a dedicated export pipeline:
  `uridecodebin -> audioconvert -> audioresample -> [encoder: opusenc | flacenc | wavenc] -> filesink`
- Conversion runs in the background, and the output file is saved under a new path with the appropriate extension.

---

## 4. Safety rule: deleting files from disk is completely forbidden

### Problem
The risk of accidentally deleting valuable music files through actions in the player's interface.

### Decision
- **Iron rule**: the player's backend code **never deletes physical files from disk**.
- Using `std::fs::remove_file` on audio library files is forbidden throughout the repository.
- Every "Delete" action in the UI only removes an entry from a playlist, the playback queue or the database index, without touching the file system in any way.
- The transcoder writes a new file and neither overwrites nor deletes the original.

### History of the rule (added 2026-12-25)
- **Deleting**: from `0c619632` (2026-10-25) the `delete_track_record` command (`src-tauri/src/commands/library.rs`) took a `delete_file` flag that removed the track's file from disk, used by a button in the duplicate finder. Rationale for that exception: unknown. Since 2027-01-02 the command no longer exists: the duplicate finder merges copies inside the library (`merge_duplicate_tracks`) and leaves their files on disk.
  - `32d596d6` (2026-12-02) removed the button, so that duplicate cleanup only removes entries from the library. The flag stayed in the backend, unused.
  - On 2026-12-25 it was decided to keep this rule and remove the flag. The command now only removes the database entry.
- **Overwriting**: `src-tauri/src/commands/renamer.rs` can rename a track over another existing audio file when `allow_overwrite` is true, which destroys the replaced file. The interface passes true only after the user confirms the overwrite. This rule does not mention that case.
- **Exports**: until 2026-12-25 the transcoder replaced any file that was already at the output path, without asking. Since then the backend refuses an existing target unless the user agreed to replace it, and never replaces the source, a file of a library track or a merged copy of one. The interface asks first and proposes a free name (`Song (2).opus`). An existing file picked in the system save dialog counts as agreed, because that dialog has already asked. A file that takes the name only during the export is kept, and the export is saved under the next free name (`crates/audio-engine/src/transcoder/output.rs`). In Flatpak, a single file picked in the save dialog has no other name that would reach the user, so it is replaced with consent or the export fails.
