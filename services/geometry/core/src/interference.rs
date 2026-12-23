use crate::bvh::{TriangleTree, distance2};
use crate::contract::{Checked, Contact, MOST_PAIRS, Motion};
use crate::error::{Failure, Outcome};
use crate::math::{Box3, Mat4, V3, add, length, scale, sub, tidy, unit, wide};
use crate::outline::Outline;
use crate::scene::Scene;
use std::collections::{HashMap, HashSet};
use std::time::Instant;

/// Where the surfaces of two parts cross: a point in the world, and the
/// triangle of each part it lies on.
#[derive(Debug, Clone, Copy)]
pub struct Touch {
    pub point: V3,
    pub triangles: [usize; 2],
}

/// Finds where two placed shapes cross. Shapes are numbers in the scene.
pub trait Collider {
    fn touches(&mut self, a: (usize, &Mat4), b: (usize, &Mat4), most: usize)
    -> Outcome<Vec<Touch>>;
}

/// Points of a part looked at to find the deepest one, at most.
const SAMPLES: usize = 1500;
const MOST_TOUCHES: usize = 1024;
const MOST_STEPS: f64 = 400.0;

struct Check<'a> {
    scene: &'a Scene,
    outline: &'a Outline,
    collider: &'a mut dyn Collider,
    trees: HashMap<usize, TriangleTree>,
    tolerance: f64,
    until: Instant,
}

/// `sag` is how far the flat facets may lie from the real round faces.
pub fn check(
    scene: &Scene,
    outline: &Outline,
    collider: &mut dyn Collider,
    pairs: Option<&[(String, String)]>,
    motion: Option<&Motion>,
    sag: f64,
    until: Instant,
) -> Outcome<Checked> {
    // Both parts may be off by the sag, one inwards and one outwards.
    let tolerance = (0.05 + 2.0 * sag).max(0.1);
    let mut check = Check {
        scene,
        outline,
        collider,
        trees: HashMap::new(),
        tolerance,
        until,
    };
    let find = Finder::of(scene, outline);
    let moving: HashSet<usize> = match motion {
        Some(motion) => motion
            .part_ids
            .iter()
            .map(|id| find.parts(id))
            .collect::<Outcome<Vec<_>>>()?
            .concat()
            .into_iter()
            .collect(),
        None => HashSet::new(),
    };
    let path = motion
        .and_then(|motion| Some(scale(unit(motion.direction)?, motion.distance_mm)))
        .unwrap_or([0.0; 3]);

    let (mut pending, mut truncated) = match pairs {
        Some(pairs) => named_pairs(&find, pairs, motion.is_some().then_some(&moving))?,
        None => near_pairs(scene, outline, motion.is_some().then_some(&moving), path),
    };
    let mut contacts = Vec::new();
    let mut checked = 0;
    for (a, b) in pending.drain(..) {
        if Instant::now() > until {
            truncated = true;
            break;
        }
        let found = if motion.is_some() {
            check.along(a, b, path, &mut truncated)?
        } else {
            let depth = check.depth(a, b, [0.0; 3])?;
            (depth > tolerance).then_some((depth, None))
        };
        checked += 1;
        if let Some((depth, at)) = found {
            contacts.push(Contact {
                a: outline.nodes[a].id.clone(),
                b: outline.nodes[b].id.clone(),
                depth_mm: tidy(depth),
                at_mm: at.map(tidy),
            });
        }
    }
    contacts.sort_by(|x, y| {
        let first = |contact: &Contact| contact.at_mm.unwrap_or(0.0);
        first(x)
            .total_cmp(&first(y))
            .then(y.depth_mm.total_cmp(&x.depth_mm))
    });
    Ok(Checked {
        contacts,
        checked_pairs: checked,
        truncated,
        tolerance_mm: tidy(tolerance),
        warnings: Vec::new(),
    })
}

/// Finds the parts an id stands for.
struct Finder<'a> {
    scene: &'a Scene,
    outline: &'a Outline,
    nodes: HashMap<&'a str, usize>,
}

