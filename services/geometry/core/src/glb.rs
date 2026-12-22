use crate::codec;
use crate::error::{Code, Failure, Outcome};
use crate::math::{Box3, Mat4, wide};
use crate::outline::Outline;
use crate::scene::{Mesh, NEUTRAL, Rgba, Scene, clean_name};
use serde_json::{Map, Value, json};
use std::collections::HashMap;

/// The web model as one GLB file. Positions stay in the part's own
/// millimetres; the root node turns them into metres with Y up.
pub struct WebModel {
    pub bytes: Vec<u8>,
    pub triangles: usize,
    pub simplified: bool,
}

const EDGE: Rgba = [0.05, 0.06, 0.08, 1.0];
/// Meshes below this many triangles are never simplified.
const SMALL: usize = 256;
const PASSES: usize = 5;

const EXTENSION: &str = "EXT_meshopt_compression";

pub fn write_glb(scene: &Scene, outline: &Outline, most_bytes: u64) -> Outcome<WebModel> {
    let mut ratio = 1.0;
    for _ in 0..PASSES {
        let model = attempt(scene, outline, ratio);
        let size = model.bytes.len() as f64;
        if size <= most_bytes as f64 {
            return Ok(model);
        }
        // Aim below the limit: names and nodes do not shrink with the meshes.
        ratio *= (most_bytes as f64 / size * 0.8).min(0.5);
    }
    Err(Failure::new(
        Code::OutputTooLarge,
        "The web model does not fit its size limit.",
    ))
}

fn attempt(scene: &Scene, outline: &Outline, ratio: f64) -> WebModel {
    let mut file = File::default();
    let mut packed: HashMap<usize, Packed> = HashMap::new();
    let mut meshes: HashMap<(usize, Option<[u32; 4]>), usize> = HashMap::new();
    let mut triangles = 0;
    let half = std::f64::consts::FRAC_1_SQRT_2;
    // The nodes keep their order, so number `at` here is `at + 1` there.
    let mut nodes = vec![json!({
        "name": "Model",
        "children": [1],
        "scale": [0.001, 0.001, 0.001],
        "rotation": [-half, 0.0, 0.0, half],
        "extras": { "converted": 1, "cad": scene.cad },
    })];
    for (node, placed) in scene.nodes.iter().zip(&outline.nodes) {
        let mut out = Map::new();
        let name = clean_name(&node.name);
        if !name.is_empty() {
            out.insert("name".into(), name.into());
        }
        out.insert("extras".into(), json!({ "partId": placed.id }));
        if node.local != Mat4::IDENTITY {
            out.insert("matrix".into(), json!(node.local.0));
        }
        if !placed.children.is_empty() {
            let children: Vec<usize> = placed.children.iter().map(|at| at + 1).collect();
            out.insert("children".into(), json!(children));
        }
        if let Some(at) = node.shape {
            let mesh = &scene.shapes[at].mesh;
            let pack = packed.entry(at).or_insert_with(|| {
                let pack = file.pack(mesh, ratio);
                triangles += pack.triangles;
                pack
            });
            let own = mesh
                .groups
                .iter()
                .any(|group| group.colour.is_none())
                .then(|| node.colour.unwrap_or(NEUTRAL));
            let key = (at, own.map(|colour| colour.map(f32::to_bits)));
            let mesh = *meshes.entry(key).or_insert_with(|| file.mesh(pack, own));
            out.insert("mesh".into(), mesh.into());
        }
        nodes.push(Value::Object(out));
    }
    WebModel {
        bytes: file.finish(nodes),
        triangles,
        simplified: ratio < 1.0,
    }
}

/// A shape whose data is in the file: accessor numbers, ready for a mesh.
struct Packed {
    position: usize,
    normal: usize,
    groups: Vec<(Option<Rgba>, usize)>,
    lines: Option<usize>,
    triangles: usize,
}

#[derive(Default)]
struct File {
    data: Vec<u8>,
    /// Bytes the views take once unpacked: the size of the second buffer,
    /// which exists on paper only.
    unpacked: usize,
    views: Vec<Value>,
    accessors: Vec<Value>,
    meshes: Vec<Value>,
    materials: Vec<Value>,
    known: HashMap<[u32; 4], usize>,
}

