use crate::error::{Code, Failure, Outcome};
use crate::math::Mat4;
use crate::mesh::Soup;
use crate::scene::{Node, Scene, Warning, clean_name};

pub fn unit_assumed() -> Warning {
    Warning::new(
        "unit_assumed",
        "The file does not say its unit. Millimetres are assumed.",
    )
}

pub fn too_many_triangles(most: usize) -> Failure {
    Failure::new(
        Code::TooManyTriangles,
        format!("The model has more than {most} triangles."),
    )
}

/// `name` is used when the file gives none.
pub fn read_stl(bytes: &[u8], name: &str, most_triangles: usize) -> Outcome<Scene> {
    let count = bytes
        .get(80..84)
        .map(|count| u32::from_le_bytes(count.try_into().unwrap()) as usize)
        .filter(|count| *count > 0 && bytes.len() as u64 == 84 + *count as u64 * 50);
    let (soup, own_name) = match count {
        Some(count) if count > most_triangles => return Err(too_many_triangles(most_triangles)),
        Some(_) => (read_binary(bytes)?, None),
        None => read_text(bytes, most_triangles)?,
    };
    let shape = soup.finish()?;
    let name = own_name
        .filter(|own| !own.is_empty())
        .unwrap_or_else(|| name.to_owned());
    Ok(Scene {
        shapes: vec![shape],
        nodes: vec![Node {
            parent: None,
            name,
            local: Mat4::IDENTITY,
            colour: None,
            shape: Some(0),
        }],
        warnings: vec![unit_assumed()],
        ..Scene::default()
    })
}

fn read_binary(bytes: &[u8]) -> Outcome<Soup> {
    let mut soup = Soup::default();
    for record in bytes[84..].as_chunks::<50>().0 {
        let mut corners = [0u32; 3];
        for (at, corner) in corners.iter_mut().enumerate() {
            let number = |axis: usize| {
                let from = 12 + at * 12 + axis * 4;
                f32::from_le_bytes(record[from..from + 4].try_into().unwrap()) as f64
            };
            *corner = soup.push_point([number(0), number(1), number(2)])?;
        }
        soup.push_triangle(corners, None);
    }
    Ok(soup)
}

fn read_text(bytes: &[u8], most_triangles: usize) -> Outcome<(Soup, Option<String>)> {
    let text = String::from_utf8_lossy(bytes);
    let name = text
        .lines()
        .next()
        .and_then(|line| line.trim().strip_prefix("solid"))
        .map(clean_name);
    let mut soup = Soup::default();
    let mut corners = Vec::with_capacity(3);
    let mut words = text.split_ascii_whitespace();
    while let Some(word) = words.next() {
        match word {
            "vertex" => {
                let mut p = [0.0; 3];
                for value in &mut p {
                    *value = words
                        .next()
                        .and_then(|word| word.parse::<f64>().ok())
                        .ok_or_else(|| Failure::unreadable("The STL text has a broken vertex."))?;
                }
                corners.push(soup.push_point(p)?);
            }
            "endloop" => {
                if let [a, b, c] = corners[..] {
                    soup.push_triangle([a, b, c], None);
                } else {
                    return Err(Failure::unreadable(
                        "The STL text has a face without 3 corners.",
                    ));
                }
                corners.clear();
                if soup.indices.len() / 3 > most_triangles {
                    return Err(too_many_triangles(most_triangles));
                }
            }
            _ => {}
        }
    }
    Ok((soup, name))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::block;

    fn binary(size: f64) -> Vec<u8> {
        let mesh = block([size; 3]).mesh;
        let mut bytes = vec![0u8; 80];
        bytes.extend((mesh.triangles() as u32).to_le_bytes());
        for corners in mesh.indices.as_chunks::<3>().0 {
            bytes.extend([0u8; 12]);
            for at in corners {
                for value in mesh.positions[*at as usize] {
                    bytes.extend(value.to_le_bytes());
                }
            }
            bytes.extend([0u8; 2]);
        }
        bytes
    }

    #[test]
    fn a_binary_box_is_read() {
        let scene = read_stl(&binary(10.0), "box", 100).unwrap();
        assert!((scene.shapes[0].volume.unwrap() - 1000.0).abs() < 1e-6);
        assert_eq!(scene.nodes[0].name, "box");
        assert_eq!(scene.warnings[0].code, "unit_assumed");
    }

    #[test]
    fn a_text_face_is_read_with_its_name() {
        let text = "solid My  part\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 2 0 0\nvertex 0 2 0\nendloop\nendfacet\nendsolid";
        let scene = read_stl(text.as_bytes(), "x", 100).unwrap();
        assert_eq!(scene.nodes[0].name, "My part");
        assert_eq!(scene.shapes[0].area, 2.0);
        assert_eq!(scene.shapes[0].volume, None);
    }

    #[test]
    fn broken_and_oversized_files_are_refused() {
        let broken = b"solid x\nfacet normal 0 0 1 outer loop vertex 1 2 z endloop";
        assert_eq!(read_stl(broken, "x", 9).unwrap_err().code, Code::Unreadable);
        assert_eq!(
            read_stl(&binary(1.0), "x", 11).unwrap_err().code,
            Code::TooManyTriangles
        );
        assert_eq!(
            read_stl(b"solid x\nendsolid", "x", 9).unwrap_err().code,
            Code::Empty
        );
    }
}
