#if __has_include(<soundtouch/SoundTouch.h>)
#include <soundtouch/SoundTouch.h>
#else
#include <SoundTouch.h>
#endif

#include "c_bridge.h"
#include <new>

using soundtouch::SoundTouch;

/// Runs `action` on the instance and returns 0. No exception may cross into Rust: -1 means
/// that there is no instance, -2 that the library threw.
template <typename Action>
static int with_instance(SoundTouchHandle handle, Action action) {
    if (!handle) return -1;
    try {
        action(*static_cast<SoundTouch*>(handle));
        return 0;
    } catch (...) {
        return -2;
    }
}

extern "C" {

SoundTouchHandle soundtouch_create(void) {
    try {
        return new (std::nothrow) SoundTouch();
    } catch (...) {
        return nullptr;
    }
}

void soundtouch_destroy(SoundTouchHandle handle) {
    with_instance(handle, [](SoundTouch& st) { delete &st; });
}

int soundtouch_set_sample_rate(SoundTouchHandle handle, unsigned int sample_rate) {
    return with_instance(handle, [=](SoundTouch& st) { st.setSampleRate(sample_rate); });
}

int soundtouch_set_channels(SoundTouchHandle handle, unsigned int channels) {
    return with_instance(handle, [=](SoundTouch& st) { st.setChannels(channels); });
}

int soundtouch_set_rate(SoundTouchHandle handle, double rate) {
    return with_instance(handle, [=](SoundTouch& st) { st.setRate(rate); });
}

int soundtouch_set_tempo(SoundTouchHandle handle, double tempo) {
    return with_instance(handle, [=](SoundTouch& st) { st.setTempo(tempo); });
}

int soundtouch_set_pitch(SoundTouchHandle handle, double pitch) {
    return with_instance(handle, [=](SoundTouch& st) { st.setPitch(pitch); });
}

int soundtouch_put_samples(SoundTouchHandle handle, const float* samples, unsigned int num_frames) {
    return with_instance(handle, [=](SoundTouch& st) { st.putSamples(samples, num_frames); });
}

unsigned int soundtouch_receive_samples(SoundTouchHandle handle, float* output, unsigned int max_frames) {
    unsigned int received = 0;
    with_instance(handle, [&](SoundTouch& st) { received = st.receiveSamples(output, max_frames); });
    return received;
}

int soundtouch_flush(SoundTouchHandle handle) {
    return with_instance(handle, [](SoundTouch& st) { st.flush(); });
}

int soundtouch_clear(SoundTouchHandle handle) {
    return with_instance(handle, [](SoundTouch& st) { st.clear(); });
}

int soundtouch_set_setting(SoundTouchHandle handle, int setting_id, int value) {
    return with_instance(handle, [=](SoundTouch& st) { st.setSetting(setting_id, value); });
}

int soundtouch_get_setting(SoundTouchHandle handle, int setting_id) {
    int value = -1;
    with_instance(handle, [&](SoundTouch& st) { value = st.getSetting(setting_id); });
    return value;
}

}
