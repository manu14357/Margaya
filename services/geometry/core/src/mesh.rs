use crate::error::{Code, Failure, Outcome};
use crate::math::{Box3, V3, add, cross, dot, length, scale, sub, unit, wide};
use crate::scene::{Group, Mesh, Rgba, Shape};
use std::collections::HashMap;

/// Faces that meet at less than this share a smooth normal (cosine of 35
/// degrees).
const CREASE: f64 = 0.819;

/// Loose triangles read from a mesh file.
#[derive(Debug, Default)]
pub struct Soup {
    pub positions: Vec<[f32; 3]>,
    pub indices: Vec<u32>,
    pub groups: Vec<Group>,
}

impl Soup {
    pub fn push_point(&mut self, p: V3) -> Outcome<u32> {
        let narrow = p.map(|value| value as f32);
        if !narrow.iter().all(|value| value.is_finite()) {
            return Err(Failure::unreadable(
                "The file holds a point without a valid position.",
            ));
        }
        let at = u32::try_from(self.positions.len())
            .map_err(|_| Failure::new(Code::TooManyTriangles, "The mesh has too many points."))?;
        self.positions.push(narrow);
        Ok(at)
    }

    /// Adds a triangle to the last group, or starts one with this colour.
    pub fn push_triangle(&mut self, corners: [u32; 3], colour: Option<Rgba>) {
        match self.groups.last_mut() {
            Some(group) if group.colour == colour => group.count += 3,
            _ => self.groups.push(Group {
                colour,
                first: self.indices.len(),
                count: 3,
            }),
        }
        self.indices.extend(corners);
    }

    /// Joins equal points, drops triangles without an area, and gives every
    /// corner a normal that is smooth across soft edges and sharp at hard ones.
    pub fn finish(self) -> Outcome<Shape> {
        let mut places: HashMap<[u32; 3], u32> = HashMap::with_capacity(self.positions.len());
        let mut points: Vec<[f32; 3]> = Vec::new();
        let weld: Vec<u32> = self
            .positions
            .iter()
            .map(|p| {
                // Adding zero makes -0 and 0 the same point.
                let key = p.map(|value| (value + 0.0).to_bits());
                *places.entry(key).or_insert_with(|| {
                    points.push(*p);
                    points.len() as u32 - 1
                })
            })
            .collect();
        drop(places);

        let mut faces: Vec<[u32; 3]> = Vec::with_capacity(self.indices.len() / 3);
        let mut groups: Vec<Group> = Vec::new();
        for group in &self.groups {
            let first = faces.len() * 3;
            for corner in self.indices[group.first..group.first + group.count]
                .as_chunks::<3>()
                .0
            {
                let face = [corner[0], corner[1], corner[2]].map(|at| weld[at as usize]);
                let [a, b, c] = face.map(|at| wide(points[at as usize]));
                if length(cross(sub(b, a), sub(c, a))) > 0.0 {
                    faces.push(face);
                }
            }
            let count = faces.len() * 3 - first;
            if count > 0 {
                groups.push(Group {
                    colour: group.colour,
                    first,
                    count,
                });
            }
        }
        if faces.is_empty() {
            return Err(Failure::new(
                Code::Empty,
                "The file has no surfaces to show.",
            ));
        }

        let measured = measure(&points, &faces);
        let mut mesh = crease(&points, &faces);
        mesh.groups = groups;
        let mut shape = Shape {
            mesh,
            area: measured.area,
            volume: measured.volume,
            centre: measured.centre,
            ..Shape::default()
        };
        shape.signature = signature(&shape, points.len());
        Ok(shape)
    }
}

pub struct Measured {
    pub area: f64,
    pub volume: Option<f64>,
    pub centre: V3,
}

