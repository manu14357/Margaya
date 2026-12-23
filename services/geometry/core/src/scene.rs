use crate::math::{Mat4, V3, tidy};
use serde::Serialize;

/// Linear red, green, blue and opacity, 0 to 1.
pub type Rgba = [f32; 4];

/// Shown where a file gives no colour.
pub const NEUTRAL: Rgba = [0.41, 0.45, 0.5, 1.0];

/// Triangles that share a colour: `first` and `count` count indices.
#[derive(Debug, Clone, PartialEq)]
pub struct Group {
    /// None takes the colour of the part instance.
    pub colour: Option<Rgba>,
    pub first: usize,
    pub count: usize,
}

#[derive(Debug, Clone, Default)]
pub struct Mesh {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub indices: Vec<u32>,
    pub groups: Vec<Group>,
    /// Real edges of a CAD part: pairs of indices into `positions`.
    pub lines: Vec<u32>,
}

impl Mesh {
    pub fn triangles(&self) -> usize {
        self.indices.len() / 3
    }

    pub fn corner(&self, at: usize) -> V3 {
        crate::math::wide(self.positions[self.indices[at] as usize])
    }
}

/// One geometry, in its own coordinates and millimetres. Instances share it.
#[derive(Debug, Clone, Default)]
pub struct Shape {
    pub mesh: Mesh,
    pub area: f64,
    /// None when the surface is open, so it holds no volume.
    pub volume: Option<f64>,
    /// Centre of gravity of the volume.
    pub centre: V3,
    /// Counts and lengths that describe the geometry; equal parts have equal
    /// ones.
    pub signature: Vec<f64>,
    /// Shown as its bounding box because it could not be meshed.
    pub boxed: bool,
}

/// A part or an assembly. Parents come before their children.
#[derive(Debug, Clone)]
pub struct Node {
    pub parent: Option<usize>,
    pub name: String,
    /// Places this node in its parent.
    pub local: Mat4,
    pub colour: Option<Rgba>,
    /// Set for a part, None for an assembly.
    pub shape: Option<usize>,
}

#[derive(Debug, Clone, Default)]
pub struct Scene {
    /// True when the shapes come from exact CAD geometry.
    pub cad: bool,
    pub source_unit: Option<String>,
    pub shapes: Vec<Shape>,
    /// The first node is the root.
    pub nodes: Vec<Node>,
    pub warnings: Vec<Warning>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Warning {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub part_ids: Vec<String>,
}

impl Warning {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            part_ids: Vec::new(),
        }
    }

    pub fn about(mut self, part_ids: Vec<String>) -> Self {
        self.part_ids = part_ids;
        self
    }
}

pub fn to_srgb(linear: f32) -> u8 {
    let value = linear.clamp(0.0, 1.0);
    let curved = if value <= 0.003_130_8 {
        value * 12.92
    } else {
        1.055 * value.powf(1.0 / 2.4) - 0.055
    };
    (curved * 255.0).round() as u8
}

pub fn hex(colour: Rgba) -> String {
    format!(
        "#{:02x}{:02x}{:02x}",
        to_srgb(colour[0]),
        to_srgb(colour[1]),
        to_srgb(colour[2])
    )
}

pub fn tidy3(value: V3) -> V3 {
    value.map(tidy)
}

const LONGEST_NAME: usize = 200;

/// A name fit to show: no control characters, no runs of spaces, not endless.
pub fn clean_name(raw: &str) -> String {
    let spaced: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(LONGEST_NAME * 4)
        .collect();
    let mut name = String::new();
    for word in spaced.split_whitespace() {
        if !name.is_empty() {
            name.push(' ');
        }
        name.push_str(word);
    }
    match name.char_indices().nth(LONGEST_NAME) {
        Some((end, _)) => name[..end].to_owned(),
        None => name,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_are_written_in_srgb() {
        assert_eq!(hex([1.0, 0.0, 0.214_041_14, 1.0]), "#ff0080");
    }

    #[test]
    fn names_lose_control_characters_and_length() {
        assert_eq!(clean_name("  Plate\u{0}\n 12  mm "), "Plate 12 mm");
        assert_eq!(clean_name(&"é".repeat(900)).chars().count(), LONGEST_NAME);
    }
}
