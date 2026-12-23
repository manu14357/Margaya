//! The calls into meshoptimizer. Every slice it reads was made by this crate:
//! the indices are in range, because a `Mesh` holds only checked ones.

use meshopt::ffi;
use std::ffi::c_void;

/// Bits of a position kept by the encoder: 0.004 mm on a one metre part.
const POSITION_BITS: i32 = 18;
/// Browsers decode version 0 of the vertex format.
const VERTEX_VERSION: i32 = 0;

fn vertices<T>(data: &[T]) -> Vec<u8> {
    let size = size_of::<T>();
    // SAFETY: the bound is what the encoder asks for, and it writes no more.
    unsafe {
        let mut out = vec![0u8; ffi::meshopt_encodeVertexBufferBound(data.len(), size)];
        let used = ffi::meshopt_encodeVertexBufferLevel(
            out.as_mut_ptr(),
            out.len(),
            data.as_ptr().cast::<c_void>(),
            data.len(),
            size,
            2,
            VERTEX_VERSION,
        );
        out.truncate(used);
        out
    }
}

/// The packed positions, and what a reader gets back from them.
pub fn positions(data: &[[f32; 3]]) -> (Vec<u8>, Vec<[f32; 3]>) {
    let mut filtered = vec![[0u32; 3]; data.len()];
    // SAFETY: source and target both hold `len` items of 12 bytes.
    unsafe {
        ffi::meshopt_encodeFilterExp(
            filtered.as_mut_ptr().cast::<c_void>(),
            data.len(),
            12,
            POSITION_BITS,
            data.as_ptr().cast::<f32>(),
            ffi::meshopt_EncodeExpMode_meshopt_EncodeExpSharedVector,
        );
    }
    let bytes = vertices(&filtered);
    // SAFETY: decodes in place, `len` items of 12 bytes.
    unsafe {
        ffi::meshopt_decodeFilterExp(filtered.as_mut_ptr().cast::<c_void>(), data.len(), 12);
    }
    let decoded = filtered
        .into_iter()
        .map(|p| p.map(f32::from_bits))
        .collect();
    (bytes, decoded)
}

pub fn normals(data: &[[f32; 3]]) -> Vec<u8> {
    let wide: Vec<[f32; 4]> = data.iter().map(|n| [n[0], n[1], n[2], 0.0]).collect();
    let mut filtered = vec![[0i8; 4]; data.len()];
    // SAFETY: `len` items of 4 floats in, `len` items of 4 bytes out.
    unsafe {
        ffi::meshopt_encodeFilterOct(
            filtered.as_mut_ptr().cast::<c_void>(),
            data.len(),
            4,
            8,
            wide.as_ptr().cast::<f32>(),
        );
    }
    vertices(&filtered)
}

pub fn indices(data: &[u32], vertices: usize, faces: bool) -> Vec<u8> {
    // SAFETY: the bound is what the encoder asks for, and it writes no more.
    unsafe {
        let bound = if faces {
            ffi::meshopt_encodeIndexBufferBound(data.len(), vertices)
        } else {
            ffi::meshopt_encodeIndexSequenceBound(data.len(), vertices)
        };
        let mut out = vec![0u8; bound];
        let used = if faces {
            ffi::meshopt_encodeIndexBuffer(out.as_mut_ptr(), bound, data.as_ptr(), data.len())
        } else {
            ffi::meshopt_encodeIndexSequence(out.as_mut_ptr(), bound, data.as_ptr(), data.len())
        };
        out.truncate(used);
        out
    }
}

/// The same triangles in an order a graphics card draws faster.
pub fn for_drawing(data: &[u32], positions: &[[f32; 3]]) -> Vec<u32> {
    let mut near = vec![0u32; data.len()];
    let mut out = vec![0u32; data.len()];
    // SAFETY: both targets hold as many indices as the source.
    unsafe {
        ffi::meshopt_optimizeVertexCache(
            near.as_mut_ptr(),
            data.as_ptr(),
            data.len(),
            positions.len(),
        );
        ffi::meshopt_optimizeOverdraw(
            out.as_mut_ptr(),
            near.as_ptr(),
            near.len(),
            positions.as_ptr().cast::<f32>(),
            positions.len(),
            12,
            1.05,
        );
    }
    out
}

/// Fewer triangles for the same surface, about `target` indices.
pub fn simplify(data: &[u32], positions: &[[f32; 3]], target: usize) -> Vec<u32> {
    let mut out = vec![0u32; data.len()];
    // SAFETY: the target holds as many indices as the source.
    let used = unsafe {
        ffi::meshopt_simplify(
            out.as_mut_ptr(),
            data.as_ptr(),
            data.len(),
            positions.as_ptr().cast::<f32>(),
            positions.len(),
            12,
            target,
            1.0,
            0,
            std::ptr::null_mut(),
        )
    };
    out.truncate(used);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positions_come_back_almost_exact() {
        let data: Vec<[f32; 3]> = (0..500)
            .map(|at| [at as f32 * 1.234_567, 1000.0 - at as f32, 0.001])
            .collect();
        let (bytes, back) = positions(&data);
        assert!(bytes.len() < data.len() * 12);
        for (a, b) in data.iter().zip(&back) {
            assert!((0..3).all(|axis| (a[axis] - b[axis]).abs() < 0.005));
        }
    }

    #[test]
    fn indices_come_back_as_the_same_triangles() {
        let data = [0u32, 1, 2, 2, 1, 3, 4, 5, 6];
        let bytes = indices(&data, 7, true);
        let mut back = [0u32; 9];
        // SAFETY: the target holds nine indices of four bytes.
        let failed = unsafe {
            ffi::meshopt_decodeIndexBuffer(
                back.as_mut_ptr().cast::<c_void>(),
                9,
                4,
                bytes.as_ptr(),
                bytes.len(),
            )
        };
        assert_eq!(failed, 0);
        for (was, is) in data.as_chunks::<3>().0.iter().zip(back.as_chunks::<3>().0) {
            // The encoder may start a triangle at another corner.
            assert!((0..3).any(|turn| (0..3).all(|at| was[at] == is[(at + turn) % 3])));
        }
    }
}
