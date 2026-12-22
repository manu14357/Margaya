use crate::error::{Code, Failure, Outcome};
use crate::math::{Box3, V3, add, cross, dot, scale, sub, unit, wide};
use crate::outline::Outline;
use crate::scene::{NEUTRAL, Rgba, Scene, to_srgb};
use std::time::Instant;

/// Width and height of the picture.
pub const SIZE: usize = 512;
/// Drawn this many times larger, then averaged: smooth edges.
const SAMPLES: usize = 3;
const FIELD_OF_VIEW: f64 = 45.0;
const TURN: f64 = 45.0;
const RISE: f64 = 35.0;
/// Free space around the model, as a part of the picture.
const MARGIN: f64 = 0.06;
const PAINTED_PER_LOOK: usize = 50_000_000;
const EDGE: [f32; 3] = [0.05, 0.06, 0.08];

struct Camera {
    eye: V3,
    right: V3,
    up: V3,
    back: V3,
    /// Pixels per unit at distance one.
    zoom: f64,
    half: f64,
    middle: [f64; 2],
}

impl Camera {
    /// Looks at the model from the front, right and above (Z up), close
    /// enough that every corner of the box just fits.
    fn around(bounds: &Box3, side: usize) -> Camera {
        let (turn, rise) = (TURN.to_radians(), RISE.to_radians());
        let back = [
            turn.sin() * rise.cos(),
            -turn.cos() * rise.cos(),
            rise.sin(),
        ];
        let right = unit(cross([0.0, 0.0, 1.0], back)).unwrap_or([1.0, 0.0, 0.0]);
        let up = cross(back, right);
        let centre = bounds.centre();
        let open = (FIELD_OF_VIEW.to_radians() / 2.0).tan();
        let reach = open * (1.0 - MARGIN);
        let corners: Vec<V3> = (0..8)
            .map(|corner| {
                let pick = |axis: usize| {
                    if corner >> axis & 1 == 0 {
                        bounds.min[axis]
                    } else {
                        bounds.max[axis]
                    }
                };
                sub([pick(0), pick(1), pick(2)], centre)
            })
            .collect();
        let away = corners
            .iter()
            .map(|p| {
                let wide = dot(*p, right).abs().max(dot(*p, up).abs());
                wide / reach + dot(*p, back)
            })
            .fold(1e-6, f64::max);
        let half = side as f64 / 2.0;
        let mut camera = Camera {
            eye: add(centre, scale(back, away)),
            right,
            up,
            back,
            zoom: half / open,
            half,
            middle: [0.0; 2],
        };
        // Perspective makes near corners larger: move the model back to the
        // middle of the picture.
        let (mut low, mut high) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
        for p in &corners {
            let seen = camera.project(add(*p, centre));
            for axis in 0..2 {
                low[axis] = low[axis].min(seen[axis]);
                high[axis] = high[axis].max(seen[axis]);
            }
        }
        camera.middle = [
            (low[0] + high[0]) / 2.0 - half,
            (low[1] + high[1]) / 2.0 - half,
        ];
        camera
    }

    /// Pixel place, and one over the distance (larger is nearer).
    fn project(&self, p: V3) -> V3 {
        let seen = sub(p, self.eye);
        let near = 1.0 / -dot(seen, self.back);
        [
            self.half + dot(seen, self.right) * near * self.zoom - self.middle[0],
            self.half - dot(seen, self.up) * near * self.zoom - self.middle[1],
            near,
        ]
    }

    /// A direction given as right, up and towards the camera.
    fn direction(&self, x: f64, y: f64, z: f64) -> V3 {
        let far = add(
            add(scale(self.right, x), scale(self.up, y)),
            scale(self.back, z),
        );
        unit(far).unwrap_or(self.back)
    }
}