struct Coded<'a> {
    bytes: Vec<u8>,
    count: usize,
    stride: usize,
    mode: &'a str,
    filter: Option<&'a str>,
    target: u32,
}

impl File {
    fn view(&mut self, coded: Coded) -> usize {
        let long = coded.count * coded.stride;
        let mut extension = json!({
            "buffer": 0,
            "byteOffset": self.data.len(),
            "byteLength": coded.bytes.len(),
            "byteStride": coded.stride,
            "count": coded.count,
            "mode": coded.mode,
        });
        if let Some(filter) = coded.filter {
            extension["filter"] = filter.into();
        }
        let mut view = json!({
            "buffer": 1,
            "byteOffset": self.unpacked,
            "byteLength": long,
            "target": coded.target,
            "extensions": { EXTENSION: extension },
        });
        if coded.mode == "ATTRIBUTES" {
            view["byteStride"] = coded.stride.into();
        }
        self.views.push(view);
        self.data.extend(coded.bytes);
        self.data.resize(self.data.len().next_multiple_of(4), 0);
        self.unpacked = (self.unpacked + long).next_multiple_of(4);
        self.views.len() - 1
    }

    fn accessor(&mut self, value: Value) -> usize {
        self.accessors.push(value);
        self.accessors.len() - 1
    }

    fn pack(&mut self, mesh: &Mesh, ratio: f64) -> Packed {
        let ready = Ready::of(mesh, ratio);
        let count = ready.positions.len();
        let (bytes, decoded) = codec::positions(&ready.positions);
        let mut bounds = Box3::default();
        for p in &decoded {
            bounds.add(wide(*p));
        }
        let view = self.view(Coded {
            bytes,
            count,
            stride: 12,
            mode: "ATTRIBUTES",
            filter: Some("EXPONENTIAL"),
            target: 34962,
        });
        let position = self.accessor(json!({
            "bufferView": view, "componentType": 5126, "count": count, "type": "VEC3",
            "min": bounds.min, "max": bounds.max,
        }));
        let view = self.view(Coded {
            bytes: codec::normals(&ready.normals),
            count,
            stride: 4,
            mode: "ATTRIBUTES",
            filter: Some("OCTAHEDRAL"),
            target: 34962,
        });
        let normal = self.accessor(json!({
            "bufferView": view, "componentType": 5120, "normalized": true,
            "count": count, "type": "VEC3",
        }));
        let groups = ready
            .groups
            .iter()
            .map(|(colour, indices)| (*colour, self.order(indices, count, true)))
            .collect();
        let lines = (!ready.lines.is_empty()).then(|| self.order(&ready.lines, count, false));
        let triangles = ready
            .groups
            .iter()
            .map(|(_, indices)| indices.len() / 3)
            .sum();
        Packed {
            position,
            normal,
            groups,
            lines,
            triangles,
        }
    }

    fn order(&mut self, indices: &[u32], vertices: usize, faces: bool) -> usize {
        let short = vertices <= 65_535;
        let view = self.view(Coded {
            bytes: codec::indices(indices, vertices, faces),
            count: indices.len(),
            stride: if short { 2 } else { 4 },
            mode: if faces { "TRIANGLES" } else { "INDICES" },
            filter: None,
            target: 34963,
        });
        self.accessor(json!({
            "bufferView": view, "componentType": if short { 5123 } else { 5125 },
            "count": indices.len(), "type": "SCALAR",
        }))
    }

    fn material(&mut self, colour: Rgba) -> usize {
        let key = colour.map(f32::to_bits);
        if let Some(known) = self.known.get(&key) {
            return *known;
        }
        let mut value = json!({
            "pbrMetallicRoughness": {
                "baseColorFactor": colour, "metallicFactor": 0.1, "roughnessFactor": 0.6,
            },
            // Many exporters leave out a face now and then: show its back.
            "doubleSided": true,
        });
        if colour[3] < 1.0 {
            value["alphaMode"] = "BLEND".into();
        }
        self.materials.push(value);
        self.known.insert(key, self.materials.len() - 1);
        self.materials.len() - 1
    }

