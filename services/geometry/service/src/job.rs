//! One job, in a process of its own. It finds the file in its working folder,
//! leaves the results there, and ends.

use crate::sandbox;
use margaya_geometry_core::contract::{Converted, Motion, Output, Task, Timings};
use margaya_geometry_core::error::{Code, Failure, Outcome};
use margaya_geometry_core::glb::write_glb;
use margaya_geometry_core::interference;
use margaya_geometry_core::limits::Limits;
use margaya_geometry_core::outline::{Bounds, Outline};
use margaya_geometry_core::pmi::{self, Raw};
use margaya_geometry_core::read_gltf::read_gltf;
use margaya_geometry_core::read_obj::read_obj;
use margaya_geometry_core::read_stl::read_stl;
use margaya_geometry_core::scene::{Scene, Warning, clean_name};
use margaya_geometry_core::sniff::Format;
use margaya_geometry_core::{picture, scene};
use margaya_geometry_kernel::{MeshCollider, Reading, boxed_warning, read_cad};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::ExitCode;
use std::time::{Duration, Instant};

pub const SOURCE: &str = "source";
pub const RESULT: &str = "result.json";
pub const MODEL: &str = "model.glb";
pub const PICTURE: &str = "thumbnail.png";
pub const FAILURE: &str = "failure.json";
/// The exit code of a job that wrote down why it failed.
pub const FAILED: u8 = 3;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub task: Task,
    pub format: Format,
    pub file_name: String,
    pub limits: Limits,
    /// Time left for this process.
    pub seconds: f64,
    pub download_ms: u64,
    pub threads: u32,
}

#[derive(Serialize, Deserialize)]
pub struct WrittenFailure {
    pub code: String,
    pub message: String,
}

pub fn main() -> ExitCode {
    if let Err(problem) = sandbox::enter() {
        eprintln!("The job's limits could not be set: {problem}");
        return ExitCode::FAILURE;
    }
    sandbox::watch_memory();
    let done = serde_json::from_reader(std::io::stdin().lock())
        .map_err(|_| Failure::new(Code::Internal, "The job could not be read."))
        .and_then(|job| run(&job));
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(failure) => {
            let written = WrittenFailure {
                code: failure.code.as_str().to_owned(),
                message: failure.message,
            };
            match save(FAILURE, &serde_json::to_vec(&written).unwrap_or_default()) {
                Ok(()) => ExitCode::from(FAILED),
                Err(_) => ExitCode::FAILURE,
            }
        }
    }
}

fn save(name: &str, bytes: &[u8]) -> Outcome<()> {
    std::fs::write(name, bytes).map_err(|_| {
        Failure::new(
            Code::OutputTooLarge,
            "The result does not fit in the work folder.",
        )
    })
}

struct Loaded {
    scene: Scene,
    pmi: Vec<Raw>,
    sag: f64,
    read_ms: u64,
    mesh_ms: u64,
}

fn load(job: &Job, how: Reading) -> Outcome<Loaded> {
    let start = Instant::now();
    // What a file without a name of its own is called.
    let stem = Path::new(&job.file_name)
        .file_stem()
        .map(|stem| stem.to_string_lossy());
    let name = clean_name(stem.as_deref().unwrap_or_default());
    let name = if name.is_empty() {
        "Model".to_owned()
    } else {
        name
    };
    let most = how.max_triangles as usize;
    let read = match job.format {
        Format::Step | Format::Iges | Format::Brep => {
            let read = read_cad(Path::new(SOURCE), job.format, &name, &how)?;
            return Ok(Loaded {
                scene: read.scene,
                pmi: read.pmi,
                sag: read.sag,
                read_ms: read.read_ms,
                mesh_ms: read.mesh_ms,
            });
        }
        Format::Stl => read_stl,
        Format::Obj => read_obj,
        Format::Gltf => read_gltf,
    };
    let bytes = std::fs::read(SOURCE)
        .map_err(|_| Failure::new(Code::Internal, "The work folder cannot be read."))?;
    let scene = read(&bytes, &name, most)?;
    let read_ms = start.elapsed().as_millis() as u64;
    Ok(Loaded {
        scene,
        pmi: Vec::new(),
        sag: 0.0,
        read_ms,
        mesh_ms: 0,
    })
}

