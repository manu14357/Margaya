//! The bridge to OpenCASCADE, which reads and meshes CAD files, and to FCL,
//! which finds where two meshes cross. The C++ side only fills plain lists;
//! what they mean is decided in Rust.

use margaya_geometry_core::error::{Code, Failure, Outcome};
use margaya_geometry_core::interference::{Collider, Touch};
use margaya_geometry_core::math::{Box3, Mat4, length};
use margaya_geometry_core::mesh::box_mesh;
use margaya_geometry_core::outline::Outline;
use margaya_geometry_core::pmi::{Kind, Raw};
use margaya_geometry_core::scene::{Group, Mesh, Node, Rgba, Scene, Shape, Warning};
use margaya_geometry_core::sniff;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

#[cxx::bridge(namespace = "margaya")]
mod ffi {
    #[derive(Debug)]
    enum Format {
        Step,
        Iges,
        Brep,
    }

    #[derive(Debug)]
    enum PmiKind {
        Dimension,
        Tolerance,
        Datum,
        Note,
    }

    struct ReadOptions {
        max_parts: u64,
        max_triangles: u64,
        /// Time for reading and meshing together.
        seconds: f64,
        part_seconds: f64,
        /// How far a facet may lie from the real surface: millimetres and
        /// radians.
        sag: f64,
        angle: f64,
        threads: i32,
        pmi: bool,
    }

    struct RawNode {
        parent: i64,
        name: String,
        matrix: [f64; 16],
        has_colour: bool,
        colour: [f32; 4],
        shape: i64,
    }

    struct RawGroup {
        has_colour: bool,
        colour: [f32; 4],
        first: u64,
        count: u64,
    }

    struct RawShape {
        positions: Vec<f32>,
        normals: Vec<f32>,
        indices: Vec<u32>,
        groups: Vec<RawGroup>,
        lines: Vec<u32>,
        low: [f64; 3],
        high: [f64; 3],
        area: f64,
        volume: f64,
        has_volume: bool,
        centre: [f64; 3],
        signature: Vec<f64>,
        sag: f64,
        boxed: bool,
    }

    struct RawPmi {
        kind: PmiKind,
        kind_of: String,
        name: String,
        has_nominal: bool,
        nominal: f64,
        has_limits: bool,
        upper: f64,
        lower: f64,
        is_angle: bool,
        round_zone: bool,
        modifiers: Vec<String>,
        datums: Vec<String>,
        shapes: Vec<u64>,
        has_position: bool,
        position: [f64; 3],
    }

    struct RawModel {
        source_unit: String,
        nodes: Vec<RawNode>,
        shapes: Vec<RawShape>,
        pmi: Vec<RawPmi>,
        pmi_failed: bool,
        read_ms: u64,
        mesh_ms: u64,
    }

    struct Placing {
        mesh: usize,
        matrix: [f64; 16],
    }

    struct RawTouch {
        point: [f64; 3],
        a: u64,
        b: u64,
    }

    unsafe extern "C++" {
        include!("margaya-geometry-kernel/cpp/kernel.h");

        fn kernel_version() -> String;
        fn read_model(path: &str, format: Format, options: &ReadOptions) -> Result<RawModel>;

        type Collider;
        fn new_collider() -> UniquePtr<Collider>;
        fn add(self: Pin<&mut Collider>, positions: &[f32], indices: &[u32]) -> Result<()>;
        fn touches(self: &Collider, a: &Placing, b: &Placing, most: usize)
        -> Result<Vec<RawTouch>>;
    }

    #[cfg(feature = "samples")]
    unsafe extern "C++" {
        fn write_sample(name: &str, path: &str) -> Result<()>;
    }
}

/// OpenCASCADE keeps its settings and its tables in one place for the whole
/// program, so only one file is read or written at a time.
static KERNEL: Mutex<()> = Mutex::new(());

/// How to read one file.
#[derive(Debug, Clone)]
pub struct Reading {
    pub max_parts: u64,
    pub max_triangles: u64,
    pub seconds: f64,
    pub part_seconds: f64,
    pub sag: f64,
    pub angle: f64,
    pub threads: u32,
    pub pmi: bool,
}