/// The model as a PNG on a clear background, drawn by the processor alone.
pub fn draw(scene: &Scene, outline: &Outline, until: Instant) -> Outcome<Vec<u8>> {
    let side = SIZE * SAMPLES;
    let camera = Camera::around(outline.bounds(), side);
    let mut canvas = Canvas {
        side,
        painted: 0,
        near: vec![0.0; side * side],
        colour: vec![[0.0; 4]; side * side],
    };
    // One light from above the left shoulder, one from below right, in the
    // camera's own directions so every model is lit the same.
    let lights = (
        camera.direction(-0.45, 0.8, 0.9),
        camera.direction(0.7, -0.3, 0.6),
    );

    let mut seen: Vec<V3> = Vec::new();
    let mut shades: Vec<f32> = Vec::new();
    // See-through parts come last, over what is behind them.
    for clear in [false, true] {
        for (node, placed) in scene.nodes.iter().zip(&outline.nodes) {
            let Some(mesh) = node.shape.map(|at| &scene.shapes[at].mesh) else {
                continue;
            };
            let own = node.colour.unwrap_or(NEUTRAL);
            let is_clear = |group: Option<Rgba>| group.unwrap_or(own)[3] < 1.0;
            if !mesh
                .groups
                .iter()
                .any(|group| is_clear(group.colour) == clear)
            {
                continue;
            }
            in_time(until)?;
            seen.clear();
            seen.extend(
                mesh.positions
                    .iter()
                    .map(|p| camera.project(placed.world.point(wide(*p)))),
            );
            shades.clear();
            shades.extend(mesh.normals.iter().map(|n| {
                let mut looks = placed.world.normal(wide(*n));
                // The back of an open surface is lit like its front.
                if dot(looks, camera.back) < -0.2 {
                    looks = scale(looks, -1.0);
                }
                let key = dot(looks, lights.0).max(0.0);
                let fill = dot(looks, lights.1).max(0.0);
                (0.28 + 0.72 * key + 0.18 * fill) as f32
            }));
            for group in &mesh.groups {
                if is_clear(group.colour) != clear {
                    continue;
                }
                let colour = group.colour.unwrap_or(own);
                let own = &mesh.indices[group.first..group.first + group.count];
                for corner in own.as_chunks::<3>().0 {
                    if canvas.painted > PAINTED_PER_LOOK {
                        canvas.painted = 0;
                        in_time(until)?;
                    }
                    let at = [corner[0], corner[1], corner[2]].map(|at| at as usize);
                    canvas.triangle(
                        at.map(|at| seen[at]),
                        at.map(|at| shades[at]),
                        colour,
                        clear,
                    );
                }
            }
            if !clear {
                for ends in mesh.lines.as_chunks::<2>().0 {
                    canvas.line(seen[ends[0] as usize], seen[ends[1] as usize]);
                }
            }
        }
    }
    encode(&canvas.averaged())
}

fn in_time(until: Instant) -> Outcome<()> {
    if Instant::now() <= until {
        return Ok(());
    }
    Err(Failure::new(
        Code::TimeLimit,
        "Drawing the picture took too long.",
    ))
}

struct Canvas {
    side: usize,
    /// Pixels looked at since the clock was last read.
    painted: usize,
    near: Vec<f32>,
    colour: Vec<[f32; 4]>,
}

impl Canvas {
    fn triangle(&mut self, p: [V3; 3], shade: [f32; 3], colour: Rgba, clear: bool) {
        // The pixels whose middle lies between the lowest and highest corner.
        let span = |axis: usize| {
            let low = p[0][axis].min(p[1][axis]).min(p[2][axis]);
            let high = p[0][axis].max(p[1][axis]).max(p[2][axis]);
            let first = (low - 0.5).ceil().max(0.0) as usize;
            let past = ((high - 0.5).floor() + 1.0).clamp(0.0, self.side as f64);
            first..past as usize
        };
        let (columns, rows) = (span(0), span(1));
        let turn =
            (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
        if columns.is_empty() || !turn.is_finite() || turn.abs() < 1e-12 {
            return;
        }
        self.painted += columns.len() * rows.len() + 1;
        // How much each corner counts, and how that changes per pixel.
        let edge = |a: V3, b: V3, x: f64, y: f64| {
            ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / turn
        };
        let step = [
            -(p[2][1] - p[1][1]) / turn,
            -(p[0][1] - p[2][1]) / turn,
            -(p[1][1] - p[0][1]) / turn,
        ];
        for y in rows {
            let (px, py) = (columns.start as f64 + 0.5, y as f64 + 0.5);
            let mut part = [
                edge(p[1], p[2], px, py),
                edge(p[2], p[0], px, py),
                edge(p[0], p[1], px, py),
            ];
            for x in columns.clone() {
                // A hair below zero, so no gap shows between two neighbours.
                if part.iter().all(|share| *share >= -1e-9) {
                    let near = (0..3).map(|at| part[at] * p[at][2]).sum::<f64>() as f32;
                    let at = y * self.side + x;
                    if near > self.near[at] {
                        let light: f32 = (0..3).map(|at| part[at] as f32 * shade[at]).sum();
                        let lit = [0, 1, 2].map(|at| colour[at] * light);
                        self.put(at, lit, colour[3]);
                        if !clear {
                            self.near[at] = near;
                        }
                    }
                }
                for corner in 0..3 {
                    part[corner] += step[corner];
                }
            }
        }
    }

    fn put(&mut self, at: usize, colour: [f32; 3], cover: f32) {
        let under = self.colour[at];
        let mix = |axis: usize| colour[axis].min(1.0) * cover + under[axis] * (1.0 - cover);
        self.colour[at] = [mix(0), mix(1), mix(2), cover + under[3] * (1.0 - cover)];
    }

    fn line(&mut self, a: V3, b: V3) {
        let long = (b[0] - a[0]).abs().max((b[1] - a[1]).abs());
        if !long.is_finite() || long > self.side as f64 * 4.0 {
            return;
        }
        let steps = long.ceil().max(1.0);
        for step in 0..=steps as usize {
            let p = add(a, scale(sub(b, a), step as f64 / steps));
            // A little nearer than the faces it joins.
            let near = p[2] as f32 * 1.002;
            for (dx, dy) in [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)] {
                let (x, y) = (p[0] + dx - 0.5, p[1] + dy - 0.5);
                let side = self.side as f64;
                if x < 0.0 || y < 0.0 || x >= side || y >= side {
                    continue;
                }
                let at = y as usize * self.side + x as usize;
                if near >= self.near[at] {
                    self.put(at, EDGE, 0.75);
                    // Not darker where two faces draw the same edge.
                    self.near[at] = near * 1.0001;
                }
            }
        }
    }