fn run(job: &Job) -> Outcome<()> {
    let start = Instant::now();
    let after = |part: f64| start + Duration::from_secs_f64((job.seconds * part).max(0.0));
    let how = Reading {
        max_parts: job.limits.max_parts,
        max_triangles: job.limits.max_triangles,
        // The rest is for writing the results.
        seconds: job.seconds * 0.7,
        part_seconds: 60.0,
        sag: 0.5,
        angle: 0.35,
        threads: job.threads,
        pmi: false,
    };
    match &job.task {
        Task::Convert { outputs, density } => {
            let has = |output| outputs.contains(&output);
            let loaded = load(
                job,
                Reading {
                    pmi: has(Output::Pmi),
                    ..how
                },
            )?;
            convert(job, loaded, outputs, *density, start, after(0.85))
        }
        Task::Interference { pairs, motion } => {
            // Finer facets: here they are measured, not only looked at.
            let loaded = load(
                job,
                Reading {
                    sag: 0.05,
                    angle: 0.2,
                    ..how
                },
            )?;
            overlaps(job, &loaded, pairs.as_deref(), motion.as_ref(), after(0.9))
        }
    }
}

fn convert(
    job: &Job,
    loaded: Loaded,
    outputs: &[Output],
    density: Option<f64>,
    start: Instant,
    until: Instant,
) -> Outcome<()> {
    let Loaded {
        mut scene,
        pmi,
        read_ms,
        mesh_ms,
        ..
    } = loaded;
    let has = |output| outputs.contains(&output);
    let outline = Outline::of(&scene, job.limits.max_parts as usize)?;
    let writing = Instant::now();
    let mut warnings = std::mem::take(&mut scene.warnings);
    warnings.extend(boxed_warning(&scene, &outline));

    let mut triangles = scene
        .shapes
        .iter()
        .map(|shape| shape.mesh.triangles())
        .sum();
    if has(Output::Glb) {
        let model = write_glb(&scene, &outline, job.limits.max_glb_bytes)?;
        save(MODEL, &model.bytes)?;
        triangles = model.triangles;
        if model.simplified {
            warnings.push(Warning::new(
                "simplified",
                "The web model has less detail than the file, to stay small.",
            ));
        }
    }
    if has(Output::Thumbnail) {
        match picture::draw(&scene, &outline, until) {
            Ok(png) => save(PICTURE, &png)?,
            // Worth less than the rest of the answer.
            Err(failure) => warnings.push(Warning::new("thumbnail_failed", failure.message)),
        }
    }
    let mass = has(Output::Mass).then(|| {
        let (mass, open) = outline.mass(&scene, density);
        warnings.extend(open);
        mass
    });
    let part_count = scene
        .nodes
        .iter()
        .filter(|node| node.shape.is_some())
        .count();
    let result = Converted {
        format: job.format,
        unit: "mm",
        source_unit: scene.source_unit.clone(),
        bounds: Bounds::from(outline.bounds()),
        part_count,
        triangles,
        tree: has(Output::Tree).then(|| outline.tree(&scene)),
        pmi: has(Output::Pmi).then(|| pmi::items(&pmi, &scene, &outline)),
        mass,
        warnings,
        timings: Timings {
            download_ms: job.download_ms,
            read_ms,
            mesh_ms,
            write_ms: writing.elapsed().as_millis() as u64,
            total_ms: job.download_ms + start.elapsed().as_millis() as u64,
        },
    };
    save(RESULT, &to_json(&result)?)
}

fn overlaps(
    job: &Job,
    loaded: &Loaded,
    pairs: Option<&[(String, String)]>,
    motion: Option<&Motion>,
    until: Instant,
) -> Outcome<()> {
    let scene: &scene::Scene = &loaded.scene;
    let outline = Outline::of(scene, job.limits.max_parts as usize)?;
    let mut collider = MeshCollider::new(scene);
    let mut found = interference::check(
        scene,
        &outline,
        &mut collider,
        pairs,
        motion,
        loaded.sag,
        until,
    )?;
    found.warnings.extend(scene.warnings.iter().cloned());
    found.warnings.extend(boxed_warning(scene, &outline));
    save(RESULT, &to_json(&found)?)
}

fn to_json(value: &impl Serialize) -> Outcome<Vec<u8>> {
    serde_json::to_vec(value)
        .map_err(|_| Failure::new(Code::Internal, "The result could not be written."))
}
