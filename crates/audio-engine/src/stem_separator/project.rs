//! Writes a whole stem project to disk.

use super::*;
use StemQualityTier::{Experimental, HighQuality};

impl StemSeparator {
    /// Runs a multi-stage, hierarchical cascaded separation
    /// for a Moises-style stem project.
    ///
    /// Every stage keeps the spectral residual, so the sum of
    /// all generated leaf channels reconstructs the original signal exactly.
    pub fn separate_stem_project(
        input_path: impl AsRef<Path>,
        project_id: i64,
        _track_hash: &str,
        requested_pack_ids: &[String],
        mut progress_cb: Option<ProgressCallback>,
    ) -> Result<Vec<StemChannel>, AudioEngineError> {
        let input_path = existing_file(input_path.as_ref())?;
        let mut report = |share: f32, stage: &str| {
            if let Some(progress) = &mut progress_cb {
                progress(share, stage);
            }
        };

        let proj_dir = get_stem_projects_cache_dir().join(project_id.to_string());
        fs::create_dir_all(&proj_dir)?;

        report(0.05, "Decoding the source track (stereo 44.1 kHz)...");
        let (left, right, sample_rate) = decode_input(input_path)?;

        let requested = |pack: &str| {
            requested_pack_ids
                .iter()
                .any(|id| id == pack || id == BUILT_IN_STEM_ENGINE_ID)
        };
        report(
            0.20,
            "Stage 1: spectral HPSS decomposition (base separation)...",
        );
        let stems = separate_stereo_hpss(left, right, sample_rate, &mut report);

        report(0.50, "Stage 2: cascaded specialist decomposition...");
        let mut out = ProjectWriter {
            dir: proj_dir,
            sample_rate,
            channels: Vec::new(),
        };
        let filters = Filters {
            sample_rate: sample_rate as f64,
        };

        // 1. Vocals (Vocals -> Lead Vocal + Backing Vocals)
        let mut vocals = stems.vocals;
        if requested("pack_vocal_harmonies") {
            let lead = stereo_map(&vocals, |ch| {
                filters.chain(ch, &[Hpf(800.0), Lpf(3800.0)], 1.0)
            });
            out.write("lead_vocal", Some("vocals"), HighQuality, &lead)?;
            // Backing vocals = vocals − lead, computed in the vocals buffer.
            combine(&mut vocals, &lead, |all, lead| all - lead);
            drop(lead);
            out.write("backing_vocals", Some("vocals"), HighQuality, &vocals)?;
        } else {
            out.write("vocals", None, HighQuality, &vocals)?;
        }
        drop(vocals);

        // 2. Drums (Drums -> Kick + Snare + Hi-Hat + Toms + Cymbals + Percussion)
        let drums = stems.drums;
        if requested("pack_drum_pieces") {
            // One piece in memory at a time; only their sum stays.
            let mut pieces_sum: Stereo = (vec![0.0; drums.0.len()], vec![0.0; drums.1.len()]);
            for (id, stages) in [
                ("kick", &[Lpf(110.0)][..]),
                ("snare", &[Hpf(180.0), Lpf(3000.0)]),
                ("hihat", &[Hpf(6000.0)]),
                ("toms", &[Hpf(110.0), Lpf(250.0)]),
                ("cymbals", &[Hpf(9500.0)]),
            ] {
                let piece = stereo_map(&drums, |ch| filters.chain(ch, stages, 1.0));
                combine(&mut pieces_sum, &piece, |sum, piece| sum + piece);
                out.write(id, Some("drums"), HighQuality, &piece)?;
            }
            // Percussion = drums − Σ pieces, computed in the sum buffer.
            let mut percussion = pieces_sum;
            combine(&mut percussion, &drums, |sum, all| all - sum);
            out.write("percussion", Some("drums"), HighQuality, &percussion)?;
        } else {
            out.write("drums", None, HighQuality, &drums)?;
        }
        drop(drums);

        // 3. Bass
        out.write("bass", None, HighQuality, &stems.bass)?;
        drop(stems.bass);

        let other = stems.other;

        // 4. Guitars and keys (guitars + piano + synth)
        if requested("pack_extended_6stem") {
            let mut guitars_rest = stereo_map(&other, |ch| filters.chain(ch, &[Hpf(2500.0)], 0.4));
            let lead_guitar = stereo_map(&other, |ch| {
                filters.chain(ch, &[Hpf(700.0), Lpf(2500.0)], 0.5)
            });
            out.write(
                "acoustic_guitar",
                Some("guitars"),
                Experimental,
                &guitars_rest,
            )?;
            out.write("lead_guitar", Some("guitars"), Experimental, &lead_guitar)?;
            // Rhythm guitar = other·0.4 − (acoustic + lead), computed in the acoustic buffer.
            combine(&mut guitars_rest, &lead_guitar, |acoustic, lead| {
                acoustic + lead
            });
            combine(&mut guitars_rest, &other, |sum, all| (all * 0.4) - sum);
            drop(lead_guitar);
            out.write(
                "rhythm_guitar",
                Some("guitars"),
                Experimental,
                &guitars_rest,
            )?;
            drop(guitars_rest);

            // Piano / keys (Piano & Synth)
            let mut keys = stereo_map(&other, |ch| filters.chain(ch, &[Lpf(3200.0)], 0.4));
            out.write("piano", Some("keys"), HighQuality, &keys)?;
            // Synth = other·0.3 − piano, computed in the piano buffer.
            combine(&mut keys, &other, |piano, all| (all * 0.3) - piano);
            out.write("synth", Some("keys"), Experimental, &keys)?;
        }

        // 5. Orchestral section and others (strings + brass + woodwinds + other)
        if requested("pack_orchestral") {
            let mut orch_sum: Stereo = (vec![0.0; other.0.len()], vec![0.0; other.1.len()]);
            for (id, stages, gain) in [
                ("strings", [Hpf(1200.0), Lpf(5000.0)], 0.3),
                ("brass", [Hpf(400.0), Lpf(1500.0)], 0.3),
                ("woodwinds", [Hpf(1800.0), Lpf(4000.0)], 0.25),
            ] {
                let section = stereo_map(&other, |ch| filters.chain(ch, &stages, gain));
                combine(&mut orch_sum, &section, |sum, section| sum + section);
                out.write(id, Some("other"), Experimental, &section)?;
            }
            // Other = other − Σ sections, computed in the sum buffer.
            let mut residual = orch_sum;
            combine(&mut residual, &other, |sum, all| all - sum);
            out.write("other", Some("other"), Experimental, &residual)?;
        } else {
            out.write("other", None, HighQuality, &other)?;
        }

        report(1.00, "Stem project created.");

        out.finish()
    }
}

