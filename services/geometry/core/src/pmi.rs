use crate::math::{V3, tidy};
use crate::outline::Outline;
use crate::scene::{Scene, clean_name, tidy3};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;

/// One dimension, tolerance, datum or note as the CAD kernel read it.
#[derive(Debug, Clone, Default)]
pub struct Raw {
    pub kind: Kind,
    pub kind_of: String,
    pub name: String,
    pub nominal: Option<f64>,
    /// Signed deviations from the nominal value.
    pub upper: Option<f64>,
    pub lower: Option<f64>,
    pub is_angle: bool,
    /// The tolerance zone is a cylinder or a ball.
    pub round_zone: bool,
    pub modifiers: Vec<String>,
    pub datums: Vec<String>,
    pub shapes: Vec<usize>,
    /// In the coordinates of the first shape.
    pub position: Option<V3>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Dimension,
    Tolerance,
    Datum,
    Note,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub kind: Kind,
    #[serde(rename = "type")]
    pub kind_of: String,
    pub text: String,
    pub nominal: Option<f64>,
    pub upper: Option<f64>,
    pub lower: Option<f64>,
    pub unit: Option<&'static str>,
    pub modifiers: Vec<String>,
    pub datums: Vec<String>,
    pub part_ids: Vec<String>,
    pub position: Option<V3>,
}

/// The sign drawn for a kind of tolerance (ISO 1101) or dimension.
fn sign(kind_of: &str) -> &'static str {
    match kind_of {
        "diameter" => "⌀",
        "radius" => "R",
        "angularity" => "∠",
        "circular_runout" => "↗",
        "roundness" => "○",
        "coaxiality" | "concentricity" => "◎",
        "cylindricity" => "⌭",
        "flatness" => "⏥",
        "parallelism" => "∥",
        "perpendicularity" => "⟂",
        "position" => "⌖",
        "line_profile" => "⌒",
        "surface_profile" => "⌓",
        "straightness" => "⏤",
        "symmetry" => "⌯",
        "total_runout" => "⌰",
        _ => "",
    }
}

fn number(value: f64) -> String {
    // Four decimals: a tenth of a micron, finer than any drawing.
    let text = format!("{:.4}", value.abs());
    let text = text.trim_end_matches('0').trim_end_matches('.');
    if value < 0.0 && text != "0" {
        format!("−{text}")
    } else {
        text.to_owned()
    }
}

fn text_of(raw: &Raw) -> String {
    let degree = if raw.is_angle { "°" } else { "" };
    match raw.kind {
        Kind::Datum => raw.datums.join(""),
        Kind::Note => raw.name.clone(),
        Kind::Tolerance => {
            let mut text = sign(&raw.kind_of).to_owned();
            if text.is_empty() {
                text = raw.kind_of.replace('_', " ");
            }
            let zone = if raw.round_zone { "⌀" } else { "" };
            text += &format!(" {zone}{}", number(raw.upper.unwrap_or(0.0)));
            for modifier in &raw.modifiers {
                text += match modifier.as_str() {
                    "maximum_material" => " Ⓜ",
                    "least_material" => " Ⓛ",
                    _ => "",
                };
            }
            for datum in &raw.datums {
                text += &format!(" | {datum}");
            }
            text
        }
        Kind::Dimension => {
            let mut text = sign(&raw.kind_of).to_owned();
            text += &format!("{}{degree}", number(raw.nominal.unwrap_or(0.0)));
            for modifier in &raw.modifiers {
                if let Some(fit) = modifier.strip_prefix("fit:") {
                    text += &format!(" {fit}");
                }
            }
            match (raw.upper, raw.lower) {
                (Some(up), Some(down)) if up > 0.0 && (up + down).abs() < 1e-9 => {
                    text += &format!(" ±{}{degree}", number(up));
                }
                (Some(up), Some(down)) => {
                    let signed = |value: f64| {
                        format!("{}{}", if value > 0.0 { "+" } else { "" }, number(value))
                    };
                    text += &format!(" {}{degree} / {}{degree}", signed(up), signed(down));
                }
                _ => {}
            }
            text
        }
    }
}

