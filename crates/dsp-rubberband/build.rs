use std::path::{Path, PathBuf};

fn vcpkg_triplet() -> String {
    std::env::var("VCPKGRS_TRIPLET")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "x64-windows".to_string())
}

fn candidate_lib_dirs(triplet: &str) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(explicit) = std::env::var("RUBBERBAND_LIB_DIR") {
        if !explicit.trim().is_empty() {
            dirs.push(PathBuf::from(explicit));
        }
    }
    if let Ok(installed) = std::env::var("VCPKG_INSTALLED_DIR") {
        if !installed.trim().is_empty() {
            dirs.push(PathBuf::from(installed).join(triplet).join("lib"));
        }
    }
    if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
        if let Some(workspace_root) = Path::new(&manifest_dir).ancestors().nth(2) {
            dirs.push(
                workspace_root
                    .join("vcpkg_installed")
                    .join(triplet)
                    .join("lib"),
            );
        }
    }
    if let Ok(vcpkg_root) = std::env::var("VCPKG_ROOT") {
        if !vcpkg_root.trim().is_empty() {
            dirs.push(
                PathBuf::from(vcpkg_root)
                    .join("installed")
                    .join(triplet)
                    .join("lib"),
            );
        }
    }
    dirs
}

fn link_windows() {
    for var in [
        "RUBBERBAND_LIB_DIR",
        "VCPKG_INSTALLED_DIR",
        "VCPKG_ROOT",
        "VCPKGRS_TRIPLET",
    ] {
        println!("cargo:rerun-if-env-changed={var}");
    }

    let triplet = vcpkg_triplet();
    let is_static = triplet.contains("static");

    for lib_dir in candidate_lib_dirs(&triplet) {
        if !lib_dir.is_dir() {
            continue;
        }
        println!("cargo:rustc-link-search=native={}", lib_dir.display());
        for stem in [
            "rubberband",
            "rubberband-dll",
            "librubberband",
            "rubberband-static",
        ] {
            if lib_dir.join(format!("{stem}.lib")).is_file() {
                if is_static {
                    println!("cargo:rustc-link-lib=static={stem}");
                } else {
                    println!("cargo:rustc-link-lib={stem}");
                }
                return;
            }
        }
        if is_static {
            println!("cargo:rustc-link-lib=static=rubberband");
        } else {
            println!("cargo:rustc-link-lib=rubberband");
        }
        return;
    }

    println!("cargo:rustc-link-lib=rubberband");
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        link_windows();
        return;
    }

    if pkg_config::Config::new().probe("rubberband").is_err() {
        println!("cargo:rustc-link-lib=rubberband");
    }
}
