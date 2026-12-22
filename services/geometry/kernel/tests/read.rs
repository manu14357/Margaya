//! Reads files the kernel wrote itself, and compares with what is known of
//! them.

use margaya_geometry_core::contract::Motion;
use margaya_geometry_core::error::{Code, Outcome};
use margaya_geometry_core::interference::check;
use margaya_geometry_core::outline::{Outline, TreeNode};
use margaya_geometry_core::pmi::{self, Item, Kind};
use margaya_geometry_core::sniff::{HEAD_BYTES, sniff};
use margaya_geometry_kernel::{MeshCollider, Read, Reading, boxed_warning, read_cad, write_sample};
use std::f64::consts::PI;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const PLATE: f64 = 60_000.0 - 4.0 * PI * 25.0 * 10.0;
const BOLT: f64 = PI * 64.0 * 6.0 + PI * 20.25 * 25.0;

fn sample(name: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("margaya-test-{}-{name}", std::process::id()));
    if !path.exists() {
        write_sample(name, &path).unwrap();
    }
    path
}

fn usual() -> Reading {
    Reading {
        max_parts: 1000,
        max_triangles: 1_000_000,
        seconds: 120.0,
        part_seconds: 60.0,
        sag: 0.5,
        angle: 0.35,
        threads: 2,
        pmi: true,
    }
}

fn read_with(path: &PathBuf, how: &Reading) -> Outcome<Read> {
    let bytes = std::fs::read(path).unwrap();
    let head = &bytes[..bytes.len().min(HEAD_BYTES)];
    let format = sniff(head, bytes.len() as u64, "x").expect("the format is known");
    read_cad(path, format, "file name", how)
}

fn read(name: &str) -> (Read, Outline) {
    let read = read_with(&sample(name), &usual()).unwrap();
    let outline = Outline::of(&read.scene, 1000).unwrap();
    (read, outline)
}

fn near(value: f64, wanted: f64) -> bool {
    (value - wanted).abs() <= wanted.abs() * 1e-6 + 1e-6
}

fn shown(tree: &TreeNode, depth: usize, out: &mut Vec<String>) {
    out.push(format!(
        "{}{} x{}",
        "  ".repeat(depth),
        tree.name,
        tree.count
    ));
    for child in &tree.children {
        shown(child, depth + 1, out);
    }
}

#[test]
fn an_assembly_keeps_its_tree_places_colours_and_volumes() {
    let (read, outline) = read("bracket");
    let tree = outline.tree(&read.scene);
    let mut lines = Vec::new();
    shown(&tree, 0, &mut lines);
    let bolt = "    Bolt M9 x 25 Größe x4";
    assert_eq!(
        lines,
        [
            "Bracket assembly x1",
            "  Plate x1",
            "  Fasteners x1",
            bolt,
            bolt,
            bolt,
            bolt,
            "  Cover x1"
        ]
    );
    let plate = &tree.children[0];
    assert!(
        near(plate.volume_mm3.unwrap(), PLATE),
        "{:?}",
        plate.volume_mm3
    );
    assert!(near(tree.volume_mm3.unwrap(), PLATE + 4.0 * BOLT + 6000.0));
    // The bolts stand upside down, ten millimetres up in their assembly.
    let first = &tree.children[1].children[0];
    assert!(near(first.transform[14], 16.0) && near(first.transform[10], -1.0));
    let rounded = |values: [f64; 3]| values.map(|value| (value * 100.0).round() / 100.0);
    assert_eq!(rounded(tree.bounds.min), [0.0, 0.0, -15.0]);
    assert_eq!(rounded(tree.bounds.max), [100.0, 60.0, 16.0]);
    assert_eq!(plate.colour.as_deref(), Some("#3f89cb"));
    // One face of the cover is painted in another colour.
    let cover = read
        .scene
        .nodes
        .iter()
        .position(|node| node.name == "Cover")
        .unwrap();
    let mesh = &read.scene.shapes[read.scene.nodes[cover].shape.unwrap()].mesh;
    assert!(mesh.groups.iter().any(|group| group.colour.is_some()));
    assert!(mesh.groups.iter().any(|group| group.colour.is_none()));
    // The twelve edges of a box, each once and straight.
    assert_eq!(mesh.lines.len(), 24);
    assert_eq!(read.scene.source_unit.as_deref(), Some("millimetre"));
}