impl<'a> Finder<'a> {
    fn of(scene: &'a Scene, outline: &'a Outline) -> Finder<'a> {
        let nodes = outline.nodes.iter().enumerate();
        Finder {
            scene,
            outline,
            nodes: nodes.map(|(at, node)| (node.id.as_str(), at)).collect(),
        }
    }

    fn parts(&self, id: &str) -> Outcome<Vec<usize>> {
        let root = *self.nodes.get(id).ok_or_else(|| {
            Failure::bad_request("A part id is not in this file. Read the tree again.")
        })?;
        let mut open = vec![root];
        let mut found = Vec::new();
        while let Some(at) = open.pop() {
            if self.scene.nodes[at].shape.is_some() {
                found.push(at);
            }
            open.extend(&self.outline.nodes[at].children);
        }
        Ok(found)
    }
}

type Pairs = (Vec<(usize, usize)>, bool);

fn named_pairs(
    find: &Finder,
    pairs: &[(String, String)],
    moving: Option<&HashSet<usize>>,
) -> Outcome<Pairs> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for (left, right) in pairs {
        let (left, right) = (find.parts(left)?, find.parts(right)?);
        for a in &left {
            for b in &right {
                let (a, b) = match moving {
                    // Along a move the first of a pair is the one that moves.
                    Some(moving) => match (moving.contains(a), moving.contains(b)) {
                        (true, false) => (*a, *b),
                        (false, true) => (*b, *a),
                        _ => {
                            return Err(Failure::bad_request(
                                "In each pair one part must move and the other stand still.",
                            ));
                        }
                    },
                    None => (*a.min(b), *a.max(b)),
                };
                if a == b || !seen.insert((a, b)) {
                    continue;
                }
                if out.len() == MOST_PAIRS {
                    return Ok((out, true));
                }
                out.push((a, b));
            }
        }
    }
    Ok((out, false))
}

/// Every two parts whose boxes meet; along a move, a moving part's box
/// covers its whole way.
fn near_pairs(
    scene: &Scene,
    outline: &Outline,
    moving: Option<&HashSet<usize>>,
    path: V3,
) -> Pairs {
    let mut boxes: Vec<(usize, Box3)> = (0..scene.nodes.len())
        .filter(|at| scene.nodes[*at].shape.is_some())
        .map(|at| {
            let mut bounds = outline.nodes[at].bounds;
            if moving.is_some_and(|moving| moving.contains(&at)) {
                bounds.join(&bounds.moved(path));
            }
            (at, bounds)
        })
        .collect();
    boxes.sort_by(|a, b| a.1.min[0].total_cmp(&b.1.min[0]));
    let mut out = Vec::new();
    for (place, (a, own)) in boxes.iter().enumerate() {
        for (b, other) in &boxes[place + 1..] {
            if other.min[0] > own.max[0] {
                break;
            }
            if !own.meets(other) {
                continue;
            }
            let pair = match moving {
                Some(moving) => match (moving.contains(a), moving.contains(b)) {
                    (true, false) => (*a, *b),
                    (false, true) => (*b, *a),
                    _ => continue,
                },
                None => (*a.min(b), *a.max(b)),
            };
            if out.len() == MOST_PAIRS {
                return (out, true);
            }
            out.push(pair);
        }
    }
    (out, false)
}