pub struct Read {
    pub scene: Scene,
    pub pmi: Vec<Raw>,
    /// The largest distance between a facet and the real surface.
    pub sag: f64,
    pub read_ms: u64,
    pub mesh_ms: u64,
}

pub fn kernel_name() -> String {
    format!("OpenCASCADE {}", ffi::kernel_version())
}

fn failure(error: cxx::Exception) -> Failure {
    match error.what().split_once('|') {
        Some((code, message)) => Failure::new(Code::parse(code).unwrap_or(Code::Internal), message),
        None if error.what().contains("bad_alloc") => Failure::new(
            Code::MemoryLimit,
            "The model needs more memory than one job may use.",
        ),
        None => Failure::unreadable("The CAD kernel could not read this file."),
    }
}

/// Reads and meshes a STEP, IGES or BREP file. `name` is for files that give
/// their model no name.
pub fn read_cad(path: &Path, format: sniff::Format, name: &str, how: &Reading) -> Outcome<Read> {
    let format = match format {
        sniff::Format::Step => ffi::Format::Step,
        sniff::Format::Iges => ffi::Format::Iges,
        sniff::Format::Brep => ffi::Format::Brep,
        _ => {
            return Err(Failure::new(
                Code::Internal,
                "This format needs no CAD kernel.",
            ));
        }
    };
    let path = path
        .to_str()
        .ok_or_else(|| Failure::new(Code::Internal, "The work folder has an odd name."))?;
    let options = ffi::ReadOptions {
        max_parts: how.max_parts,
        max_triangles: how.max_triangles,
        seconds: how.seconds,
        part_seconds: how.part_seconds,
        sag: how.sag,
        angle: how.angle,
        threads: how.threads.max(1) as i32,
        pmi: how.pmi,
    };
    let raw = {
        let _one = KERNEL.lock();
        ffi::read_model(path, format, &options).map_err(failure)?
    };

    let mut scene = Scene {
        cad: true,
        source_unit: (!raw.source_unit.is_empty()).then(|| raw.source_unit.to_lowercase()),
        ..Scene::default()
    };
    let sag = raw.shapes.iter().map(|shape| shape.sag).fold(0.0, f64::max);
    scene.shapes = raw.shapes.into_iter().map(shape).collect();
    scene.nodes = raw
        .nodes
        .into_iter()
        .enumerate()
        .map(|(at, node)| Node {
            parent: usize::try_from(node.parent).ok(),
            name: if at == 0 && node.name.trim().is_empty() {
                name.to_owned()
            } else {
                node.name
            },
            local: Mat4(node.matrix),
            colour: node.has_colour.then_some(node.colour),
            shape: usize::try_from(node.shape).ok(),
        })
        .collect();
    if raw.pmi_failed {
        scene.warnings.push(Warning::new(
            "pmi_failed",
            "The dimensions and tolerances in the file could not be read.",
        ));
    }
    let pmi = raw.pmi.into_iter().map(pmi).collect();
    Ok(Read {
        scene,
        pmi,
        sag,
        read_ms: raw.read_ms,
        mesh_ms: raw.mesh_ms,
    })
}

/// The warning that names the parts shown as their box.
pub fn boxed_warning(scene: &Scene, outline: &Outline) -> Option<Warning> {
    let boxed: Vec<String> = scene
        .nodes
        .iter()
        .zip(&outline.nodes)
        .filter(|(node, _)| node.shape.is_some_and(|at| scene.shapes[at].boxed))
        .map(|(_, placed)| placed.id.clone())
        .collect();
    (!boxed.is_empty()).then(|| {
        Warning::new(
            "part_boxed",
            "Some parts could not be meshed and are shown as their box.",
        )
        .about(boxed)
    })
}

fn triples(flat: &[f32]) -> Vec<[f32; 3]> {
    flat.as_chunks::<3>()
        .0
        .iter()
        .map(|p| [p[0], p[1], p[2]])
        .collect()
}

fn colour(known: bool, rgba: Rgba) -> Option<Rgba> {
    known.then_some(rgba)
}

