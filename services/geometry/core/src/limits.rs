use crate::error::{Failure, Outcome};
use serde::{Deserialize, Serialize};

/// What one job may use. A request can ask for less, never for more.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub max_bytes: u64,
    pub max_parts: u64,
    pub max_triangles: u64,
    pub max_memory_mb: u64,
    pub max_seconds: u64,
    pub max_glb_bytes: u64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lower {
    max_bytes: Option<u64>,
    max_parts: Option<u64>,
    max_triangles: Option<u64>,
    max_memory_mb: Option<u64>,
    max_seconds: Option<u64>,
    max_glb_bytes: Option<u64>,
}

const MB: u64 = 1024 * 1024;

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_bytes: 256 * MB,
            max_parts: 5000,
            max_triangles: 5_000_000,
            max_memory_mb: 3072,
            max_seconds: 300,
            max_glb_bytes: 50 * MB,
        }
    }
}

impl Limits {
    pub fn lowered(&self, by: &Lower) -> Outcome<Limits> {
        let pick = |own: u64, asked: Option<u64>| match asked {
            Some(0) => Err(Failure::bad_request("A limit must be more than zero.")),
            Some(asked) => Ok(own.min(asked)),
            None => Ok(own),
        };
        Ok(Limits {
            max_bytes: pick(self.max_bytes, by.max_bytes)?,
            max_parts: pick(self.max_parts, by.max_parts)?,
            max_triangles: pick(self.max_triangles, by.max_triangles)?,
            max_memory_mb: pick(self.max_memory_mb, by.max_memory_mb)?,
            max_seconds: pick(self.max_seconds, by.max_seconds)?,
            max_glb_bytes: pick(self.max_glb_bytes, by.max_glb_bytes)?,
        })
    }

    /// Reads `GEOMETRY_MAX_*` settings; `get` gives a variable's value.
    pub fn from_settings(get: impl Fn(&str) -> Option<String>) -> Result<Limits, String> {
        let own = Limits::default();
        let read = |name: &str, usual: u64| number(&get, name, usual, 1, u64::MAX / MB);
        Ok(Limits {
            max_bytes: read("GEOMETRY_MAX_FILE_MB", own.max_bytes / MB)? * MB,
            max_parts: read("GEOMETRY_MAX_PARTS", own.max_parts)?,
            max_triangles: read("GEOMETRY_MAX_TRIANGLES", own.max_triangles)?,
            max_memory_mb: read("GEOMETRY_MAX_MEMORY_MB", own.max_memory_mb)?,
            max_seconds: read("GEOMETRY_MAX_SECONDS", own.max_seconds)?,
            max_glb_bytes: read("GEOMETRY_MAX_GLB_MB", own.max_glb_bytes / MB)? * MB,
        })
    }
}

/// A whole number from a setting. Empty counts as not set.
pub fn number(
    get: &impl Fn(&str) -> Option<String>,
    name: &str,
    usual: u64,
    least: u64,
    most: u64,
) -> Result<u64, String> {
    match get(name)
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
    {
        None => Ok(usual),
        Some(text) => text
            .parse()
            .ok()
            .filter(|value| (least..=most).contains(value))
            .ok_or_else(|| format!("{name} must be a whole number of at least {least}.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_can_only_ask_for_less() {
        let own = Limits::default();
        let asked: Lower =
            serde_json::from_str(r#"{ "maxSeconds": 9000, "maxParts": 10 }"#).unwrap();
        let limits = own.lowered(&asked).unwrap();
        assert_eq!((limits.max_seconds, limits.max_parts), (300, 10));
        assert_eq!(limits.max_bytes, own.max_bytes);
        assert!(
            own.lowered(&serde_json::from_str(r#"{ "maxParts": 0 }"#).unwrap())
                .is_err()
        );
        assert!(serde_json::from_str::<Lower>(r#"{ "maxPart": 1 }"#).is_err());
    }

    #[test]
    fn settings_replace_the_defaults() {
        let get = |name: &str| (name == "GEOMETRY_MAX_FILE_MB").then(|| "10".to_owned());
        assert_eq!(Limits::from_settings(get).unwrap().max_bytes, 10 * MB);
        let bad = |name: &str| (name == "GEOMETRY_MAX_PARTS").then(|| "many".to_owned());
        assert!(
            Limits::from_settings(bad)
                .unwrap_err()
                .contains("GEOMETRY_MAX_PARTS")
        );
        assert_eq!(
            Limits::from_settings(|_| Some(String::new())).unwrap(),
            Limits::default()
        );
    }
}