pub fn measure(points: &[[f32; 3]], faces: &[[u32; 3]]) -> Measured {
    let mut bounds = Box3::default();
    for p in points {
        bounds.add(wide(*p));
    }
    // From the middle of the part, so a part far from zero loses no digits.
    let middle = bounds.centre();
    let (mut area, mut volume, mut weighted) = (0.0, 0.0, [0.0; 3]);
    for face in faces {
        let [a, b, c] = face.map(|at| sub(wide(points[at as usize]), middle));
        area += length(cross(sub(b, a), sub(c, a))) / 2.0;
        let piece = dot(a, cross(b, c)) / 6.0;
        volume += piece;
        weighted = add(weighted, scale(add(a, add(b, c)), piece / 4.0));
    }
    let solid = is_closed(faces) && volume.abs() > 1e-12;
    Measured {
        area,
        volume: solid.then_some(volume.abs()),
        centre: if solid {
            add(middle, scale(weighted, 1.0 / volume))
        } else {
            middle
        },
    }
}

/// True when every edge is used as often one way as the other: no holes.
fn is_closed(faces: &[[u32; 3]]) -> bool {
    let mut edges: Vec<(u32, u32, i8)> = Vec::with_capacity(faces.len() * 3);
    for [a, b, c] in faces {
        for (from, to) in [(*a, *b), (*b, *c), (*c, *a)] {
            edges.push(if from < to {
                (from, to, 1)
            } else {
                (to, from, -1)
            });
        }
    }
    edges.sort_unstable_by_key(|(low, high, _)| (*low, *high));
    edges
        .chunk_by(|a, b| (a.0, a.1) == (b.0, b.1))
        .all(|same| same.iter().map(|(_, _, way)| *way as i64).sum::<i64>() == 0)
}

fn crease(points: &[[f32; 3]], faces: &[[u32; 3]]) -> Mesh {
    /// The normals already made at one point: which way each looks, what is
    /// summed up so far, and the new vertex.
    struct Side {
        seed: V3,
        sum: V3,
        vertex: u32,
    }
    let mut sides: Vec<Vec<Side>> = Vec::new();
    sides.resize_with(points.len(), Vec::new);
    let mut mesh = Mesh {
        indices: Vec::with_capacity(faces.len() * 3),
        ..Mesh::default()
    };
    for face in faces {
        let [a, b, c] = face.map(|at| wide(points[at as usize]));
        // As long as twice the area, so big faces weigh more.
        let weighted = cross(sub(b, a), sub(c, a));
        let looks = unit(weighted).unwrap_or([0.0, 0.0, 1.0]);
        for at in face {
            let here = &mut sides[*at as usize];
            let vertex = match here.iter_mut().find(|side| dot(side.seed, looks) > CREASE) {
                Some(side) => {
                    side.sum = add(side.sum, weighted);
                    side.vertex
                }
                None => {
                    let vertex = mesh.positions.len() as u32;
                    mesh.positions.push(points[*at as usize]);
                    here.push(Side {
                        seed: looks,
                        sum: weighted,
                        vertex,
                    });
                    vertex
                }
            };
            mesh.indices.push(vertex);
        }
    }
    mesh.normals = vec![[0.0, 0.0, 1.0]; mesh.positions.len()];
    for side in sides.iter().flatten() {
        let normal = unit(side.sum).unwrap_or(side.seed);
        mesh.normals[side.vertex as usize] = normal.map(|value| value as f32);
    }
    mesh
}

pub fn bounds_of(mesh: &Mesh) -> Box3 {
    let mut bounds = Box3::default();
    for p in &mesh.positions {
        bounds.add(wide(*p));
    }
    bounds
}

/// What tells one mesh from another without looking at the triangle order:
/// two counts, then lengths.
fn signature(shape: &Shape, points: usize) -> Vec<f64> {
    let bounds = bounds_of(&shape.mesh);
    let mut numbers = vec![
        shape.mesh.triangles() as f64,
        points as f64,
        shape.area.sqrt(),
        shape.volume.unwrap_or(0.0).cbrt(),
    ];
    numbers.extend(shape.centre);
    numbers.extend(bounds.min);
    numbers.extend(bounds.max);
    numbers
}

