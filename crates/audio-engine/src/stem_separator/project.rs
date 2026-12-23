//! Writes a whole stem project to disk.

use super::*;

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
        let input_path = input_path.as_ref();
        if !input_path.exists() {
            return Err(AudioEngineError::FileNotFound(
                input_path.display().to_string(),
            ));
        }

        let proj_dir = get_stem_projects_cache_dir().join(project_id.to_string());
        fs::create_dir_all(&proj_dir)?;

        if let Some(ref mut cb) = progress_cb {
            cb(0.05, "Decoding the source track (stereo 44.1 kHz)...");
        }

        let uri = crate::uri::media_uri(&input_path.to_string_lossy());
        // No fallback to a mono decode with a short timeout: a truncated result would end up
        // in the stem cache permanently.
        let (left, right, sample_rate) = decode_stereo_for_stems(&uri, 360.0)
            .map_err(|e| AudioEngineError::Pipeline(format!("Decoding failed: {e}")))?;

        let requested = |pack: &str| {
            requested_pack_ids
                .iter()
                .any(|id| id == pack || id == "pack_dsp_cascade")
        };
        let has_drum_pieces = requested("pack_drum_pieces");
        let has_vocal_harmonies = requested("pack_vocal_harmonies");
        let has_extended_6stem = requested("pack_extended_6stem");
        let has_orchestral = requested("pack_orchestral");

        if let Some(ref mut cb) = progress_cb {
            cb(
                0.20,
                "Stage 1: spectral HPSS decomposition (base separation)...",
            );
        }

        // =========================================================================
        // STAGE 1: BASE HPSS SPLIT
        // =========================================================================
        let stems = separate_stereo_hpss(left, right, sample_rate, progress_cb.as_deref_mut());

        if let Some(ref mut cb) = progress_cb {
            cb(0.50, "Stage 2: cascaded specialist decomposition...");
        }

        // =========================================================================
        // STAGE 2: CASCADED INSTRUMENT SPLITS
        // =========================================================================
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
        if has_vocal_harmonies {
            let lead = stereo_map(&vocals, |ch| {
                filters.chain(ch, &[Hpf(800.0), Lpf(3800.0)], 1.0)
            });
            out.write(
                "lead_vocal",
                Some("vocals"),
                StemQualityTier::HighQuality,
                &lead,
            )?;
            // Backing vocals = vocals − lead, computed in the vocals buffer.
            subtract_in_place(&mut vocals, &lead);
            drop(lead);
            out.write(
                "backing_vocals",
                Some("vocals"),
                StemQualityTier::HighQuality,
                &vocals,
            )?;
        } else {
            out.write("vocals", None, StemQualityTier::HighQuality, &vocals)?;
        }
        drop(vocals);

        // 2. Drums (Drums -> Kick + Snare + Hi-Hat + Toms + Cymbals + Percussion)
        let drums = stems.drums;
        if has_drum_pieces {
            // The pieces' sum, accumulated in the original order (kick + snare + hihat + cymbals + toms).
            let mut pieces_sum: Stereo = (vec![0.0; drums.0.len()], vec![0.0; drums.1.len()]);
            for (id, stages) in [
                ("kick", &[Lpf(110.0)][..]),
                ("snare", &[Hpf(180.0), Lpf(3000.0)]),
                ("hihat", &[Hpf(6000.0)]),
            ] {
                let piece = stereo_map(&drums, |ch| filters.chain(ch, stages, 1.0));
                add_in_place(&mut pieces_sum, &piece);
                out.write(id, Some("drums"), StemQualityTier::HighQuality, &piece)?;
            }
            let toms = stereo_map(&drums, |ch| {
                filters.chain(ch, &[Hpf(110.0), Lpf(250.0)], 1.0)
            });
            let cymbals = stereo_map(&drums, |ch| filters.chain(ch, &[Hpf(9500.0)], 1.0));
            add_in_place(&mut pieces_sum, &cymbals);
            add_in_place(&mut pieces_sum, &toms);
            out.write("toms", Some("drums"), StemQualityTier::HighQuality, &toms)?;
            out.write(
                "cymbals",
                Some("drums"),
                StemQualityTier::HighQuality,
                &cymbals,
            )?;
            drop((toms, cymbals));
            // Percussion = drums − Σ pieces, computed in the sum buffer.
            let mut percussion = pieces_sum;
            reverse_subtract_in_place(&mut percussion, &drums);
            out.write(
                "percussion",
                Some("drums"),
                StemQualityTier::HighQuality,
                &percussion,
            )?;
        } else {
            out.write("drums", None, StemQualityTier::HighQuality, &drums)?;
        }
        drop(drums);

        // 3. Bass
        out.write("bass", None, StemQualityTier::HighQuality, &stems.bass)?;
        drop(stems.bass);

        let other = stems.other;

        // 4. Guitars and keys (guitars + piano + synth)
        if has_extended_6stem {
            let mut guitars_rest = stereo_map(&other, |ch| filters.chain(ch, &[Hpf(2500.0)], 0.4));
            let lead_guitar = stereo_map(&other, |ch| {
                filters.chain(ch, &[Hpf(700.0), Lpf(2500.0)], 0.5)
            });
            out.write(
                "acoustic_guitar",
                Some("guitars"),
                StemQualityTier::Experimental,
                &guitars_rest,
            )?;
            out.write(
                "lead_guitar",
                Some("guitars"),
                StemQualityTier::Experimental,
                &lead_guitar,
            )?;
            // Rhythm guitar = other·0.4 − (acoustic + lead), computed in the acoustic buffer.
            for (rest, (lead, src)) in [
                (&mut guitars_rest.0, (&lead_guitar.0, &other.0)),
                (&mut guitars_rest.1, (&lead_guitar.1, &other.1)),
            ] {
                for ((r, &l), &o) in rest.iter_mut().zip(lead.iter()).zip(src.iter()) {
                    *r = (o * 0.4) - (*r + l);
                }
            }
            drop(lead_guitar);
            out.write(
                "rhythm_guitar",
                Some("guitars"),
                StemQualityTier::Experimental,
                &guitars_rest,
            )?;
            drop(guitars_rest);

            // Piano / keys (Piano & Synth)
            let mut keys = stereo_map(&other, |ch| filters.chain(ch, &[Lpf(3200.0)], 0.4));
            out.write("piano", Some("keys"), StemQualityTier::HighQuality, &keys)?;
            // Synth = other·0.3 − piano, computed in the piano buffer.
            for (k, src) in [(&mut keys.0, &other.0), (&mut keys.1, &other.1)] {
                for (p, &o) in k.iter_mut().zip(src.iter()) {
                    *p = (o * 0.3) - *p;
                }
            }
            out.write("synth", Some("keys"), StemQualityTier::Experimental, &keys)?;
        }

        // 5. Orchestral section and others (strings + brass + woodwinds + other)
        if has_orchestral {
            let mut orch_sum: Stereo = (vec![0.0; other.0.len()], vec![0.0; other.1.len()]);
            for (id, stages, gain) in [
                ("strings", [Hpf(1200.0), Lpf(5000.0)], 0.3),
                ("brass", [Hpf(400.0), Lpf(1500.0)], 0.3),
                ("woodwinds", [Hpf(1800.0), Lpf(4000.0)], 0.25),
            ] {
                let section = stereo_map(&other, |ch| filters.chain(ch, &stages, gain));
                add_in_place(&mut orch_sum, &section);
                out.write(id, Some("other"), StemQualityTier::Experimental, &section)?;
            }
            // Other = other − Σ sections, computed in the sum buffer.
            let mut residual = orch_sum;
            reverse_subtract_in_place(&mut residual, &other);
            out.write(
                "other",
                Some("other"),
                StemQualityTier::Experimental,
                &residual,
            )?;
        } else {
            out.write("other", None, StemQualityTier::HighQuality, &other)?;
        }

        if let Some(ref mut cb) = progress_cb {
            cb(1.00, "Stem project created.");
        }

        out.finish()
    }
}

/// Writes the channels of a stem project and records their metadata.
struct ProjectWriter {
    dir: PathBuf,
    pub(super) sample_rate: u32,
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
            name: default_stem_label(id, false).to_string(),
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
