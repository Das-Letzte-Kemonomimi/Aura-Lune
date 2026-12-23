//! The "DR" value: how far the peaks stand above the loudest fifth of the track.

/// Length of one block in seconds.
const BLOCK_SECS: u32 = 3;
/// Share of the loudest blocks that count.
const LOUDEST_SHARE: f64 = 0.2;

#[derive(Clone, Copy, Default)]
struct Block {
    peak: f64,
    /// Twice the mean square, so a full-scale sine reads 0 dB.
    power: f64,
}

#[derive(Clone, Default)]
struct ChannelBlocks {
    peak: f32,
    sum_sq: f64,
    blocks: Vec<Block>,
}

impl ChannelBlocks {
    fn close(&mut self, frames: usize) {
        self.blocks.push(Block {
            peak: f64::from(self.peak),
            power: 2.0 * self.sum_sq / frames as f64,
        });
        self.peak = 0.0;
        self.sum_sq = 0.0;
    }

    fn range(mut self) -> Option<f64> {
        let mut peaks: Vec<f64> = self.blocks.iter().map(|b| b.peak).collect();
        peaks.sort_by(|a, b| b.total_cmp(a));
        // One stray peak must not decide the value, so the second highest counts.
        let peak = *peaks.get(1).or(peaks.first())?;
        self.blocks.sort_by(|a, b| b.power.total_cmp(&a.power));
        let count = ((self.blocks.len() as f64 * LOUDEST_SHARE) as usize).max(1);
        let power = self.blocks[..count].iter().map(|b| b.power).sum::<f64>() / count as f64;
        let range = 20.0 * (peak / power.sqrt()).log10();
        range.is_finite().then_some(range)
    }
}

pub(super) struct DynamicRangeMeter {
    block_frames: usize,
    filled: usize,
    channels: Vec<ChannelBlocks>,
}

impl DynamicRangeMeter {
    pub(super) fn new(rate: u32, channels: usize) -> Self {
        Self {
            block_frames: (rate * BLOCK_SECS) as usize,
            filled: 0,
            channels: vec![ChannelBlocks::default(); channels],
        }
    }

    pub(super) fn push(&mut self, samples: &[f32]) {
        for frame in samples.chunks_exact(self.channels.len()) {
            for (channel, &sample) in self.channels.iter_mut().zip(frame) {
                channel.peak = channel.peak.max(sample.abs());
                channel.sum_sq += f64::from(sample) * f64::from(sample);
            }
            self.filled += 1;
            if self.filled == self.block_frames {
                self.close_block();
            }
        }
    }

    fn close_block(&mut self) {
        for channel in &mut self.channels {
            channel.close(self.filled);
        }
        self.filled = 0;
    }

    /// The range of every channel; `None` for a silent one.
    pub(super) fn finish(mut self) -> Vec<Option<f64>> {
        // A short rest at the end would weigh as much as a full block, unless it is all there is.
        if self.filled > 0 && self.channels.iter().all(|ch| ch.blocks.is_empty()) {
            self.close_block();
        }
        self.channels
            .into_iter()
            .map(ChannelBlocks::range)
            .collect()
    }
}
