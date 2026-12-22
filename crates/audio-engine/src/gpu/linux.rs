//! Linux hardware (GPU) acceleration detection.

use std::path::Path;

pub(super) fn detect_acceleration_provider() -> (bool, String) {
    // 1. Check for AMD ROCm / HIP (CachyOS / Arch)
    if Path::new("/dev/kfd").exists() {
        return (true, "ROCm (AMD ROCm / HIP Acceleration)".to_string());
    }

    // 2. Check for NVIDIA CUDA
    if Path::new("/proc/driver/nvidia/version").exists() || Path::new("/dev/nvidia0").exists() {
        return (true, "CUDA (NVIDIA TensorRT / CUDA)".to_string());
    }

    // 3. Check for Vulkan / Direct Rendering
    if Path::new("/dev/dri/renderD128").exists() {
        return (true, "Vulkan / Direct Rendering (DRI)".to_string());
    }

    (
        false,
        "CPU (High-Performance Multi-threaded AVX2/AVX-512)".to_string(),
    )
}
