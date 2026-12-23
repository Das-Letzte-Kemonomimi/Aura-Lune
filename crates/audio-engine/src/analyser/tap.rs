//! Copies the audio of a pad to the analyser thread without ever making the streaming thread wait.

use super::history::SampleHistory;
use gst::prelude::*;
use gstreamer as gst;
use rtrb::{Consumer, Producer, RingBuffer};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Samples in flight: 1.4 s of stereo at 192 kHz, enough for the burst that fills the output
/// buffer after a start or a seek.
const SAMPLE_CAPACITY: usize = 1 << 19;
const BLOCK_CAPACITY: usize = 4096;

/// Describes the next `frames` stereo frames in the sample ring.
struct Block {
    /// Stream time of the first frame.
    time: gst::ClockTime,
    frames: usize,
    sample_rate: u32,
}

/// The streaming thread's side.
struct Writer {
    samples: Producer<f32>,
    blocks: Producer<Block>,
    segment: Option<gst::FormattedSegment<gst::ClockTime>>,
    sample_rate: u32,
    channels: usize,
}

impl Writer {
    fn on_event(&mut self, event: &gst::EventRef) {
        match event.view() {
            gst::EventView::Caps(caps) => {
                let field = |name| {
                    let caps = caps.caps().structure(0)?;
                    caps.get::<i32>(name).ok()
                };
                self.sample_rate = field("rate").map_or(0, |rate| rate.max(0) as u32);
                self.channels = field("channels").map_or(0, |count| count.max(0) as usize);
            }
            gst::EventView::Segment(segment) => {
                self.segment = segment.segment().downcast_ref().cloned();
            }
            _ => {}
        }
    }

    /// Drops the buffer when the reader is behind; the history then starts a new run.
    fn on_buffer(&mut self, buffer: &gst::BufferRef) {
        let time = self
            .segment
            .as_ref()
            .zip(buffer.pts())
            .and_then(|(segment, pts)| segment.to_stream_time(pts));
        let (Some(time), Ok(map)) = (time, buffer.map_readable()) else {
            return;
        };
        let Some(samples) = crate::rt::f32_samples(map.as_slice()) else {
            return;
        };
        if self.sample_rate == 0 || self.channels == 0 {
            return;
        }
        let frames = samples.len() / self.channels;
        // Both or neither: samples without their block would shift everything after them.
        if frames == 0 || self.blocks.slots() == 0 {
            return;
        }
        let Ok(chunk) = self.samples.write_chunk_uninit(frames * 2) else {
            return;
        };
        let right = usize::from(self.channels > 1);
        chunk.fill_from_iter(
            samples
                .chunks_exact(self.channels)
                .flat_map(|frame| [frame[0], frame[right]]),
        );
        let _ = self.blocks.push(Block {
            time,
            frames,
            sample_rate: self.sample_rate,
        });
    }
}

/// The analyser thread's side.
pub(super) struct Reader {
    samples: Consumer<f32>,
    blocks: Consumer<Block>,
}

impl Reader {
    /// Moves everything received so far into `history`.
    pub(super) fn drain_into(&mut self, history: &mut SampleHistory) {
        while let Ok(block) = self.blocks.pop() {
            let Ok(chunk) = self.samples.read_chunk(block.frames * 2) else {
                return;
            };
            let (first, second) = chunk.as_slices();
            // The ring has an even size and only whole frames go in, so neither part splits one.
            let mut frames = first
                .as_chunks::<2>()
                .0
                .iter()
                .chain(second.as_chunks::<2>().0)
                .copied();
            let time = block.time.nseconds() as f64 / 1e9;
            history.push(
                time,
                block.sample_rate,
                (0..block.frames).map(|_| frames.next().unwrap_or_default()),
            );
            chunk.commit_all();
        }
    }
}

/// Copies what passes `pad` while `enabled`. More than two channels show the first two.
pub(super) fn install(pad: &gst::Pad, enabled: Arc<AtomicBool>) -> Reader {
    let (samples_in, samples_out) = RingBuffer::new(SAMPLE_CAPACITY);
    let (blocks_in, blocks_out) = RingBuffer::new(BLOCK_CAPACITY);
    // Only the pad's streaming thread takes this lock (caps, segments and buffers are
    // serialized), so `try_lock` never fails; a probe closure just cannot own mutable state.
    let writer = Mutex::new(Writer {
        samples: samples_in,
        blocks: blocks_in,
        segment: None,
        sample_rate: 0,
        channels: 0,
    });
    pad.add_probe(
        gst::PadProbeType::BUFFER | gst::PadProbeType::EVENT_DOWNSTREAM,
        move |_, info| {
            match &info.data {
                Some(gst::PadProbeData::Event(event)) if event.is_serialized() => {
                    if let Ok(mut writer) = writer.try_lock() {
                        writer.on_event(event);
                    }
                }
                Some(gst::PadProbeData::Buffer(buffer)) if enabled.load(Ordering::Relaxed) => {
                    if let Ok(mut writer) = writer.try_lock() {
                        writer.on_buffer(buffer);
                    }
                }
                _ => {}
            }
            gst::PadProbeReturn::Ok
        },
    );
    Reader {
        samples: samples_out,
        blocks: blocks_out,
    }
}
