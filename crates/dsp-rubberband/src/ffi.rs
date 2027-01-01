//! FFI to the Rubber Band library (C ABI from rubberband-c.h).

use std::os::raw::{c_double, c_float, c_int, c_uint, c_void};

pub type RubberBandState = *mut c_void;

pub const RUBBERBAND_OPTION_PROCESS_REALTIME: c_int = 0x00000001;
pub const RUBBERBAND_OPTION_ENGINE_FASTER: c_int = 0x00000000;
pub const RUBBERBAND_OPTION_ENGINE_FINER: c_int = 0x20000000;
pub const RUBBERBAND_OPTION_PITCH_HIGH_QUALITY: c_int = 0x02000000;
pub const RUBBERBAND_OPTION_PITCH_HIGH_CONSISTENCY: c_int = 0x04000000;
pub const RUBBERBAND_OPTION_CHANNELS_TOGETHER: c_int = 0x10000000;
pub const RUBBERBAND_OPTION_TRANSIENTS_CRISP: c_int = 0x00000000;
pub const RUBBERBAND_OPTION_DETECTOR_COMPOUND: c_int = 0x00000000;
pub const RUBBERBAND_OPTION_WINDOW_STANDARD: c_int = 0x00000000;

unsafe extern "C" {
    pub fn rubberband_new(
        sample_rate: c_uint,
        channels: c_uint,
        options: c_int,
        initial_time_ratio: c_double,
        initial_pitch_scale: c_double,
    ) -> RubberBandState;

    pub fn rubberband_delete(state: RubberBandState);
    pub fn rubberband_reset(state: RubberBandState);
    /// 2 for the faster engine, 3 for the finer one. Needs Rubber Band 3.0.
    pub fn rubberband_get_engine_version(state: RubberBandState) -> c_int;

    pub fn rubberband_set_time_ratio(state: RubberBandState, ratio: c_double);
    pub fn rubberband_set_pitch_scale(state: RubberBandState, scale: c_double);

    pub fn rubberband_get_latency(state: RubberBandState) -> c_uint;

    pub fn rubberband_process(
        state: RubberBandState,
        input: *const *const c_float,
        samples: c_uint,
        final_: c_int,
    );

    pub fn rubberband_available(state: RubberBandState) -> c_int;

    pub fn rubberband_retrieve(
        state: RubberBandState,
        output: *const *mut c_float,
        samples: c_uint,
    ) -> c_uint;

    pub fn rubberband_set_max_process_size(state: RubberBandState, samples: c_uint);
}