    fn mesh(&mut self, pack: &Packed, own: Option<Rgba>) -> usize {
        let mut primitives: Vec<Value> = Vec::new();
        for (colour, indices) in &pack.groups {
            let material = self.material(colour.or(own).unwrap_or(NEUTRAL));
            primitives.push(json!({
                "attributes": { "POSITION": pack.position, "NORMAL": pack.normal },
                "indices": indices, "material": material,
            }));
        }
        if let Some(lines) = pack.lines {
            let material = self.material(EDGE);
            primitives.push(json!({
                "attributes": { "POSITION": pack.position },
                "indices": lines, "material": material, "mode": 1,
            }));
        }
        self.meshes.push(json!({ "primitives": primitives }));
        self.meshes.len() - 1
    }

    fn finish(self, nodes: Vec<Value>) -> Vec<u8> {
        let document = json!({
            "asset": { "version": "2.0", "generator": "Margaya" },
            "extensionsUsed": [EXTENSION, "KHR_mesh_quantization"],
            "extensionsRequired": [EXTENSION, "KHR_mesh_quantization"],
            "scene": 0,
            "scenes": [{ "nodes": [0] }],
            "nodes": nodes,
            "meshes": self.meshes,
            "materials": self.materials,
            "accessors": self.accessors,
            "bufferViews": self.views,
            "buffers": [
                { "byteLength": self.data.len() },
                { "byteLength": self.unpacked, "extensions": { EXTENSION: { "fallback": true } } },
            ],
        });
        let mut json = document.to_string().into_bytes();
        json.resize(json.len().next_multiple_of(4), b' ');
        let long = 12 + 8 + json.len() + 8 + self.data.len();
        let mut out = Vec::with_capacity(long);
        out.extend(b"glTF");
        for number in [2, long as u32, json.len() as u32] {
            out.extend(number.to_le_bytes());
        }
        out.extend(b"JSON");
        out.extend(json);
        out.extend((self.data.len() as u32).to_le_bytes());
        out.extend(b"BIN\0");
        out.extend(self.data);
        out
    }
}

/// A mesh in the order that packs and draws best.
struct Ready {
    positions: Vec<[f32; 3]>,
    normals: Vec<[f32; 3]>,
    groups: Vec<(Option<Rgba>, Vec<u32>)>,
    lines: Vec<u32>,
}

