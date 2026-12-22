use std::path::{Path, PathBuf};

fn vcpkg_triplet() -> String {
    std::env::var("VCPKGRS_TRIPLET")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "x64-windows".to_string())
}

fn candidate_prefixes(triplet: &str) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(explicit) = std::env::var("SOUNDTOUCH_DIR") {
        if !explicit.trim().is_empty() {
            dirs.push(PathBuf::from(explicit));
        }
    }
    if let Ok(installed) = std::env::var("VCPKG_INSTALLED_DIR") {
        if !installed.trim().is_empty() {
            dirs.push(PathBuf::from(installed).join(triplet));
        }
    }
    if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
        if let Some(workspace_root) = Path::new(&manifest_dir).ancestors().nth(2) {
            dirs.push(workspace_root.join("vcpkg_installed").join(triplet));
        }
    }
    if let Ok(vcpkg_root) = std::env::var("VCPKG_ROOT") {
        if !vcpkg_root.trim().is_empty() {
            dirs.push(PathBuf::from(vcpkg_root).join("installed").join(triplet));
        }
    }
    dirs
}

fn configure_windows(build: &mut cc::Build) {
    for var in [
        "SOUNDTOUCH_DIR",
        "VCPKG_INSTALLED_DIR",
        "VCPKG_ROOT",
        "VCPKGRS_TRIPLET",
    ] {
        println!("cargo:rerun-if-env-changed={var}");
    }

    build.flag_if_supported("/EHsc");

    let triplet = vcpkg_triplet();
    let is_static = triplet.contains("static");

    for prefix in candidate_prefixes(&triplet) {
        let include_dir = prefix.join("include");
        let lib_dir = prefix.join("lib");
        if !lib_dir.is_dir() && !include_dir.is_dir() {
            continue;
        }
        if include_dir.is_dir() {
            build.include(&include_dir);
            let nested = include_dir.join("soundtouch");
            if nested.is_dir() {
                build.include(nested);
            }
        }
        if lib_dir.is_dir() {
            println!("cargo:rustc-link-search=native={}", lib_dir.display());
            let stem = ["SoundTouch", "SoundTouchDLL", "soundtouch"]
                .into_iter()
                .find(|name| lib_dir.join(format!("{name}.lib")).is_file())
                .unwrap_or("SoundTouch");
            if is_static {
                println!("cargo:rustc-link-lib=static={stem}");
            } else {
                println!("cargo:rustc-link-lib={stem}");
            }
            return;
        }
    }

    println!("cargo:rustc-link-lib=SoundTouch");
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=src/c_bridge.h");
    println!("cargo:rerun-if-changed=src/c_bridge.cpp");

    let mut build = cc::Build::new();
    build.cpp(true);
    build.std("c++17");
    build.file("src/c_bridge.cpp");

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        configure_windows(&mut build);
    } else if let Ok(lib) = pkg_config::Config::new().probe("soundtouch") {
        for include in lib.include_paths {
            build.include(include);
        }
    } else {
        build.include("/usr/include/soundtouch");
        println!("cargo:rustc-link-lib=SoundTouch");
    }

    build.compile("soundtouch_c_bridge");
}
