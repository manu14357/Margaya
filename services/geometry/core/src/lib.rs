//! Everything the geometry service does that needs no CAD kernel: reading mesh
//! files, naming parts, writing the web model, drawing the picture, checking
//! requests. It builds and tests without OpenCASCADE or FCL.

pub mod access;
pub mod bvh;
mod codec;
pub mod contract;
pub mod error;
pub mod glb;
pub mod interference;
pub mod limits;
pub mod math;
pub mod mesh;
pub mod outline;
pub mod picture;
pub mod pmi;
pub mod read_gltf;
pub mod read_obj;
pub mod read_stl;
pub mod scene;
pub mod sniff;
