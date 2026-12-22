use crate::error::{Failure, Outcome};
use crate::math::Mat4;
use crate::mesh::Soup;
use crate::read_stl::{too_many_triangles, unit_assumed};
use crate::scene::{Node, Scene, clean_name};
use std::collections::HashMap;

/// Each `o` or `g` becomes a part. The material file is separate from the
/// model, so the parts have no colour.
pub fn read_obj(bytes: &[u8], name: &str, most_triangles: usize) -> Outcome<Scene> {
    let text = String::from_utf8_lossy(bytes);
    let mut points: Vec<[f64; 3]> = Vec::new();
    let mut parts: Vec<(String, Soup, HashMap<usize, u32>)> = Vec::new();
    let mut known: HashMap<String, usize> = HashMap::new();
    let mut current = String::new();
    let mut open: Option<usize> = None;
    let mut triangles = 0;
    for line in text.lines() {
        let mut words = line.split_ascii_whitespace();
        match words.next() {
            Some("v") => {
                let mut p = [0.0; 3];
                for value in &mut p {
                    *value = words
                        .next()
                        .and_then(|word| word.parse().ok())
                        .ok_or_else(|| Failure::unreadable("The OBJ file has a broken point."))?;
                }
                points.push(p);
            }
            Some("o" | "g") => {
                current = clean_name(line.trim_start()[1..].trim());
                open = None;
            }
            Some("f") => {
                let corners = words
                    .map(|word| corner(word, points.len()))
                    .collect::<Option<Vec<usize>>>()
                    .filter(|corners| corners.len() >= 3)
                    .ok_or_else(|| Failure::unreadable("The OBJ file has a broken face."))?;
                triangles += corners.len() - 2;
                if triangles > most_triangles {
                    return Err(too_many_triangles(most_triangles));
                }
                // A name that comes back continues its part.
                let part = *open.get_or_insert_with(|| {
                    *known.entry(current.clone()).or_insert_with(|| {
                        parts.push((current.clone(), Soup::default(), HashMap::new()));
                        parts.len() - 1
                    })
                });
                let (_, soup, used) = &mut parts[part];
                let mut placed = Vec::with_capacity(corners.len());
                for at in corners {
                    placed.push(match used.get(&at) {
                        Some(there) => *there,
                        None => {
                            let new = soup.push_point(points[at])?;
                            used.insert(at, new);
                            new
                        }
                    });
                }
                for at in 1..placed.len() - 1 {
                    soup.push_triangle([placed[0], placed[at], placed[at + 1]], None);
                }
            }
            _ => {}
        }
    }

    let mut scene = Scene {
        warnings: vec![unit_assumed()],
        ..Scene::default()
    };
    let single = parts.len() == 1;
    if !single {
        scene.nodes.push(node(None, name.to_owned(), None));
    }
    for (own, soup, _) in parts {
        // A group of faces without an area is nothing to show.
        let Ok(shape) = soup.finish() else { continue };
        scene.shapes.push(shape);
        let own = if own.is_empty() { name.to_owned() } else { own };
        let shape = Some(scene.shapes.len() - 1);
        scene
            .nodes
            .push(node(if single { None } else { Some(0) }, own, shape));
    }
    if scene.shapes.is_empty() {
        return Err(Failure::new(
            crate::error::Code::Empty,
            "The file has no surfaces to show.",
        ));
    }
    Ok(scene)
}

fn node(parent: Option<usize>, name: String, shape: Option<usize>) -> Node {
    Node {
        parent,
        name,
        local: Mat4::IDENTITY,
        colour: None,
        shape,
    }
}

/// `7/1/3`, `7//3`, `7`, or counted back from the last point: `-1`.
fn corner(word: &str, points: usize) -> Option<usize> {
    let at: i64 = word.split('/').next()?.parse().ok()?;
    let at = if at < 0 { points as i64 + at } else { at - 1 };
    (0..points as i64).contains(&at).then_some(at as usize)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::Code;

    const TWO: &str = "v 0 0 0\nv 4 0 0\nv 4 4 0\nv 0 4 0\nv 0 0 5\n\
        o Base\nf 1/1/1 2//2 3 4\no Wall\nf -5 -4 -1\no Base\nf 1 2 5\n";

    #[test]
    fn groups_become_parts_and_faces_are_split() {
        let scene = read_obj(TWO.as_bytes(), "file", 100).unwrap();
        let names: Vec<_> = scene.nodes.iter().map(|node| node.name.as_str()).collect();
        assert_eq!(names, ["file", "Base", "Wall"]);
        assert_eq!(scene.shapes[0].mesh.triangles(), 3);
        assert_eq!(scene.shapes[0].area, 26.0);
    }

    #[test]
    fn a_face_beyond_the_points_is_refused() {
        let bad = "v 0 0 0\nv 1 0 0\nf 1 2 3\n";
        assert_eq!(
            read_obj(bad.as_bytes(), "x", 9).unwrap_err().code,
            Code::Unreadable
        );
        assert_eq!(
            read_obj(b"v 0 0 0\n", "x", 9).unwrap_err().code,
            Code::Empty
        );
    }

    #[test]
    fn the_triangle_limit_holds() {
        assert_eq!(
            read_obj(TWO.as_bytes(), "x", 3).unwrap_err().code,
            Code::TooManyTriangles
        );
    }
}