#[test]
fn mass_and_centre_come_from_the_exact_shape() {
    let (read, outline) = read("bracket");
    let (mass, open) = outline.mass(&read.scene, Some(7850.0));
    let volume = PLATE + 4.0 * BOLT + 6000.0;
    assert!(near(mass.mass_kg.unwrap(), volume * 7850e-9));
    // The same on both sides of the middle.
    assert!((mass.centre_of_gravity[0] - 50.0).abs() < 1e-6);
    assert!((mass.centre_of_gravity[1] - 30.0).abs() < 1e-6);
    assert_eq!(open, None);
}

#[test]
fn inches_become_the_same_model_with_the_same_ids() {
    let (metric, outline) = read("bracket");
    let (inch, other) = read("bracket-inch");
    assert_eq!(inch.scene.source_unit.as_deref(), Some("inch"));
    let names = |outline: &Outline| -> Vec<(String, usize)> {
        outline
            .nodes
            .iter()
            .map(|node| (node.id.clone(), node.count))
            .collect()
    };
    assert_eq!(names(&other), names(&outline));
    assert_eq!(metric.scene.nodes.len(), inch.scene.nodes.len());
}

#[test]
fn meshes_are_closed_and_close_to_the_real_shape() {
    let (read, _) = read("bracket");
    for shape in &read.scene.shapes {
        let mesh = &shape.mesh;
        let mut volume = 0.0;
        for at in (0..mesh.indices.len()).step_by(3) {
            let [a, b, c] = [0, 1, 2].map(|corner| mesh.corner(at + corner));
            volume +=
                margaya_geometry_core::math::dot(a, margaya_geometry_core::math::cross(b, c)) / 6.0;
        }
        // Positive: every triangle looks outwards.
        let exact = shape.volume.unwrap();
        assert!((volume - exact).abs() < exact * 0.03, "{volume} {exact}");
    }
}

#[test]
fn iges_and_brep_files_are_read() {
    for name in ["iges", "brep"] {
        let (read, outline) = read(name);
        let (mass, _) = outline.mass(&read.scene, None);
        let volume = 12_000.0 - PI * 25.0 * 10.0;
        assert!(
            (mass.volume_mm3.unwrap() - volume).abs() < 1e-3,
            "{name} {mass:?}"
        );
    }
}

fn items(name: &str) -> Vec<Item> {
    let (read, outline) = read(name);
    pmi::items(&read.pmi, &read.scene, &outline)
}

#[test]
fn dimensions_tolerances_datums_and_notes_are_read() {
    let items = items("dimensioned");
    let shown: Vec<String> = items
        .iter()
        .map(|item| format!("{:?} {}: {}", item.kind, item.kind_of, item.text))
        .collect();
    let find = |kind: Kind, kind_of: &str| {
        items
            .iter()
            .find(|item| item.kind == kind && item.kind_of == kind_of)
            .unwrap_or_else(|| panic!("{kind_of} is missing in {shown:?}"))
    };
    let length = find(Kind::Dimension, "linear");
    assert_eq!(
        (length.nominal, length.upper, length.lower),
        (Some(100.0), Some(0.1), Some(-0.2))
    );
    assert_eq!(length.unit, Some("mm"));
    assert_eq!(length.part_ids.len(), 1);
    // On the first face it measures from, the end at x = 0.
    assert_eq!(length.position.unwrap()[0], 0.0);
    let hole = find(Kind::Dimension, "diameter");
    assert_eq!((hole.nominal, hole.text.as_str()), (Some(10.0), "⌀10 H7"));
    let angle = find(Kind::Dimension, "angle");
    assert_eq!((angle.nominal, angle.unit), (Some(90.0), Some("deg")));
    let flat = find(Kind::Tolerance, "flatness");
    assert_eq!(
        (flat.nominal, flat.upper, flat.lower),
        (Some(0.0), Some(0.05), Some(0.0))
    );
    let place = find(Kind::Tolerance, "position");
    assert_eq!(place.text, "⌖ ⌀0.1 Ⓜ | A | B");
    assert_eq!(place.datums, ["A", "B"]);
    let datums: Vec<&str> = items
        .iter()
        .filter(|item| item.kind == Kind::Datum)
        .map(|item| item.text.as_str())
        .collect();
    assert_eq!(datums, ["A", "B"]);
    assert_eq!(find(Kind::Note, "note").text, "Break all sharp edges");
}

#[test]
fn a_file_without_dimensions_has_none() {
    assert!(items("bracket").is_empty());
}