impl Check<'_> {
    /// The first place along the path where `a` runs into `b`, deeper than it
    /// already was at the start.
    fn along(
        &mut self,
        a: usize,
        b: usize,
        path: V3,
        truncated: &mut bool,
    ) -> Outcome<Option<(f64, Option<f64>)>> {
        let long = crate::math::length(path);
        let (own, other) = (self.outline.nodes[a].bounds, self.outline.nodes[b].bounds);
        let Some((enter, leave)) = meeting(&own, &other, path) else {
            return Ok(None);
        };
        let already = self.depth(a, b, [0.0; 3])?;
        let limit = already + self.tolerance;
        // Half the thinnest side of either part, so nothing is stepped over.
        let thin = |bounds: &Box3| {
            let size = bounds.size();
            size[0].min(size[1]).min(size[2])
        };
        let step = (thin(&own).min(thin(&other)) / 2.0)
            .clamp(0.5, 10.0)
            .max(long / MOST_STEPS);
        let steps = ((leave - enter) * long / step).ceil().max(1.0) as usize;
        let at = |part: f64| scale(path, part);
        let mut before = enter;
        for turn in 0..=steps {
            if Instant::now() > self.until {
                *truncated = true;
                return Ok(None);
            }
            let here = enter + (leave - enter) * turn as f64 / steps as f64;
            let mut depth = self.depth(a, b, at(here))?;
            if depth <= limit {
                before = here;
                continue;
            }
            // Halve the last step to say where they first met.
            let mut hit = here;
            for _ in 0..6 {
                let middle = (before + hit) / 2.0;
                let there = self.depth(a, b, at(middle))?;
                if there > limit {
                    (hit, depth) = (middle, there);
                } else {
                    before = middle;
                }
            }
            return Ok(Some((depth, Some(hit * long))));
        }
        Ok(None)
    }

    /// How deep a point of one part lies inside the other, in millimetres,
    /// with `a` moved by `by`. Zero when they are apart or only touch.
    fn depth(&mut self, a: usize, b: usize, by: V3) -> Outcome<f64> {
        let scene = self.scene;
        let (Some(shape_a), Some(shape_b)) = (scene.nodes[a].shape, scene.nodes[b].shape) else {
            return Ok(0.0);
        };
        let world_a = Mat4::translation(by).then(&self.outline.nodes[a].world);
        let world_b = self.outline.nodes[b].world;
        let bounds_a = self.outline.nodes[a].bounds.moved(by);
        let bounds_b = self.outline.nodes[b].bounds;
        if !bounds_a.meets(&bounds_b) {
            return Ok(0.0);
        }
        let touches =
            self.collider
                .touches((shape_a, &world_a), (shape_b, &world_b), MOST_TOUCHES)?;
        for shape in [shape_a, shape_b] {
            self.trees
                .entry(shape)
                .or_insert_with(|| TriangleTree::of(&scene.shapes[shape].mesh));
        }
        let sides = [
            (shape_a, &world_a, &bounds_b, shape_b, &world_b),
            (shape_b, &world_b, &bounds_a, shape_a, &world_a),
        ];
        let mut deepest = 0.0f64;
        for (side, (own, place, other_bounds, other, other_place)) in sides.into_iter().enumerate()
        {
            let Some(back) = other_place.inverse() else {
                continue;
            };
            let grown = other_place.determinant().abs().cbrt();
            let tree = &self.trees[&other];
            let mut look = |p: V3| {
                if !other_bounds.holds(p) {
                    return;
                }
                let local = back.point(p);
                // The distance is cheap and most points lose on it.
                if tree.distance(local) * grown > deepest && tree.holds(local) {
                    deepest = tree.distance(local) * grown;
                }
            };
            let positions = &scene.shapes[own].mesh.positions;
            // Without a crossing a part is wholly inside or wholly outside.
            if touches.is_empty() {
                let Some(first) = positions.first() else {
                    continue;
                };
                if !tree.holds(back.point(place.point(wide(*first)))) {
                    continue;
                }
            }
            let every = positions.len().div_ceil(SAMPLES).max(1);
            for p in positions.iter().step_by(every) {
                look(place.point(wide(*p)));
            }
            for corner in scene.shapes[own]
                .mesh
                .indices
                .as_chunks::<3>()
                .0
                .iter()
                .step_by(every)
            {
                let sum = corner
                    .iter()
                    .fold([0.0; 3], |sum, at| add(sum, wide(positions[*at as usize])));
                look(place.point(scale(sum, 1.0 / 3.0)));
            }
            // A triangle can go through the other part with all its corners
            // outside. The piece of it that is inside lies between the
            // crossing points and the corners inside: look at its middle.
            let mut crossed: HashMap<usize, (V3, f64)> = HashMap::new();
            let mesh = &scene.shapes[own].mesh;
            for touch in &touches {
                let first = touch.triangles[side] * 3;
                let triangle = [0, 1, 2].map(|corner| place.point(mesh.corner(first + corner)));
                // The library may name a point of the other triangle; only
                // points on this one keep the middle inside it.
                let size = triangle
                    .iter()
                    .map(|p| length(sub(*p, triangle[0])))
                    .fold(0.0, f64::max);
                if distance2(touch.point, &triangle).sqrt() > size * 1e-6 + 1e-6 {
                    continue;
                }
                let sum = crossed.entry(touch.triangles[side]).or_insert_with(|| {
                    triangle
                        .iter()
                        .filter(|p| other_bounds.holds(**p) && tree.holds(back.point(**p)))
                        .fold(([0.0; 3], 0.0), |sum, p| (add(sum.0, *p), sum.1 + 1.0))
                });
                *sum = (add(sum.0, touch.point), sum.1 + 1.0);
            }
            for (sum, count) in crossed.values() {
                look(scale(*sum, 1.0 / count));
            }
        }
        Ok(deepest)
    }
}

