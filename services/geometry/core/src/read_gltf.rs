use crate::error::{Failure, Outcome};
use crate::math::{Mat4, V3, scale};
use crate::mesh::Soup;
use crate::read_stl::too_many_triangles;
use crate::scene::{Node, Rgba, Scene, Warning, clean_name};
use base64::Engine;
use serde::Deserialize;
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashMap;

/// glTF is in metres, the rest of this program in millimetres.
const MM: f64 = 1000.0;
const DEEPEST: usize = 200;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Document {
    #[serde(default)]
    extensions_required: Vec<String>,
    #[serde(default)]
    scene: usize,
    #[serde(default)]
    scenes: Vec<SceneList>,
    #[serde(default)]
    nodes: Vec<GltfNode>,
    #[serde(default)]
    meshes: Vec<GltfMesh>,
    #[serde(default)]
    materials: Vec<Material>,
    #[serde(default)]
    accessors: Vec<Accessor>,
    #[serde(default)]
    buffer_views: Vec<View>,
    #[serde(default)]
    buffers: Vec<Buffer>,
    #[serde(default)]
    images: Vec<Value>,
}

#[derive(Deserialize)]
struct SceneList {
    #[serde(default)]
    nodes: Vec<usize>,
}

#[derive(Deserialize)]
struct GltfNode {
    #[serde(default)]
    name: String,
    mesh: Option<usize>,
    #[serde(default)]
    children: Vec<usize>,
    matrix: Option<[f64; 16]>,
    translation: Option<V3>,
    rotation: Option<[f64; 4]>,
    scale: Option<V3>,
}

#[derive(Deserialize)]
struct GltfMesh {
    #[serde(default)]
    name: String,
    #[serde(default)]
    primitives: Vec<Primitive>,
}

