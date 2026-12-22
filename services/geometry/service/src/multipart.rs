use sha2::{Digest, Sha256};

/// One part of a `multipart/form-data` answer.
pub struct Part {
    pub name: &'static str,
    pub kind: &'static str,
    /// Files have a file name; the result is a plain field.
    pub file: bool,
    pub bytes: Vec<u8>,
}

/// The content type and the body. The boundary is a hash of the content, so
/// the content cannot hold it.
pub fn write(parts: &[Part]) -> (String, Vec<u8>) {
    let mut hash = Sha256::new();
    for part in parts {
        hash.update(&part.bytes);
    }
    let mark: String = hash.finalize()[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let boundary = format!("margaya-{mark}");
    let size: usize = parts.iter().map(|part| part.bytes.len() + 200).sum();
    let mut body = Vec::with_capacity(size + 60);
    for part in parts {
        let file = if part.file {
            format!("; filename=\"{}\"", part.name)
        } else {
            String::new()
        };
        body.extend(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"{}\"{file}\r\nContent-Type: {}\r\n\r\n",
                part.name, part.kind
            )
            .into_bytes(),
        );
        body.extend(&part.bytes);
        body.extend(b"\r\n");
    }
    body.extend(format!("--{boundary}--\r\n").into_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parts_stand_between_boundaries() {
        let part = |name, file, bytes: &[u8]| Part {
            name,
            kind: "x/y",
            file,
            bytes: bytes.to_vec(),
        };
        let (kind, body) = write(&[
            part("result", false, b"{}"),
            part("a.glb", true, b"\r\n--\0"),
        ]);
        let boundary = kind.split_once("boundary=").unwrap().1;
        let expected = format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"result\"\r\nContent-Type: x/y\r\n\r\n{{}}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"a.glb\"; filename=\"a.glb\"\r\nContent-Type: x/y\r\n\r\n\r\n--\0\r\n--{boundary}--\r\n"
        );
        assert_eq!(body, expected.into_bytes());
    }
}