pub fn items(raws: &[Raw], scene: &Scene, outline: &Outline) -> Vec<Item> {
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut out: Vec<Item> = Vec::new();
    for raw in raws {
        // A dimension without a value is drawn text only; the note says it.
        if raw.kind == Kind::Dimension && raw.nominal.is_none() {
            continue;
        }
        let users: Vec<usize> = (0..scene.nodes.len())
            .filter(|at| {
                scene.nodes[*at]
                    .shape
                    .is_some_and(|shape| raw.shapes.contains(&shape))
            })
            .collect();
        let position = raw
            .position
            .zip(users.first())
            .map(|(place, first)| tidy3(outline.nodes[*first].world.point(place)));
        let text = clean_name(&text_of(raw));
        if text.is_empty() {
            continue;
        }
        let part_ids: Vec<String> = users
            .iter()
            .map(|at| outline.nodes[*at].id.clone())
            .collect();
        let key = format!(
            "{:?}|{}|{text}|{}",
            raw.kind,
            raw.kind_of,
            part_ids.join(",")
        );
        let turn = seen.entry(key.clone()).or_default();
        *turn += 1;
        // The same datum is stored once for every tolerance that uses it.
        if raw.kind == Kind::Datum && *turn > 1 {
            continue;
        }
        let hash = Sha256::digest(format!("{key}|{turn}"));
        let id: String = hash[..8].iter().map(|byte| format!("{byte:02x}")).collect();
        let measured = matches!(raw.kind, Kind::Dimension | Kind::Tolerance);
        out.push(Item {
            id: format!("m_{id}"),
            kind: raw.kind,
            kind_of: raw.kind_of.clone(),
            text,
            nominal: raw.nominal.map(tidy),
            upper: raw.upper.map(tidy),
            lower: raw.lower.map(tidy),
            unit: measured.then_some(if raw.is_angle { "deg" } else { "mm" }),
            modifiers: raw.modifiers.clone(),
            datums: raw.datums.clone(),
            part_ids,
            position,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outline::tests::plate_and_pins;

    fn raw(kind: Kind, kind_of: &str) -> Raw {
        Raw {
            kind,
            kind_of: kind_of.into(),
            shapes: vec![1],
            ..Raw::default()
        }
    }

    #[test]
    fn values_become_text_a_person_knows() {
        let mut size = raw(Kind::Dimension, "diameter");
        size.nominal = Some(10.0);
        assert_eq!(text_of(&size), "⌀10");
        (size.upper, size.lower) = (Some(0.1), Some(-0.1));
        assert_eq!(text_of(&size), "⌀10 ±0.1");
        (size.upper, size.lower) = (Some(0.021), Some(0.0));
        size.modifiers.push("fit:H7".into());
        assert_eq!(text_of(&size), "⌀10 H7 +0.021 / 0");
        let mut angle = raw(Kind::Dimension, "angle");
        (angle.nominal, angle.is_angle) = (Some(45.0), true);
        (angle.upper, angle.lower) = (Some(0.5), Some(-1.0));
        assert_eq!(text_of(&angle), "45° +0.5° / −1°");
        let mut place = raw(Kind::Tolerance, "position");
        (place.upper, place.round_zone) = (Some(0.05), true);
        place.modifiers.push("maximum_material".into());
        place.datums = vec!["A".into(), "B".into()];
        assert_eq!(text_of(&place), "⌖ ⌀0.05 Ⓜ | A | B");
    }

    #[test]
    fn items_name_their_parts_and_stand_in_the_world() {
        let scene = plate_and_pins();
        let outline = Outline::of(&scene, 99).unwrap();
        let mut size = raw(Kind::Dimension, "length");
        (size.nominal, size.position) = (Some(20.0), Some([1.0, 2.0, 3.0]));
        let mut datum = raw(Kind::Datum, "datum");
        datum.datums = vec!["A".into()];
        let empty = raw(Kind::Dimension, "length");
        let found = items(
            &[size.clone(), size, datum.clone(), datum, empty],
            &scene,
            &outline,
        );
        assert_eq!(found.len(), 3);
        assert_eq!(
            found[0].part_ids,
            [outline.nodes[3].id.clone(), outline.nodes[4].id.clone()]
        );
        assert_eq!(found[0].position, Some([11.0, 12.0, 13.0]));
        assert_ne!(found[0].id, found[1].id);
        assert_eq!((found[2].text.as_str(), found[2].unit), ("A", None));
    }
}