#[test]
fn a_product_with_several_bodies_becomes_an_assembly() {
    let (read, outline) = read("bodies");
    let tree = outline.tree(&read.scene);
    assert_eq!(tree.kind, "assembly");
    assert_eq!(tree.children.len(), 3);
    assert!(tree.children.iter().all(|child| child.kind == "part"));
    let volume: f64 = tree
        .children
        .iter()
        .map(|child| child.volume_mm3.unwrap())
        .sum();
    assert!(near(volume, 2000.0 + PI * 250.0), "{volume}");
}

#[test]
fn overlaps_are_found_and_seated_parts_are_not() {
    let how = Reading {
        sag: 0.05,
        angle: 0.2,
        ..usual()
    };
    let read = read_with(&sample("overlap"), &how).unwrap();
    let outline = Outline::of(&read.scene, 1000).unwrap();
    let until = Instant::now() + Duration::from_secs(60);
    let run = |motion: Option<&Motion>| {
        let mut collider = MeshCollider::new(&read.scene);
        check(
            &read.scene,
            &outline,
            &mut collider,
            None,
            motion,
            read.sag,
            until,
        )
        .unwrap()
    };
    let found = run(None);
    assert_eq!(found.contacts.len(), 1, "{found:?}");
    assert!((found.contacts[0].depth_mm - 2.0).abs() < 1e-3, "{found:?}");
    assert!(!found.truncated && found.checked_pairs >= 3);

    let pin = read
        .scene
        .nodes
        .iter()
        .position(|node| node.name == "Pin")
        .unwrap();
    let push = |direction, distance_mm| {
        let part_ids = vec![outline.nodes[pin].id.clone()];
        run(Some(&Motion {
            part_ids,
            direction,
            distance_mm,
        }))
        .contacts
    };
    // Out of its hole it is free, until the wall sixty millimetres up.
    assert!(push([0.0, 0.0, 1.0], 55.0).is_empty());
    let hit = push([0.0, 0.0, 1.0], 100.0);
    assert_eq!(hit.len(), 1);
    assert!((60.0..60.5).contains(&hit[0].at_mm.unwrap()), "{hit:?}");
    // Sideways the hole holds it.
    let held = push([1.0, 0.0, 0.0], 50.0);
    assert!(held[0].at_mm.unwrap() < 1.0, "{held:?}");
}

#[test]
fn the_limits_hold() {
    let refused = |how: Reading, name: &str| read_with(&sample(name), &how).err().unwrap().code;
    assert_eq!(
        refused(
            Reading {
                max_parts: 100,
                ..usual()
            },
            "many"
        ),
        Code::TooManyParts
    );
    assert_eq!(
        refused(
            Reading {
                max_triangles: 50,
                ..usual()
            },
            "bracket"
        ),
        Code::TooManyTriangles
    );
}

#[test]
fn a_part_that_takes_too_long_is_shown_as_its_box() {
    let how = Reading {
        part_seconds: 0.0,
        ..usual()
    };
    let read = read_with(&sample("bracket"), &how).unwrap();
    let outline = Outline::of(&read.scene, 1000).unwrap();
    let warning = boxed_warning(&read.scene, &outline).unwrap();
    assert_eq!(warning.part_ids.len(), 6);
    // The exact values do not need the mesh.
    let (mass, _) = outline.mass(&read.scene, None);
    assert!(near(mass.volume_mm3.unwrap(), PLATE + 4.0 * BOLT + 6000.0));
}

#[test]
fn damaged_files_are_refused_with_a_plain_reason() {
    let whole = std::fs::read(sample("bracket")).unwrap();
    let path = std::env::temp_dir().join(format!("margaya-test-{}-damaged", std::process::id()));
    for bytes in [
        &whole[..200],
        &whole[..whole.len() / 3],
        b"ISO-10303-21;\nHEADER;\nnonsense",
    ] {
        std::fs::write(&path, bytes).unwrap();
        let failure = read_with(&path, &usual()).err().unwrap();
        assert!(
            matches!(failure.code, Code::Unreadable | Code::Empty),
            "{failure}"
        );
        assert!(!failure.message.contains("margaya-test"), "{failure}");
    }
    std::fs::write(
        &path,
        "DBRep_DrawableShape\nCASCADE Topology V1, (c) Matra\nLoc",
    )
    .unwrap();
    assert_eq!(
        read_with(&path, &usual()).err().unwrap().code,
        Code::Unreadable
    );
}