fn shape(raw: ffi::RawShape) -> Shape {
    let mesh = if raw.boxed {
        box_mesh(&Box3 {
            min: raw.low,
            max: raw.high,
        })
    } else {
        Mesh {
            positions: triples(&raw.positions),
            normals: triples(&raw.normals),
            indices: raw.indices,
            groups: raw
                .groups
                .iter()
                .map(|group| Group {
                    colour: colour(group.has_colour, group.colour),
                    first: group.first as usize,
                    count: group.count as usize,
                })
                .collect(),
            lines: raw.lines,
        }
    };
    Shape {
        mesh,
        area: raw.area,
        volume: raw.has_volume.then_some(raw.volume),
        centre: raw.centre,
        signature: raw.signature,
        boxed: raw.boxed,
    }
}

fn pmi(raw: ffi::RawPmi) -> Raw {
    Raw {
        kind: match raw.kind {
            ffi::PmiKind::Tolerance => Kind::Tolerance,
            ffi::PmiKind::Datum => Kind::Datum,
            ffi::PmiKind::Note => Kind::Note,
            _ => Kind::Dimension,
        },
        kind_of: raw.kind_of,
        name: raw.name,
        nominal: raw.has_nominal.then_some(raw.nominal),
        upper: raw.has_limits.then_some(raw.upper),
        lower: raw.has_limits.then_some(raw.lower),
        is_angle: raw.is_angle,
        round_zone: raw.round_zone,
        modifiers: raw.modifiers,
        datums: raw.datums,
        shapes: raw.shapes.into_iter().map(|at| at as usize).collect(),
        position: raw.has_position.then_some(raw.position),
    }
}

/// The collision library behind the interference check.
pub struct MeshCollider<'a> {
    scene: &'a Scene,
    inner: cxx::UniquePtr<ffi::Collider>,
    /// Meshes made so far. The library moves and turns but does not stretch,
    /// so a stretched part gets a mesh of its own.
    known: HashMap<(usize, Option<[u64; 9]>), usize>,
}

impl<'a> MeshCollider<'a> {
    pub fn new(scene: &'a Scene) -> MeshCollider<'a> {
        MeshCollider {
            scene,
            inner: ffi::new_collider(),
            known: HashMap::new(),
        }
    }

    fn placing(&mut self, shape: usize, world: &Mat4) -> Result<ffi::Placing, cxx::Exception> {
        let rigid = (0..3).all(|at| (length(world.column(at)) - 1.0).abs() < 1e-6)
            && (world.determinant() - 1.0).abs() < 1e-6;
        let mut matrix = world.0;
        let key = (!rigid).then(|| {
            let mut turn = Mat4::IDENTITY;
            turn.0[12..15].copy_from_slice(&world.0[12..15]);
            matrix = turn.0;
            let columns = [0, 1, 2].map(|at| world.column(at));
            std::array::from_fn(|at| columns[at / 3][at % 3].to_bits())
        });
        if let Some(known) = self.known.get(&(shape, key)) {
            return Ok(ffi::Placing {
                mesh: *known,
                matrix,
            });
        }
        let mesh = &self.scene.shapes[shape].mesh;
        let positions: Vec<f32> = if rigid {
            mesh.positions.iter().flatten().copied().collect()
        } else {
            mesh.positions
                .iter()
                .flat_map(|p| world.vector(p.map(f64::from)).map(|value| value as f32))
                .collect()
        };
        self.inner.pin_mut().add(&positions, &mesh.indices)?;
        let number = self.known.len();
        self.known.insert((shape, key), number);
        Ok(ffi::Placing {
            mesh: number,
            matrix,
        })
    }
}

impl Collider for MeshCollider<'_> {
    fn touches(
        &mut self,
        a: (usize, &Mat4),
        b: (usize, &Mat4),
        most: usize,
    ) -> Outcome<Vec<Touch>> {
        let a = self.placing(a.0, a.1).map_err(failure)?;
        let b = self.placing(b.0, b.1).map_err(failure)?;
        let found = self.inner.touches(&a, &b, most).map_err(failure)?;
        Ok(found
            .into_iter()
            .map(|touch| Touch {
                point: touch.point,
                triangles: [touch.a as usize, touch.b as usize],
            })
            .collect())
    }
}

/// Writes one of the small CAD files the tests read.
#[cfg(feature = "samples")]
pub fn write_sample(name: &str, path: &Path) -> Outcome<()> {
    let _one = KERNEL.lock();
    ffi::write_sample(name, path.to_str().unwrap_or_default()).map_err(failure)
}