#[derive(Deserialize)]
struct Primitive {
    #[serde(default)]
    attributes: HashMap<String, usize>,
    indices: Option<usize>,
    material: Option<usize>,
    mode: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Material {
    pbr_metallic_roughness: Option<Surface>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Surface {
    base_color_factor: Option<Rgba>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Accessor {
    buffer_view: Option<usize>,
    #[serde(default)]
    byte_offset: usize,
    component_type: u32,
    #[serde(default)]
    normalized: bool,
    count: usize,
    #[serde(rename = "type")]
    kind: String,
    sparse: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct View {
    buffer: usize,
    #[serde(default)]
    byte_offset: usize,
    byte_length: usize,
    byte_stride: Option<usize>,
}

#[derive(Deserialize)]
struct Buffer {
    uri: Option<String>,
}

fn broken(what: &str) -> Failure {
    Failure::unreadable(format!("The glTF file is not valid: {what}."))
}

pub fn read_gltf(bytes: &[u8], name: &str, most_triangles: usize) -> Outcome<Scene> {
    let (json, binary) = if bytes.starts_with(b"glTF") {
        chunks(bytes)?
    } else {
        (bytes, None)
    };
    let document: Document = serde_json::from_slice(json).map_err(|_| broken("its JSON"))?;
    if let Some(extension) = document.extensions_required.iter().find(|name| {
        !matches!(
            name.as_str(),
            "KHR_mesh_quantization" | "KHR_texture_transform"
        )
    }) {
        return Err(Failure::unreadable(format!(
            "The glTF file needs {}, which this service does not read.",
            clean_name(extension)
        )));
    }
    let buffers = document
        .buffers
        .iter()
        .enumerate()
        .map(|(at, buffer)| match (&buffer.uri, binary) {
            (None, Some(binary)) if at == 0 => Ok(Cow::Borrowed(binary)),
            (Some(uri), _) => embedded(uri).map(Cow::Owned),
            _ => Err(broken("a buffer without data")),
        })
        .collect::<Outcome<Vec<_>>>()?;

    let mut reader = Reader {
        document: &document,
        buffers,
        most_triangles,
        shapes: HashMap::new(),
        triangles: 0,
        scene: Scene::default(),
        visits: 0,
    };
    reader.push(None, name.to_owned(), Mat4::y_up_to_z_up(), None);
    let roots = match document.scenes.get(document.scene) {
        Some(scene) => scene.nodes.clone(),
        None => (0..document.nodes.len())
            .filter(|at| !document.nodes.iter().any(|node| node.children.contains(at)))
            .collect(),
    };
    for root in roots {
        reader.walk(root, 0, 0)?;
    }
    let mut scene = reader.scene;
    if scene.shapes.is_empty() {
        return Err(Failure::new(
            crate::error::Code::Empty,
            "The file has no surfaces to show.",
        ));
    }
    if !document.images.is_empty() {
        scene.warnings.push(Warning::new(
            "textures_dropped",
            "The web model has the file's colours but not its pictures.",
        ));
    }
    Ok(scene)
}

struct Reader<'a> {
    document: &'a Document,
    buffers: Vec<Cow<'a, [u8]>>,
    most_triangles: usize,
    shapes: HashMap<usize, Option<usize>>,
    triangles: usize,
    scene: Scene,
    visits: usize,
}

impl Reader<'_> {
    fn push(
        &mut self,
        parent: Option<usize>,
        name: String,
        local: Mat4,
        shape: Option<usize>,
    ) -> usize {
        self.scene.nodes.push(Node {
            parent,
            name,
            local,
            colour: None,
            shape,
        });
        self.scene.nodes.len() - 1
    }

    fn walk(&mut self, at: usize, parent: usize, depth: usize) -> Outcome<()> {
        let document = self.document;
        let node = document
            .nodes
            .get(at)
            .ok_or_else(|| broken("a missing node"))?;
        self.visits += 1;
        // A node may have one parent only, so more visits mean a loop.
        if depth > DEEPEST || self.visits > document.nodes.len() {
            return Err(broken("its nodes form a loop"));
        }
        let mut local = match (node.matrix, node.translation, node.rotation, node.scale) {
            (Some(matrix), ..) => Mat4(matrix),
            (None, by, turn, stretch) => Mat4::from_parts(
                by.unwrap_or([0.0; 3]),
                turn.unwrap_or([0.0, 0.0, 0.0, 1.0]),
                stretch.unwrap_or([1.0; 3]),
            ),
        };
        for value in &mut local.0[12..15] {
            *value *= MM;
        }
        if !local.is_finite() {
            return Err(broken("a node without a valid place"));
        }
        let shape = node
            .mesh
            .map(|mesh| self.shape(mesh))
            .transpose()?
            .flatten();
        let mut name = clean_name(&node.name);
        if name.is_empty() {
            name = node
                .mesh
                .map(|at| clean_name(&document.meshes[at].name))
                .unwrap_or_default();
        }
        if node.children.is_empty() {
            if shape.is_some() {
                self.push(Some(parent), name, local, shape);
            }
            return Ok(());
        }
        let own = self.push(Some(parent), name.clone(), local, None);
        if shape.is_some() {
            self.push(Some(own), name, Mat4::IDENTITY, shape);
        }
        for child in &node.children {
            self.walk(*child, own, depth + 1)?;
        }
        Ok(())
    }

    /// The shape of a mesh; None when it has no triangles.
    fn shape(&mut self, at: usize) -> Outcome<Option<usize>> {
        if let Some(known) = self.shapes.get(&at) {
            return Ok(*known);
        }
        let document = self.document;
        let mesh = document
            .meshes
            .get(at)
            .ok_or_else(|| broken("a missing mesh"))?;
        let mut soup = Soup::default();
        for primitive in &mesh.primitives {
            let mode = primitive.mode.unwrap_or(4);
            let Some(place) = primitive.attributes.get("POSITION") else {
                continue;
            };
            if !(4..=6).contains(&mode) {
                continue;
            }
            let first = soup.positions.len() as u32;
            for p in self.numbers(*place, 3)?.as_chunks::<3>().0 {
                soup.push_point(scale([p[0], p[1], p[2]], MM))?;
            }
            let count = soup.positions.len() as u32 - first;
            let order: Vec<u32> = match primitive.indices {
                Some(indices) => self
                    .numbers(indices, 1)?
                    .into_iter()
                    .map(|value| value as u32)
                    .collect(),
                None => (0..count).collect(),
            };
            if order.iter().any(|at| *at >= count) {
                return Err(broken("a face without its points"));
            }
            let colour = primitive
                .material
                .and_then(|at| document.materials.get(at))
                .and_then(|material| material.pbr_metallic_roughness.as_ref())
                .and_then(|surface| surface.base_color_factor);
            let faces = match mode {
                4 => order.len() / 3,
                _ => order.len().saturating_sub(2),
            };
            self.triangles += faces;
            if self.triangles > self.most_triangles {
                return Err(too_many_triangles(self.most_triangles));
            }
            for face in 0..faces {
                let corners = match mode {
                    4 => [face * 3, face * 3 + 1, face * 3 + 2],
                    // Every second triangle of a strip turns the other way.
                    5 if face % 2 == 1 => [face + 1, face, face + 2],
                    5 => [face, face + 1, face + 2],
                    _ => [0, face + 1, face + 2],
                };
                soup.push_triangle(corners.map(|corner| first + order[corner]), colour);
            }
        }
        let made = match soup.finish() {
            Ok(shape) => {
                self.scene.shapes.push(shape);
                Some(self.scene.shapes.len() - 1)
            }
            Err(failure) if failure.code == crate::error::Code::Empty => None,
            Err(failure) => return Err(failure),
        };
        self.shapes.insert(at, made);
        Ok(made)
    }

    fn numbers(&self, at: usize, width: usize) -> Outcome<Vec<f64>> {
        let outside = || broken("data outside its buffer");
        let accessor = self
            .document
            .accessors
            .get(at)
            .ok_or_else(|| broken("a missing accessor"))?;
        if accessor.kind != (if width == 3 { "VEC3" } else { "SCALAR" })
            || accessor.sparse.is_some()
        {
            return Err(broken("an accessor of a kind this service does not read"));
        }
        let view = accessor
            .buffer_view
            .and_then(|at| self.document.buffer_views.get(at))
            .ok_or_else(|| broken("a missing buffer view"))?;
        let bytes = self
            .buffers
            .get(view.buffer)
            .and_then(|buffer| {
                buffer.get(view.byte_offset..view.byte_offset.checked_add(view.byte_length)?)
            })
            .ok_or_else(outside)?;
        let (size, most) = match accessor.component_type {
            5120 => (1, i8::MAX as f64),
            5121 => (1, u8::MAX as f64),
            5122 => (2, i16::MAX as f64),
            5123 => (2, u16::MAX as f64),
            5125 => (4, 1.0),
            5126 => (4, 1.0),
            _ => return Err(broken("an unknown number type")),
        };
        let item = size * width;
        let stride = view.byte_stride.unwrap_or(item).max(item);
        // The last item needs only its own bytes, not the whole stride.
        let end = accessor
            .count
            .checked_sub(1)
            .map_or(Some(0), |last| last.checked_mul(stride)?.checked_add(item))
            .and_then(|long| long.checked_add(accessor.byte_offset))
            .ok_or_else(outside)?;
        if end > bytes.len() {
            return Err(outside());
        }
        let mut out = Vec::with_capacity(accessor.count * width);
        for index in 0..accessor.count {
            let from = accessor.byte_offset + index * stride;
            for part in bytes[from..from + item].chunks_exact(size) {
                let raw = match accessor.component_type {
                    5120 => part[0] as i8 as f64,
                    5121 => part[0] as f64,
                    5122 => i16::from_le_bytes(part.try_into().unwrap()) as f64,
                    5123 => u16::from_le_bytes(part.try_into().unwrap()) as f64,
                    5125 => u32::from_le_bytes(part.try_into().unwrap()) as f64,
                    _ => f32::from_le_bytes(part.try_into().unwrap()) as f64,
                };
                out.push(if accessor.normalized {
                    (raw / most).max(-1.0)
                } else {
                    raw
                });
            }
        }
        Ok(out)
    }
}

type Chunks<'a> = (&'a [u8], Option<&'a [u8]>);

fn chunks(bytes: &[u8]) -> Outcome<Chunks<'_>> {
    let number = |at: usize| {
        bytes
            .get(at..at + 4)
            .map(|part| u32::from_le_bytes(part.try_into().unwrap()) as usize)
    };
    if number(4) != Some(2) {
        return Err(broken("it is not version 2"));
    }
    let chunk = |at: usize, kind: &[u8; 4]| {
        let long = number(at)?;
        (bytes.get(at + 4..at + 8)? == kind)
            .then(|| bytes.get(at + 8..at + 8 + long))
            .flatten()
    };
    let json = chunk(12, b"JSON").ok_or_else(|| broken("its first chunk"))?;
    Ok((json, chunk(20 + json.len(), b"BIN\0")))
}

/// Only data inside the file: another address is never opened.
fn embedded(uri: &str) -> Outcome<Vec<u8>> {
    let data = uri
        .strip_prefix("data:")
        .and_then(|rest| rest.split_once(";base64,"))
        .map(|(_, data)| data)
        .ok_or_else(|| {
            Failure::unreadable(
                "The glTF file keeps its data in other files. Save it as one GLB file.",
            )
        })?;
    base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| broken("its data"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::Code;
    use crate::math::{length, sub};
    use serde_json::json;

    fn file(change: impl FnOnce(&mut Value)) -> Vec<u8> {
        let mut data = Vec::new();
        for value in [0f32, 0., 0., 1., 0., 0., 1., 1., 0., 0., 1., 0.] {
            data.extend(value.to_le_bytes());
        }
        for index in [0u16, 1, 2, 0, 2, 3] {
            data.extend(index.to_le_bytes());
        }
        let uri = format!(
            "data:application/octet-stream;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&data)
        );
        let mut document = json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{ "nodes": [0] }],
            "nodes": [
                { "name": "Frame", "children": [1, 2], "translation": [0, 2, 0] },
                { "name": "Panel", "mesh": 0 },
                { "mesh": 0, "scale": [2, 2, 2] }
            ],
            "meshes": [{ "name": "Sheet", "primitives": [
                { "attributes": { "POSITION": 0 }, "indices": 1, "material": 0 }
            ]}],
            "materials": [{ "pbrMetallicRoughness": { "baseColorFactor": [1, 0, 0, 1] } }],
            "accessors": [
                { "bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3" },
                { "bufferView": 1, "componentType": 5123, "count": 6, "type": "SCALAR" }
            ],
            "bufferViews": [
                { "buffer": 0, "byteLength": 48 },
                { "buffer": 0, "byteOffset": 48, "byteLength": 12 }
            ],
            "buffers": [{ "uri": uri, "byteLength": 60 }]
        });
        change(&mut document);
        serde_json::to_vec(&document).unwrap()
    }

    #[test]
    fn metres_y_up_become_millimetres_z_up() {
        let scene = read_gltf(&file(|_| {}), "model", 100).unwrap();
        assert_eq!(scene.shapes.len(), 1);
        assert!((scene.shapes[0].area - 1e6).abs() < 1.0);
        let names: Vec<_> = scene.nodes.iter().map(|node| node.name.as_str()).collect();
        assert_eq!(names, ["model", "Frame", "Panel", "Sheet"]);
        // Two metres up in the file is two metres along Z here.
        let place = scene.nodes[0]
            .local
            .then(&scene.nodes[1].local)
            .point([0.0; 3]);
        assert!(length(sub(place, [0.0, 0.0, 2000.0])) < 1e-9);
        assert_eq!(
            scene.shapes[0].mesh.groups[0].colour,
            Some([1.0, 0.0, 0.0, 1.0])
        );
    }

    #[test]
    fn loops_and_wrong_ranges_are_refused() {
        let refused = |change: fn(&mut Value)| read_gltf(&file(change), "x", 100).unwrap_err().code;
        assert_eq!(
            refused(|d| d["nodes"][1]["children"] = json!([0])),
            Code::Unreadable
        );
        assert_eq!(
            refused(|d| d["accessors"][0]["count"] = json!(5)),
            Code::Unreadable
        );
        assert_eq!(
            refused(|d| d["accessors"][0]["count"] = json!(u64::MAX)),
            Code::Unreadable
        );
        assert_eq!(
            refused(|d| d["bufferViews"][0]["byteOffset"] = json!(u64::MAX)),
            Code::Unreadable
        );
        assert_eq!(
            refused(|d| d["buffers"][0]["uri"] = json!("http://evil/x")),
            Code::Unreadable
        );
        assert_eq!(
            refused(|d| d["buffers"][0]["uri"] = json!("../../etc/passwd")),
            Code::Unreadable
        );
        assert_eq!(
            refused(|d| d["extensionsRequired"] = json!(["KHR_draco_mesh_compression"])),
            Code::Unreadable
        );
        assert_eq!(
            refused(|d| d["meshes"][0]["primitives"] = json!([])),
            Code::Empty
        );
        assert_eq!(
            read_gltf(&file(|_| {}), "x", 1).unwrap_err().code,
            Code::TooManyTriangles
        );
    }

    #[test]
    fn a_cut_off_binary_file_is_refused() {
        assert_eq!(
            read_gltf(b"glTF\x02\0\0\0", "x", 9).unwrap_err().code,
            Code::Unreadable
        );
        assert_eq!(
            read_gltf(
                b"glTF\x02\0\0\0\xff\xff\xff\xff\xff\xff\xff\xffJSON",
                "x",
                9
            )
            .unwrap_err()
            .code,
            Code::Unreadable
        );
    }
}
