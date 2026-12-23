use std::env;
use std::path::PathBuf;

/// The OpenCASCADE libraries this bridge calls. They, and FCL, come from the
/// distribution and are linked dynamically, so each can be replaced.
const KERNEL: &[&str] = &[
    "TKDESTEP",
    "TKDEIGES",
    "TKXSBase",
    "TKXCAF",
    "TKLCAF",
    "TKCAF",
    "TKCDF",
    "TKMesh",
    "TKTopAlgo",
    "TKBRep",
    "TKGeomAlgo",
    "TKGeomBase",
    "TKG3d",
    "TKG2d",
    "TKMath",
    "TKernel",
];
/// Only to make the test files.
const SAMPLES: &[&str] = &["TKPrim", "TKBO", "TKBool", "TKFillet", "TKShHealing"];

fn main() {
    let samples = env::var_os("CARGO_FEATURE_SAMPLES").is_some();
    let include =
        env::var("OCCT_INCLUDE_DIR").unwrap_or_else(|_| "/usr/include/opencascade".into());
    let mut build = cxx_build::bridge("src/lib.rs");
    build
        .file("cpp/model.cpp")
        .file("cpp/collide.cpp")
        .std("c++17")
        // As system headers: their warnings are not ours to fix.
        .flag(format!("-isystem{include}"))
        .flag("-isystem/usr/include/eigen3")
        .warnings(true);
    if samples {
        build
            .file("cpp/samples.cpp")
            .define("MARGAYA_SAMPLES", None);
    }
    build.compile("margaya_geometry_bridge");

    if let Ok(folder) = env::var("OCCT_LIB_DIR") {
        println!(
            "cargo::rustc-link-search=native={}",
            PathBuf::from(folder).display()
        );
    }
    for library in KERNEL {
        println!("cargo::rustc-link-lib=dylib={library}");
    }
    if samples {
        for library in SAMPLES {
            println!("cargo::rustc-link-lib=dylib={library}");
        }
    }
    println!("cargo::rustc-link-lib=dylib=fcl");
    println!("cargo::rerun-if-changed=cpp");
    println!("cargo::rerun-if-changed=src/lib.rs");
    println!("cargo::rerun-if-env-changed=OCCT_INCLUDE_DIR");
    println!("cargo::rerun-if-env-changed=OCCT_LIB_DIR");
}
