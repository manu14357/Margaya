use crate::error::{Failure, Outcome};
use crate::limits::Lower;
use crate::math::{V3, unit};
use crate::outline::{Bounds, Mass, TreeNode};
use crate::pmi::Item;
use crate::scene::Warning;
use crate::sniff::Format;
use serde::{Deserialize, Serialize};

pub const MOST_PAIRS: usize = 20_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Output {
    Glb,
    Tree,
    Thumbnail,
    Pmi,
    Mass,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConvertRequest {
    pub source_url: String,
    pub file_name: String,
    pub outputs: Vec<Output>,
    pub density_kg_per_m3: Option<f64>,
    #[serde(default)]
    pub limits: Lower,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InterferenceRequest {
    pub source_url: String,
    #[serde(default)]
    pub file_name: String,
    pub pairs: Option<Vec<(String, String)>>,
    pub motion: Option<Motion>,
    #[serde(default)]
    pub limits: Lower,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Motion {
    pub part_ids: Vec<String>,
    pub direction: V3,
    pub distance_mm: f64,
}

/// What the job's own process is asked to do.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Task {
    Convert {
        outputs: Vec<Output>,
        density: Option<f64>,
    },
    Interference {
        pairs: Option<Vec<(String, String)>>,
        motion: Option<Motion>,
    },
}

impl ConvertRequest {
    pub fn task(&self) -> Outcome<Task> {
        if self.outputs.is_empty() {
            return Err(Failure::bad_request(
                "outputs must name at least one output.",
            ));
        }
        if self
            .density_kg_per_m3
            .is_some_and(|value| !(value > 0.0 && value <= 100_000.0))
        {
            return Err(Failure::bad_request(
                "densityKgPerM3 must be more than 0 and at most 100000.",
            ));
        }
        Ok(Task::Convert {
            outputs: self.outputs.clone(),
            density: self.density_kg_per_m3,
        })
    }
}

impl InterferenceRequest {
    pub fn task(&self) -> Outcome<Task> {
        if self
            .pairs
            .as_ref()
            .is_some_and(|pairs| pairs.len() > MOST_PAIRS)
        {
            return Err(Failure::bad_request(format!(
                "pairs may hold at most {MOST_PAIRS}."
            )));
        }
        if let Some(motion) = &self.motion {
            if motion.part_ids.is_empty() {
                return Err(Failure::bad_request(
                    "motion.partIds must name at least one part.",
                ));
            }
            if unit(motion.direction).is_none() {
                return Err(Failure::bad_request("motion.direction must not be zero."));
            }
            if !(motion.distance_mm > 0.0 && motion.distance_mm <= 1e6) {
                return Err(Failure::bad_request(
                    "motion.distanceMm must be more than 0 and at most 1000000.",
                ));
            }
        }
        Ok(Task::Interference {
            pairs: self.pairs.clone(),
            motion: self.motion.clone(),
        })
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Timings {
    pub download_ms: u64,
    pub read_ms: u64,
    pub mesh_ms: u64,
    pub write_ms: u64,
    pub total_ms: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Converted {
    pub format: Format,
    pub unit: &'static str,
    pub source_unit: Option<String>,
    pub bounds: Bounds,
    pub part_count: usize,
    pub triangles: usize,
    pub tree: Option<TreeNode>,
    pub pmi: Option<Vec<Item>>,
    pub mass: Option<Mass>,
    pub warnings: Vec<Warning>,
    pub timings: Timings,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Contact {
    pub a: String,
    pub b: String,
    pub depth_mm: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at_mm: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checked {
    pub contacts: Vec<Contact>,
    pub checked_pairs: usize,
    pub truncated: bool,
    pub tolerance_mm: f64,
    pub warnings: Vec<Warning>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrong_requests_are_refused() {
        let convert = |text: &str| {
            serde_json::from_str::<ConvertRequest>(text)
                .map_err(|_| ())
                .and_then(|request| request.task().map_err(|_| ()))
        };
        assert!(convert(r#"{"sourceUrl":"x","fileName":"a","outputs":["glb","mass"]}"#).is_ok());
        for wrong in [
            r#"{"sourceUrl":"x","fileName":"a","outputs":[]}"#,
            r#"{"sourceUrl":"x","fileName":"a","outputs":["pdf"]}"#,
            r#"{"sourceUrl":"x","fileName":"a","outputs":["glb"],"extra":1}"#,
            r#"{"sourceUrl":"x","fileName":"a","outputs":["mass"],"densityKgPerM3":-1}"#,
            r#"{"fileName":"a","outputs":["glb"]}"#,
        ] {
            assert!(convert(wrong).is_err(), "{wrong}");
        }
        let motion = |text: &str| {
            let text = format!(r#"{{"sourceUrl":"x","motion":{text}}}"#);
            serde_json::from_str::<InterferenceRequest>(&text)
                .unwrap()
                .task()
                .is_ok()
        };
        assert!(motion(
            r#"{"partIds":["a"],"direction":[0,0,1],"distanceMm":5}"#
        ));
        assert!(!motion(
            r#"{"partIds":[],"direction":[0,0,1],"distanceMm":5}"#
        ));
        assert!(!motion(
            r#"{"partIds":["a"],"direction":[0,0,0],"distanceMm":5}"#
        ));
        assert!(!motion(
            r#"{"partIds":["a"],"direction":[0,0,1],"distanceMm":0}"#
        ));
    }
}