/// The box shown for a part that could not be meshed.
pub fn box_mesh(bounds: &Box3) -> Mesh {
    let mut mesh = Mesh::default();
    for axis in 0..3 {
        let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
        for (side, looks) in [(bounds.min, -1.0f32), (bounds.max, 1.0)] {
            let first = mesh.positions.len() as u32;
            for (at_u, at_v) in [(0, 0), (1, 0), (1, 1), (0, 1)] {
                let mut p = side;
                p[u] = if at_u == 0 {
                    bounds.min[u]
                } else {
                    bounds.max[u]
                };
                p[v] = if at_v == 0 {
                    bounds.min[v]
                } else {
                    bounds.max[v]
                };
                mesh.positions.push(p.map(|value| value as f32));
                let mut normal = [0.0; 3];
                normal[axis] = looks;
                mesh.normals.push(normal);
            }
            let turn = if looks > 0.0 {
                [0, 1, 2, 0, 2, 3]
            } else {
                [0, 2, 1, 0, 3, 2]
            };
            mesh.indices.extend(turn.map(|corner| first + corner));
        }
    }
    mesh.groups.push(Group {
        colour: None,
        first: 0,
        count: mesh.indices.len(),
    });
    mesh
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A box from the origin as loose triangles, for the other tests too.
    pub fn block(size: V3) -> Shape {
        let mesh = box_mesh(&Box3 {
            min: [0.0; 3],
            max: size,
        });
        let mut soup = Soup::default();
        for p in &mesh.positions {
            soup.push_point(wide(*p)).unwrap();
        }
        for corner in mesh.indices.as_chunks::<3>().0 {
            soup.push_triangle([corner[0], corner[1], corner[2]], None);
        }
        soup.finish().unwrap()
    }

    #[test]
    fn a_box_has_its_volume_area_centre_and_hard_edges() {
        let shape = block([10.0, 20.0, 30.0]);
        assert!((shape.volume.unwrap() - 6000.0).abs() < 1e-6);
        assert!((shape.area - 2200.0).abs() < 1e-6);
        assert!(length(sub(shape.centre, [5.0, 10.0, 15.0])) < 1e-9);
        assert_eq!(shape.mesh.triangles(), 12);
        assert_eq!(shape.mesh.positions.len(), 24);
    }

    #[test]
    fn an_open_box_has_no_volume() {
        let whole = block([1.0; 3]);
        let mut soup = Soup::default();
        for p in &whole.mesh.positions {
            soup.push_point(wide(*p)).unwrap();
        }
        for corner in whole.mesh.indices.as_chunks::<3>().0.iter().skip(1) {
            soup.push_triangle([corner[0], corner[1], corner[2]], None);
        }
        let open = soup.finish().unwrap();
        assert_eq!(open.volume, None);
        assert!((open.area - 5.5).abs() < 1e-6);
    }

    #[test]
    fn a_far_away_part_keeps_its_volume() {
        let mut soup = Soup::default();
        let near = block([8.0; 3]);
        for p in &near.mesh.positions {
            soup.push_point(add(wide(*p), [1e6, -1e6, 1e6])).unwrap();
        }
        for corner in near.mesh.indices.as_chunks::<3>().0 {
            soup.push_triangle([corner[0], corner[1], corner[2]], None);
        }
        assert!((soup.finish().unwrap().volume.unwrap() - 512.0).abs() < 1e-3);
    }

    #[test]
    fn bad_points_and_empty_meshes_are_refused() {
        let mut soup = Soup::default();
        assert_eq!(
            soup.push_point([f64::NAN, 0.0, 0.0]).unwrap_err().code,
            Code::Unreadable
        );
        assert_eq!(
            soup.push_point([1e300, 0.0, 0.0]).unwrap_err().code,
            Code::Unreadable
        );
        assert_eq!(Soup::default().finish().unwrap_err().code, Code::Empty);
    }
}