impl Ready {
    fn of(mesh: &Mesh, ratio: f64) -> Ready {
        // One list per colour, so each colour is one draw call.
        let mut groups: Vec<(Option<Rgba>, Vec<u32>)> = Vec::new();
        for group in &mesh.groups {
            let own = &mesh.indices[group.first..group.first + group.count];
            match groups
                .iter_mut()
                .find(|(colour, _)| *colour == group.colour)
            {
                Some((_, all)) => all.extend(own),
                None => groups.push((group.colour, own.to_vec())),
            }
        }
        let simplify = ratio < 1.0 && mesh.triangles() > SMALL;
        for (_, indices) in &mut groups {
            if simplify {
                let target = ((indices.len() as f64 * ratio) as usize / 3).max(4) * 3;
                let fewer = codec::simplify(indices, &mesh.positions, target);
                // A tiny group may collapse; keep it rather than lose it.
                if !fewer.is_empty() {
                    *indices = fewer;
                }
            }
            *indices = codec::for_drawing(indices, &mesh.positions);
        }
        // Real edges sit on the full mesh, so they go with the detail.
        let lines = if simplify { &[][..] } else { &mesh.lines[..] };

        // Vertices in the order they are first used; unused ones fall out.
        let mut renumber = vec![u32::MAX; mesh.positions.len()];
        let (mut positions, mut normals) = (Vec::new(), Vec::new());
        let mut place = |at: &u32| {
            let new = &mut renumber[*at as usize];
            if *new == u32::MAX {
                *new = positions.len() as u32;
                positions.push(mesh.positions[*at as usize]);
                normals.push(mesh.normals[*at as usize]);
            }
            *new
        };
        let groups: Vec<_> = groups
            .iter()
            .map(|(colour, indices)| (*colour, indices.iter().map(&mut place).collect::<Vec<_>>()))
            .collect();
        let lines = lines.iter().map(&mut place).collect();
        Ready {
            positions,
            normals,
            groups,
            lines,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::Soup;
    use crate::outline::tests::{node, plate_and_pins};

    fn document(bytes: &[u8]) -> Value {
        assert_eq!(&bytes[..4], b"glTF");
        let number = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        assert_eq!(number(8), bytes.len());
        let json = number(12);
        assert_eq!(&bytes[20 + json + 4..20 + json + 8], b"BIN\0");
        assert_eq!(20 + json + 8 + number(20 + json), bytes.len());
        serde_json::from_slice(&bytes[20..20 + json]).unwrap()
    }

    fn write(scene: &Scene, most: u64) -> Outcome<WebModel> {
        write_glb(scene, &Outline::of(scene, 1000).unwrap(), most)
    }

    #[test]
    fn nodes_mirror_the_tree_and_equal_parts_share_a_mesh() {
        let mut scene = plate_and_pins();
        scene.nodes[4].colour = Some([1.0, 0.0, 0.0, 1.0]);
        let outline = Outline::of(&scene, 99).unwrap();
        let model = write_glb(&scene, &outline, u64::MAX).unwrap();
        let file = document(&model.bytes);
        let nodes = file["nodes"].as_array().unwrap();
        assert_eq!(nodes.len(), 7);
        assert_eq!(nodes[0]["extras"]["converted"], 1);
        assert_eq!(nodes[1]["children"], json!([2, 3]));
        for (at, placed) in outline.nodes.iter().enumerate() {
            assert_eq!(nodes[at + 1]["extras"]["partId"], placed.id);
        }
        // Three shapes, one of them in two colours over the same data.
        assert_eq!(file["meshes"].as_array().unwrap().len(), 4);
        assert_eq!(file["accessors"].as_array().unwrap().len(), 9);
        assert_eq!(file["materials"].as_array().unwrap().len(), 2);
        assert_eq!(model.triangles, 36);
        assert!(!model.simplified);
    }

    #[test]
    fn views_stay_inside_their_buffers() {
        let file = document(&write(&plate_and_pins(), u64::MAX).unwrap().bytes);
        for view in file["bufferViews"].as_array().unwrap() {
            let coded = &view["extensions"][EXTENSION];
            let end = |value: &Value| {
                value["byteOffset"].as_u64().unwrap() + value["byteLength"].as_u64().unwrap()
            };
            assert!(end(coded) <= file["buffers"][0]["byteLength"].as_u64().unwrap());
            assert!(end(view) <= file["buffers"][1]["byteLength"].as_u64().unwrap());
        }
        assert_eq!(file["accessors"][0]["max"], json!([100.0, 50.0, 10.0]));
    }

    #[test]
    fn a_model_over_the_limit_is_simplified_until_it_fits() {
        // A wavy sheet of 20 000 triangles.
        let mut soup = Soup::default();
        let side = 101u32;
        for at in 0..side * side {
            let (x, y) = ((at % side) as f64, (at / side) as f64);
            soup.push_point([x, y, (x / 9.0).sin() * (y / 7.0).cos() * 4.0])
                .unwrap();
        }
        for row in 0..side - 1 {
            for column in 0..side - 1 {
                let at = row * side + column;
                soup.push_triangle([at, at + 1, at + side], None);
                soup.push_triangle([at + 1, at + side + 1, at + side], None);
            }
        }
        let scene = Scene {
            shapes: vec![soup.finish().unwrap()],
            nodes: vec![node(None, "Sheet", [0.0; 3], Some(0))],
            ..Scene::default()
        };
        let whole = write(&scene, u64::MAX).unwrap();
        assert_eq!(whole.triangles, 20_000);
        let limit = whole.bytes.len() as u64 / 3;
        let small = write(&scene, limit).unwrap();
        assert!(small.simplified && small.triangles > 1000);
        assert!(small.bytes.len() as u64 <= limit);
        let failure = write(&scene, 100).err().unwrap();
        assert_eq!(failure.code, Code::OutputTooLarge);
    }
}
