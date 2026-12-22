//! Windows hardware (GPU) acceleration detection via CUDA and DXGI.

use windows::core::w;
use windows::Win32::Foundation::FreeLibrary;
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
};
use windows::Win32::System::LibraryLoader::LoadLibraryW;

pub(super) fn detect_acceleration_provider() -> (bool, String) {
    // 1. Check for NVIDIA CUDA driver DLL.
    // SAFETY: loading and immediately freeing `nvcuda.dll` only probes driver presence.
    if let Ok(module) = unsafe { LoadLibraryW(w!("nvcuda.dll")) } {
        if !module.is_invalid() {
            unsafe {
                let _ = FreeLibrary(module);
            }
            return (true, "CUDA (NVIDIA TensorRT / CUDA)".to_string());
        }
    }

    // 2. Enumerate DXGI adapters for a non-software GPU (DirectML / Direct3D 12).
    // SAFETY: standard DXGI factory creation and adapter enumeration with no aliasing.
    if let Ok(factory) = unsafe { CreateDXGIFactory1::<IDXGIFactory1>() } {
        let mut idx = 0u32;
        while let Ok(adapter) = unsafe { factory.EnumAdapters1(idx) } {
            idx += 1;
            if let Ok(desc) = unsafe { adapter.GetDesc1() } {
                let is_software = (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0;
                if !is_software {
                    let end = desc
                        .Description
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(desc.Description.len());
                    let name = String::from_utf16_lossy(&desc.Description[..end]);
                    return (true, format!("DirectML / DXGI ({name})"));
                }
            }
        }
    }

    (
        false,
        "CPU (High-Performance Multi-threaded AVX2/AVX-512)".to_string(),
    )
}
