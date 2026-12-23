use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Step,
    Iges,
    Brep,
    Stl,
    Obj,
    Gltf,
}

/// How much of the start of a file `sniff` wants to see.
pub const HEAD_BYTES: usize = 64 * 1024;

/// What a file is, from its first bytes and its length. The name decides only
/// for OBJ, which has no mark of its own, and is never enough alone.
pub fn sniff(head: &[u8], length: u64, file_name: &str) -> Option<Format> {
    if head.starts_with(b"glTF") {
        return Some(Format::Gltf);
    }
    if binary_stl(head, length) {
        return Some(Format::Stl);
    }
    let text = String::from_utf8_lossy(&head[..head.len().min(HEAD_BYTES)]);
    let text = text.trim_start_matches('\u{feff}').trim_start();
    let begin: String = text.chars().take(400).collect();
    if begin.contains("ISO-10303-21") {
        return Some(Format::Step);
    }
    if begin.contains("DBRep_DrawableShape") || begin.contains("CASCADE Topology V") {
        return Some(Format::Brep);
    }
    if begin.starts_with('{') && text.contains("\"asset\"") {
        return Some(Format::Gltf);
    }
    if begin.starts_with("solid") && text.contains("facet") {
        return Some(Format::Stl);
    }
    if iges(head) {
        return Some(Format::Iges);
    }
    if file_name.to_ascii_lowercase().ends_with(".obj") && looks_like_obj(text) {
        return Some(Format::Obj);
    }
    None
}

fn binary_stl(head: &[u8], length: u64) -> bool {
    let Some(count) = head.get(80..84) else {
        return false;
    };
    let count = u32::from_le_bytes(count.try_into().unwrap()) as u64;
    count > 0 && length == 84 + count * 50
}

/// An IGES line has 80 columns: a section letter in column 73, then a number.
fn iges(head: &[u8]) -> bool {
    let Some(line) = head.get(..80) else {
        return false;
    };
    line[72] == b'S'
        && line[73..80]
            .iter()
            .all(|b| b.is_ascii_digit() || *b == b' ')
}

fn looks_like_obj(text: &str) -> bool {
    text.lines().take(2000).any(|line| {
        let mut words = line.split_ascii_whitespace();
        words.next() == Some("v")
            && words.clone().count() >= 3
            && words.take(3).all(|word| word.parse::<f64>().is_ok())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bytes_decide_not_the_name() {
        let step = b"\xef\xbb\xbfISO-10303-21;\nHEADER;";
        assert_eq!(sniff(step, 24, "model.stl"), Some(Format::Step));
        assert_eq!(
            sniff(b"glTF\x02\0\0\0", 8, "model.step"),
            Some(Format::Gltf)
        );
        assert_eq!(sniff(b"{ \"asset\": {} }", 15, "x"), Some(Format::Gltf));
        assert_eq!(
            sniff(b"solid a\nfacet normal 0 0 1", 26, "x"),
            Some(Format::Stl)
        );
        assert_eq!(sniff(b"hello world", 11, "model.step"), None);
        assert_eq!(sniff(b"", 0, "model.obj"), None);
    }

    #[test]
    fn a_binary_stl_is_known_by_its_length() {
        let mut head = b"solid made by a tool that writes binary".to_vec();
        head.resize(80, b' ');
        head.extend(2u32.to_le_bytes());
        head.resize(184, 0);
        assert_eq!(sniff(&head, 184, "x"), Some(Format::Stl));
        assert_eq!(sniff(&head, 185, "x"), None);
    }

    #[test]
    fn iges_is_known_by_its_columns() {
        let line = format!("{:<72}S      1\n", "Made by hand");
        assert_eq!(sniff(line.as_bytes(), 81, "x.igs"), Some(Format::Iges));
    }

    #[test]
    fn obj_needs_both_the_name_and_a_point() {
        assert_eq!(sniff(b"# x\nv 0 0 1\n", 12, "a.OBJ"), Some(Format::Obj));
        assert_eq!(sniff(b"# x\nv 0 0 1\n", 12, "a.txt"), None);
        assert_eq!(sniff(b"nothing", 7, "a.obj"), None);
    }
}