/// The part of the path (0 to 1) on which the two boxes meet.
fn meeting(own: &Box3, other: &Box3, path: V3) -> Option<(f64, f64)> {
    let (mut enter, mut leave) = (0.0f64, 1.0f64);
    for axis in 0..3 {
        let (low, high) = (
            other.min[axis] - own.max[axis],
            other.max[axis] - own.min[axis],
        );
        if path[axis].abs() < 1e-12 {
            if low > 0.0 || high < 0.0 {
                return None;
            }
            continue;
        }
        let (a, b) = (low / path[axis], high / path[axis]);
        enter = enter.max(a.min(b));
        leave = leave.min(a.max(b));
    }
    (enter <= leave).then_some((enter, leave))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::math::{cross, dot, sub};
    use crate::mesh::tests::block;
    use crate::outline::tests::node;
    use std::time::Duration;

    /// Compares every triangle with every other one. Slow and plain, to test
    /// the rest without the collision library.
    pub struct EveryTriangle<'a>(pub &'a Scene);

    impl Collider for EveryTriangle<'_> {
        fn touches(
            &mut self,
            a: (usize, &Mat4),
            b: (usize, &Mat4),
            most: usize,
        ) -> Outcome<Vec<Touch>> {
            let list = |(shape, place): (usize, &Mat4)| -> Vec<[V3; 3]> {
                let mesh = &self.0.shapes[shape].mesh;
                (0..mesh.triangles())
                    .map(|t| [0, 1, 2].map(|c| place.point(mesh.corner(t * 3 + c))))
                    .collect()
            };
            let (left, right) = (list(a), list(b));
            let mut out = Vec::new();
            for (i, one) in left.iter().enumerate() {
                for (j, two) in right.iter().enumerate() {
                    let mut points = through(one, two);
                    points.extend(through(two, one));
                    out.extend(points.into_iter().map(|point| Touch {
                        point,
                        triangles: [i, j],
                    }));
                }
            }
            out.truncate(most);
            Ok(out)
        }
    }

    /// Where the sides of one triangle go through the other.
    fn through(sides: &[V3; 3], face: &[V3; 3]) -> Vec<V3> {
        let normal = cross(sub(face[1], face[0]), sub(face[2], face[0]));
        let mut out = Vec::new();
        for at in 0..3 {
            let (from, to) = (sides[at], sides[(at + 1) % 3]);
            let (low, high) = (
                dot(sub(from, face[0]), normal),
                dot(sub(to, face[0]), normal),
            );
            if low * high >= 0.0 {
                continue;
            }
            let p = add(from, scale(sub(to, from), low / (low - high)));
            let inside = (0..3).all(|edge| {
                let side = sub(face[(edge + 1) % 3], face[edge]);
                dot(cross(side, sub(p, face[edge])), normal) >= 0.0
            });
            if inside {
                out.push(p);
            }
        }
        out
    }

    fn scene(boxes: &[(V3, V3)]) -> Scene {
        let mut nodes = vec![node(None, "All", [0.0; 3], None)];
        for (at, (place, _)) in boxes.iter().enumerate() {
            nodes.push(node(Some(0), &format!("Box {at}a"), *place, Some(at)));
        }
        Scene {
            shapes: boxes.iter().map(|(_, size)| block(*size)).collect(),
            nodes,
            ..Scene::default()
        }
    }

    fn run(scene: &Scene, motion: Option<(usize, V3, f64)>) -> Checked {
        let outline = Outline::of(scene, 99).unwrap();
        let motion = motion.map(|(at, direction, distance_mm)| Motion {
            part_ids: vec![outline.nodes[at].id.clone()],
            direction,
            distance_mm,
        });
        let until = Instant::now() + Duration::from_secs(60);
        let mut collider = EveryTriangle(scene);
        let motion = motion.as_ref();
        check(scene, &outline, &mut collider, None, motion, 0.0, until).unwrap()
    }

    #[test]
    fn overlap_is_measured_and_touching_is_not_an_overlap() {
        let deep = |boxes: &[(V3, V3)]| {
            let found = run(&scene(boxes), None);
            (
                found.checked_pairs,
                found.contacts.first().map(|c| c.depth_mm),
            )
        };
        let ten = [10.0; 3];
        // Two millimetres into each other, seated, and apart.
        assert_eq!(
            deep(&[([0.0; 3], ten), ([8.0, 1.0, 1.0], ten)]),
            (1, Some(2.0))
        );
        assert_eq!(deep(&[([0.0; 3], ten), ([10.0, 0.0, 0.0], ten)]), (1, None));
        assert_eq!(deep(&[([0.0; 3], ten), ([11.0, 0.0, 0.0], ten)]), (0, None));
        // One wholly inside the other: its far corner is the deepest point.
        assert_eq!(
            deep(&[([0.0; 3], ten), ([3.0; 3], [2.0; 3])]),
            (1, Some(5.0))
        );
    }

    #[test]
    fn crossing_bars_overlap_though_no_corner_is_inside() {
        let bars = scene(&[
            ([0.0; 3], [100.0, 10.0, 10.0]),
            ([45.0, -45.0, 7.0], [10.0, 100.0, 10.0]),
        ]);
        let depth = run(&bars, None).contacts[0].depth_mm;
        assert!((2.0..=3.001).contains(&depth), "{depth}");
    }

    #[test]
    fn a_move_says_where_it_ends() {
        let wall = scene(&[
            ([0.0; 3], [10.0; 3]),
            // A thin sheet, thirty millimetres away.
            ([40.0, -20.0, -20.0], [1.0, 50.0, 50.0]),
        ]);
        let hit = run(&wall, Some((1, [2.0, 0.0, 0.0], 80.0)));
        assert_eq!(hit.contacts.len(), 1);
        let at = hit.contacts[0].at_mm.unwrap();
        assert!((30.0..30.5).contains(&at), "{at}");
        assert!(
            run(&wall, Some((1, [2.0, 0.0, 0.0], 29.0)))
                .contacts
                .is_empty()
        );
        assert!(
            run(&wall, Some((1, [0.0, 0.0, 1.0], 80.0)))
                .contacts
                .is_empty()
        );
    }

    #[test]
    fn a_pressed_part_may_leave_the_way_it_came() {
        // Half a millimetre too deep in its seat at the start.
        let pressed = scene(&[
            ([0.0, 0.0, 9.5], [10.0; 3]),
            ([-10.0, -10.0, 0.0], [30.0, 30.0, 10.0]),
        ]);
        assert_eq!(run(&pressed, None).contacts[0].depth_mm, 0.5);
        assert!(
            run(&pressed, Some((1, [0.0, 0.0, 1.0], 50.0)))
                .contacts
                .is_empty()
        );
        assert_eq!(
            run(&pressed, Some((1, [0.0, 0.0, -1.0], 5.0)))
                .contacts
                .len(),
            1
        );
    }

    #[test]
    fn named_pairs_are_checked_and_unknown_ids_refused() {
        let all = scene(&[
            ([0.0; 3], [10.0; 3]),
            ([5.0; 3], [10.0; 3]),
            ([6.0; 3], [10.0; 3]),
        ]);
        let outline = Outline::of(&all, 99).unwrap();
        let until = Instant::now() + Duration::from_secs(60);
        let id = |at: usize| outline.nodes[at].id.clone();
        let ask = |pairs: &[(String, String)]| {
            let mut collider = EveryTriangle(&all);
            check(&all, &outline, &mut collider, Some(pairs), None, 0.0, until)
        };
        let one = ask(&[(id(1), id(2)), (id(2), id(1))]).unwrap();
        assert_eq!((one.checked_pairs, one.contacts.len()), (1, 1));
        // The root stands for every part.
        assert_eq!(ask(&[(id(1), id(0))]).unwrap().checked_pairs, 2);
        assert!(ask(&[(id(1), "p_other".into())]).is_err());
    }

    #[test]
    fn a_passed_deadline_answers_with_what_is_known() {
        let all = scene(&[([0.0; 3], [10.0; 3]), ([5.0; 3], [10.0; 3])]);
        let outline = Outline::of(&all, 99).unwrap();
        let past = Instant::now() - Duration::from_millis(1);
        let mut collider = EveryTriangle(&all);
        let found = check(&all, &outline, &mut collider, None, None, 0.0, past).unwrap();
        assert!(found.truncated && found.checked_pairs == 0);
    }
}
