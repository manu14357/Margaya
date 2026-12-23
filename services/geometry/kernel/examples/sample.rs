//! Writes the test files: `cargo run --features samples --example sample -- <folder>`.

use std::path::PathBuf;

const SAMPLES: [(&str, &str); 9] = [
    ("bracket", "step"),
    ("bracket-inch", "step"),
    ("dimensioned", "step"),
    ("overlap", "step"),
    ("sieve", "step"),
    ("bodies", "step"),
    ("many", "step"),
    ("iges", "igs"),
    ("brep", "brep"),
];

fn main() {
    let folder = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| ".".into()));
    for (name, extension) in SAMPLES {
        let path = folder.join(format!("{name}.{extension}"));
        margaya_geometry_kernel::write_sample(name, &path).expect(name);
        println!("{}", path.display());
    }
}