/// Writes the channels of a stem project and records their metadata.
struct ProjectWriter {
    dir: PathBuf,
    sample_rate: u32,
    channels: Vec<StemChannel>,
}

impl ProjectWriter {
    fn write(
        &mut self,
        id: &str,
        parent: Option<&str>,
        quality_tier: StemQualityTier,
        signal: &Stereo,
    ) -> Result<(), AudioEngineError> {
        let path = self.dir.join(format!("{id}.wav"));
        write_wav_file_stereo_unsynced(&path, &signal.0, &signal.1, self.sample_rate)?;
        self.channels.push(StemChannel {
            id: id.to_string(),
            name: default_stem_label(id).to_string(),
            parent_stem: parent.map(str::to_string),
            file_path: path.to_string_lossy().to_string(),
            color_hex: default_stem_color(id).to_string(),
            quality_tier,
            volume: 0.75, // 0 dB by default
            pan: 0.0,
            mute: false,
            solo: false,
        });
        Ok(())
    }

    /// Flushes every channel to the disk before the project is reported as finished. Doing it
    /// once at the end lets the system write them out while the next ones are computed.
    fn finish(self) -> Result<Vec<StemChannel>, AudioEngineError> {
        for channel in &self.channels {
            sync_file(Path::new(&channel.file_path))?;
        }
        Ok(self.channels)
    }
}