    fn averaged(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(SIZE * SIZE * 4);
        for y in 0..SIZE {
            for x in 0..SIZE {
                let mut sum = [0.0f32; 4];
                for sample in 0..SAMPLES * SAMPLES {
                    let row = (y * SAMPLES + sample / SAMPLES) * self.side;
                    let at = row + x * SAMPLES + sample % SAMPLES;
                    for (total, value) in sum.iter_mut().zip(self.colour[at]) {
                        *total += value;
                    }
                }
                // The samples hold colour times cover; a PNG wants colour.
                for value in &sum[..3] {
                    out.push(if sum[3] > 0.0 {
                        to_srgb(value / sum[3])
                    } else {
                        0
                    });
                }
                let cover = sum[3] / (SAMPLES * SAMPLES) as f32;
                out.push((cover * 255.0).round() as u8);
            }
        }
        out
    }
}

fn encode(pixels: &[u8]) -> Outcome<Vec<u8>> {
    let failed = |_| Failure::new(Code::Internal, "The picture could not be written.");
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, SIZE as u32, SIZE as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_source_srgb(png::SrgbRenderingIntent::Perceptual);
    let mut writer = encoder.write_header().map_err(failed)?;
    writer.write_image_data(pixels).map_err(failed)?;
    writer.finish().map_err(failed)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outline::tests::plate_and_pins;
    use std::time::Duration;

    fn pixels(scene: &Scene) -> Vec<u8> {
        let outline = Outline::of(scene, 99).unwrap();
        let png = draw(scene, &outline, Instant::now() + Duration::from_secs(60)).unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(png))
            .read_info()
            .unwrap();
        let mut out = vec![0; reader.output_buffer_size().unwrap()];
        let info = reader.next_frame(&mut out).unwrap();
        assert_eq!((info.width, info.height), (512, 512));
        out
    }

    #[test]
    fn the_model_fills_the_picture_and_the_corners_stay_clear() {
        let pixels = pixels(&plate_and_pins());
        let cover = |x: usize, y: usize| pixels[(y * SIZE + x) * 4 + 3];
        for (x, y) in [(0, 0), (511, 0), (0, 511), (511, 511)] {
            assert_eq!(cover(x, y), 0);
        }
        let columns: Vec<usize> = (0..SIZE)
            .filter(|x| (0..SIZE).any(|y| cover(*x, y) == 255))
            .collect();
        assert!(columns[0] > 5 && columns[0] < 60, "{}", columns[0]);
        let last = *columns.last().unwrap();
        assert!(last > 440 && last < 506, "{last}");
    }

    #[test]
    fn a_colour_is_shown_and_a_near_part_hides_a_far_one() {
        let mut scene = plate_and_pins();
        scene.nodes[1].colour = Some([1.0, 0.0, 0.0, 1.0]);
        let pixels = pixels(&scene);
        let count = |test: fn(&[u8]) -> bool| {
            pixels
                .as_chunks::<4>()
                .0
                .iter()
                .filter(|p| p[3] == 255 && test(&p[..]))
                .count()
        };
        let red = count(|p| p[0] > 120 && p[1] < 40 && p[2] < 40);
        let other = count(|p| p[1] > 60);
        assert!(red > 20_000 && other > 1000, "{red} {other}");
    }

    #[test]
    fn drawing_stops_at_its_deadline() {
        let scene = plate_and_pins();
        let outline = Outline::of(&scene, 99).unwrap();
        let past = Instant::now() - Duration::from_millis(1);
        let failure = draw(&scene, &outline, past).unwrap_err();
        assert_eq!(failure.code, Code::TimeLimit);
    }
}
