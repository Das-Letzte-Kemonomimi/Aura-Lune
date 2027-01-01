//! Linux hardware (GPU) acceleration detection.

use std::path::Path;

pub(crate) fn detect_acceleration_provider() -> Option<String> {
    const PROVIDERS: [(&str, &str); 4] = [
        ("/dev/kfd", "ROCm (AMD ROCm / HIP Acceleration)"),
        (
            "/proc/driver/nvidia/version",
            "CUDA (NVIDIA TensorRT / CUDA)",
        ),
        ("/dev/nvidia0", "CUDA (NVIDIA TensorRT / CUDA)"),
        ("/dev/dri/renderD128", "Vulkan / Direct Rendering (DRI)"),
    ];
    let (_, name) = PROVIDERS
        .iter()
        .find(|(path, _)| Path::new(path).exists())?;
    Some(name.to_string())
}
