use crate::error::{Code, Failure, Outcome};
use crate::math::{Box3, Mat4, V3, add, scale, tidy, wide};
use crate::scene::{Scene, Warning, clean_name, hex, tidy3};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;

/// Everything about the nodes that has to be worked out once: where they are
/// in the world, their stable ids and how often each shape is used.
pub struct Outline {
    pub nodes: Vec<Placed>,
}

pub struct Placed {
    pub id: String,
    pub world: Mat4,
    pub bounds: Box3,
    pub shape: String,
    pub count: usize,
    pub children: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Bounds {
    pub min: V3,
    pub max: V3,
}

impl From<&Box3> for Bounds {
    fn from(bounds: &Box3) -> Self {
        if bounds.is_empty() {
            return Self {
                min: [0.0; 3],
                max: [0.0; 3],
            };
        }
        Self {
            min: tidy3(bounds.min),
            max: tidy3(bounds.max),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub id: String,
    pub kind: &'static str,
    pub name: String,
    pub colour: Option<String>,
    pub shape: String,
    pub count: usize,
    pub transform: Vec<f64>,
    pub bounds: Bounds,
    pub volume_mm3: Option<f64>,
    pub children: Vec<TreeNode>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Mass {
    pub mass_kg: Option<f64>,
    pub volume_mm3: Option<f64>,
    pub area_mm2: f64,
    pub centre_of_gravity: V3,
    pub density_kg_per_m3: Option<f64>,
}

fn digest(prefix: &str, parts: &[&[u8]]) -> String {
    let mut hash = Sha256::new();
    for part in parts {
        // The length in front keeps ["ab", "c"] and ["a", "bc"] apart.
        hash.update((part.len() as u64).to_le_bytes());
        hash.update(part);
    }
    let bytes = hash.finalize();
    let hex: String = bytes[..8]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("{prefix}{hex}")
}

/// The signature's numbers are lengths. A hundredth of a micron is less than
/// any change a person makes and more than the noise of a second export.
fn shape_hash(signature: &[f64]) -> String {
    let text: Vec<String> = signature
        .iter()
        .map(|value| ((value * 1e5).round() + 0.0).to_string())
        .collect();
    digest("s_", &[text.join(" ").as_bytes()])
}

/// Names that exporters give to anything; they say nothing about the part.
fn is_generic(name: &str) -> bool {
    let bare = name.trim_end_matches(|c: char| c.is_ascii_digit() || " _-.:()".contains(c));
    name.starts_with("=>[")
        || matches!(
            bare.to_ascii_lowercase().as_str(),
            "" | "solid"
                | "compound"
                | "compsolid"
                | "shell"
                | "face"
                | "body"
                | "shape"
                | "assembly"
                | "nauo"
                | "none"
                | "unnamed"
                | "open cascade step translator"
        )
}

impl Outline {
    pub fn of(scene: &Scene, most_parts: usize) -> Outcome<Outline> {
        let count = scene.nodes.len();
        let parts = scene
            .nodes
            .iter()
            .filter(|node| node.shape.is_some())
            .count();
        if parts == 0 {
            return Err(Failure::new(Code::Empty, "The file has no parts to show."));
        }
        if parts > most_parts {
            return Err(Failure::new(
                Code::TooManyParts,
                format!("The model has more than {most_parts} parts."),
            ));
        }
        let mut children: Vec<Vec<usize>> = vec![Vec::new(); count];
        for (at, node) in scene.nodes.iter().enumerate() {
            if let Some(parent) = node.parent {
                children[parent].push(at);
            }
        }

        let own: Vec<String> = scene
            .shapes
            .iter()
            .map(|shape| shape_hash(&shape.signature))
            .collect();
        // From the leaves up: an assembly's shape is what it is made of.
        let mut shapes = vec![String::new(); count];
        for at in (0..count).rev() {
            shapes[at] = match scene.nodes[at].shape {
                Some(shape) => own[shape].clone(),
                None => {
                    let mut inside: Vec<String> = children[at]
                        .iter()
                        .map(|child| {
                            let place = scene.nodes[*child].local.0.map(|v| {
                                // A ten thousandth of a millimetre, never -0.
                                ((v * 1e4).round() + 0.0).to_string()
                            });
                            format!("{} {}", shapes[*child], place.join(" "))
                        })
                        .collect();
                    inside.sort_unstable();
                    digest("s_", &[inside.join("\n").as_bytes()])
                }
            };
        }
        let mut used: HashMap<&str, usize> = HashMap::new();
        for shape in &shapes {
            *used.entry(shape).or_default() += 1;
        }

        let mut nodes: Vec<Placed> = Vec::with_capacity(count);
        let mut brothers: HashMap<(usize, String), usize> = HashMap::new();
        for (at, node) in scene.nodes.iter().enumerate() {
            let (id, world) = match node.parent {
                // The root's own name is often the file's: leaving it out
                // keeps every id when the file is renamed.
                None => (digest("p_", &[b"root"]), node.local),
                Some(parent) => {
                    let key = if is_generic(&node.name) {
                        format!("shape {}", shapes[at])
                    } else {
                        format!("name {}", node.name)
                    };
                    let turn = brothers.entry((parent, key.clone())).or_default();
                    *turn += 1;
                    let parent = &nodes[parent];
                    let id = digest(
                        "p_",
                        &[
                            parent.id.as_bytes(),
                            key.as_bytes(),
                            turn.to_string().as_bytes(),
                        ],
                    );
                    (id, parent.world.then(&node.local))
                }
            };
            let mut bounds = Box3::default();
            if let Some(shape) = node.shape {
                for p in &scene.shapes[shape].mesh.positions {
                    bounds.add(world.point(wide(*p)));
                }
            }
            nodes.push(Placed {
                id,
                world,
                bounds,
                shape: shapes[at].clone(),
                count: used[shapes[at].as_str()],
                children: std::mem::take(&mut children[at]),
            });
        }
        for at in (1..count).rev() {
            if let Some(parent) = scene.nodes[at].parent {
                let bounds = nodes[at].bounds;
                nodes[parent].bounds.join(&bounds);
            }
        }
        Ok(Outline { nodes })
    }

    pub fn bounds(&self) -> &Box3 {
        &self.nodes[0].bounds
    }

    pub fn tree(&self, scene: &Scene) -> TreeNode {
        self.branch(scene, 0)
    }

    fn branch(&self, scene: &Scene, at: usize) -> TreeNode {
        let (node, placed) = (&scene.nodes[at], &self.nodes[at]);
        let children: Vec<TreeNode> = placed
            .children
            .iter()
            .map(|child| self.branch(scene, *child))
            .collect();
        let volume = match node.shape {
            Some(shape) => scene.shapes[shape]
                .volume
                .map(|volume| volume * placed.world.determinant().abs()),
            // The total only when every part has one.
            None => children.iter().map(|child| child.volume_mm3).sum(),
        };
        TreeNode {
            id: placed.id.clone(),
            kind: if node.shape.is_some() {
                "part"
            } else {
                "assembly"
            },
            name: clean_name(&node.name),
            colour: node
                .colour
                .or_else(|| only_colour(scene, node.shape))
                .map(hex),
            shape: placed.shape.clone(),
            count: placed.count,
            transform: placed.world.0.map(tidy).to_vec(),
            bounds: Bounds::from(&placed.bounds),
            volume_mm3: volume.map(tidy),
            children,
        }
    }

    pub fn mass(&self, scene: &Scene, density: Option<f64>) -> (Mass, Option<Warning>) {
        let (mut area, mut volume, mut weighted) = (0.0, 0.0, [0.0; 3]);
        let mut open = Vec::new();
        for (node, placed) in scene.nodes.iter().zip(&self.nodes) {
            let Some(shape) = node.shape.map(|at| &scene.shapes[at]) else {
                continue;
            };
            let grown = placed.world.determinant().abs();
            area += shape.area * grown.powf(2.0 / 3.0);
            match shape.volume {
                Some(own) => {
                    volume += own * grown;
                    weighted = add(
                        weighted,
                        scale(placed.world.point(shape.centre), own * grown),
                    );
                }
                None => open.push(placed.id.clone()),
            }
        }
        let solid = volume > 0.0;
        let mass = Mass {
            // Cubic millimetres to cubic metres.
            mass_kg: density
                .filter(|_| solid)
                .map(|density| tidy(volume * 1e-9 * density)),
            volume_mm3: solid.then(|| tidy(volume)),
            area_mm2: tidy(area),
            centre_of_gravity: tidy3(if solid {
                scale(weighted, 1.0 / volume)
            } else {
                self.bounds().centre()
            }),
            density_kg_per_m3: density,
        };
        let warning = (!open.is_empty()).then(|| {
            Warning::new(
                "not_closed",
                "Some parts have an open surface. They count for the area, not for the volume and mass.",
            )
            .about(open)
        });
        (mass, warning)
    }
}

/// The colour of a part that has the same one all over.
fn only_colour(scene: &Scene, shape: Option<usize>) -> Option<crate::scene::Rgba> {
    let groups = &scene.shapes[shape?].mesh.groups;
    let first = groups.first()?.colour?;
    groups
        .iter()
        .all(|group| group.colour == Some(first))
        .then_some(first)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::mesh::tests::block;
    use crate::scene::Node;

    pub fn node(parent: Option<usize>, name: &str, at: V3, shape: Option<usize>) -> Node {
        Node {
            parent,
            name: name.to_owned(),
            local: Mat4::translation(at),
            colour: None,
            shape,
        }
    }

    /// A plate with two equal pins and one different one, in two levels.
    pub fn plate_and_pins() -> Scene {
        Scene {
            cad: true,
            shapes: vec![
                block([100.0, 50.0, 10.0]),
                block([5.0, 5.0, 20.0]),
                block([5.0, 5.0, 30.0]),
            ],
            nodes: vec![
                node(None, "Fixture", [0.0; 3], None),
                node(Some(0), "Plate", [0.0; 3], Some(0)),
                node(Some(0), "Pins", [0.0, 0.0, 10.0], None),
                node(Some(2), "Pin", [10.0, 10.0, 0.0], Some(1)),
                node(Some(2), "Pin", [80.0, 10.0, 0.0], Some(1)),
                node(Some(2), "Pin", [40.0, 10.0, 0.0], Some(2)),
            ],
            ..Scene::default()
        }
    }

    #[test]
    fn the_tree_counts_places_and_measures() {
        let scene = plate_and_pins();
        let tree = Outline::of(&scene, 10).unwrap().tree(&scene);
        assert_eq!(tree.kind, "assembly");
        assert_eq!(tree.volume_mm3, Some(51_750.0));
        assert_eq!(
            tree.bounds,
            Bounds {
                min: [0.0; 3],
                max: [100.0, 50.0, 40.0]
            }
        );
        let pins = &tree.children[1].children;
        assert_eq!(
            pins.iter().map(|pin| pin.count).collect::<Vec<_>>(),
            [2, 2, 1]
        );
        assert_eq!(pins[0].shape, pins[1].shape);
        assert_ne!(pins[0].shape, pins[2].shape);
        assert_eq!(pins[0].transform[12..15], [10.0, 10.0, 10.0]);
    }

    fn ids(scene: &Scene) -> Vec<String> {
        Outline::of(scene, 100)
            .unwrap()
            .nodes
            .into_iter()
            .map(|node| node.id)
            .collect()
    }

    #[test]
    fn ids_are_unique_and_never_change() {
        let mut found = ids(&plate_and_pins());
        // Written down on purpose: stored links depend on this recipe.
        assert_eq!(found[1], PLATE_ID);
        found.sort();
        found.dedup();
        assert_eq!(found.len(), 6);
    }
    const PLATE_ID: &str = "p_a4b8d8fc306a0cfe";

    #[test]
    fn moving_reshaping_and_renaming_the_file_keep_the_ids() {
        let before = ids(&plate_and_pins());
        let mut changed = plate_and_pins();
        changed.nodes[0].name = "Fixture rev B".into();
        changed.nodes[4].local = Mat4::translation([70.0, 20.0, 0.0]);
        changed.shapes[0] = block([120.0, 50.0, 10.0]);
        assert_eq!(ids(&changed), before);
        let shape =
            |scene: &Scene, at: usize| Outline::of(scene, 100).unwrap().nodes[at].shape.clone();
        assert_ne!(shape(&changed, 1), shape(&plate_and_pins(), 1));
        assert_ne!(shape(&changed, 2), shape(&plate_and_pins(), 2));
    }

    #[test]
    fn nameless_parts_are_known_by_their_shape() {
        let mut scene = plate_and_pins();
        scene.nodes[3].name = "Solid1".into();
        scene.nodes[5].name = "SOLID 7".into();
        let before = ids(&scene);
        let mut other = scene.clone();
        other.nodes[3].name = "Solid4".into();
        other.nodes[5].name = String::new();
        assert_eq!(ids(&other), before);
    }

    #[test]
    fn mass_and_centre_follow_the_density() {
        let mut scene = plate_and_pins();
        scene.nodes.truncate(2);
        let (mass, warning) = Outline::of(&scene, 9).unwrap().mass(&scene, Some(7850.0));
        assert_eq!(mass.volume_mm3, Some(50_000.0));
        assert_eq!(mass.mass_kg, Some(0.3925));
        assert_eq!(mass.area_mm2, 13_000.0);
        assert_eq!(mass.centre_of_gravity, [50.0, 25.0, 5.0]);
        assert_eq!(warning, None);
        let (mass, _) = Outline::of(&scene, 9).unwrap().mass(&scene, None);
        assert_eq!(mass.mass_kg, None);
    }

    #[test]
    fn an_open_part_is_named_in_a_warning() {
        let mut scene = plate_and_pins();
        scene.shapes[0].volume = None;
        let outline = Outline::of(&scene, 9).unwrap();
        let (mass, warning) = outline.mass(&scene, Some(1000.0));
        assert_eq!(mass.volume_mm3, Some(1750.0));
        assert_eq!(warning.unwrap().part_ids, [outline.nodes[1].id.clone()]);
        assert_eq!(outline.tree(&scene).volume_mm3, None);
    }

    #[test]
    fn the_part_limit_holds() {
        let scene = plate_and_pins();
        assert_eq!(
            Outline::of(&scene, 3).err().unwrap().code,
            Code::TooManyParts
        );
        assert!(Outline::of(&scene, 4).is_ok());
    }
}
