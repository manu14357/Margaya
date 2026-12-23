use crate::math::{Box3, V3, add, cross, dot, scale, sub, wide};
use crate::scene::Mesh;

/// Triangles per leaf.
const LEAF: usize = 4;

/// The triangles of one mesh in a tree of boxes, to ask how far a point is
/// from the surface and whether it is inside.
pub struct TriangleTree {
    nodes: Vec<Branch>,
    triangles: Vec<[V3; 3]>,
}

struct Branch {
    bounds: Box3,
    /// A leaf's first triangle, or the second child (the first one follows).
    next: usize,
    /// Triangles in a leaf, zero for a branch.
    count: usize,
}

impl TriangleTree {
    pub fn of(mesh: &Mesh) -> TriangleTree {
        let mut triangles: Vec<[V3; 3]> = mesh
            .indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|corner| [0, 1, 2].map(|at| wide(mesh.positions[corner[at] as usize])))
            .collect();
        let mut nodes = Vec::with_capacity(triangles.len());
        let count = triangles.len();
        if count > 0 {
            build(&mut nodes, &mut triangles, 0, count);
        }
        TriangleTree { nodes, triangles }
    }

    /// Distance from `p` to the nearest point of the surface.
    pub fn distance(&self, p: V3) -> f64 {
        let mut best = f64::INFINITY;
        let mut open = vec![0usize];
        while let Some(at) = open.pop() {
            let Some(node) = self.nodes.get(at) else {
                break;
            };
            if node.bounds.distance2(p) >= best {
                continue;
            }
            if node.count > 0 {
                for triangle in &self.triangles[node.next..node.next + node.count] {
                    best = best.min(distance2(p, triangle));
                }
                continue;
            }
            let (first, second) = (at + 1, node.next);
            let far = |at: usize| self.nodes[at].bounds.distance2(p);
            // The nearer child last, so it is looked at first.
            if far(first) < far(second) {
                open.extend([second, first]);
            } else {
                open.extend([first, second]);
            }
        }
        best.sqrt()
    }

    /// Whether `p` lies inside the closed surface: a line out of a solid goes
    /// through it an odd number of times. Two of three lines decide, so one
    /// that runs along an edge does not spoil the answer.
    pub fn holds(&self, p: V3) -> bool {
        if !self.nodes.first().is_some_and(|root| root.bounds.holds(p)) {
            return false;
        }
        const LINES: [V3; 3] = [
            [0.8017, 0.2673, 0.5345],
            [-0.3713, 0.9285, 0.0117],
            [0.1741, -0.3482, -0.9211],
        ];
        LINES
            .iter()
            .filter(|line| self.crossings(p, **line) % 2 == 1)
            .count()
            >= 2
    }

    fn crossings(&self, from: V3, along: V3) -> usize {
        let mut found = 0;
        let mut open = vec![0usize];
        while let Some(at) = open.pop() {
            let node = &self.nodes[at];
            if !meets_line(&node.bounds, from, along) {
                continue;
            }
            if node.count > 0 {
                found += self.triangles[node.next..node.next + node.count]
                    .iter()
                    .filter(|triangle| pierces(from, along, triangle))
                    .count();
            } else {
                open.extend([at + 1, node.next]);
            }
        }
        found
    }
}

fn build(nodes: &mut Vec<Branch>, triangles: &mut [[V3; 3]], first: usize, count: usize) {
    let own = &mut triangles[first..first + count];
    let mut bounds = Box3::default();
    let mut middles = Box3::default();
    for triangle in own.iter() {
        for corner in triangle {
            bounds.add(*corner);
        }
        middles.add(middle(triangle));
    }
    let at = nodes.len();
    nodes.push(Branch {
        bounds,
        next: first,
        count,
    });
    if count <= LEAF {
        return;
    }
    let size = middles.size();
    let axis = (0..3)
        .max_by(|a, b| size[*a].total_cmp(&size[*b]))
        .unwrap_or(0);
    let half = count / 2;
    own.select_nth_unstable_by(half, |a, b| middle(a)[axis].total_cmp(&middle(b)[axis]));
    build(nodes, triangles, first, half);
    nodes[at].next = nodes.len();
    nodes[at].count = 0;
    build(nodes, triangles, first + half, count - half);
}

fn middle(triangle: &[V3; 3]) -> V3 {
    scale(add(add(triangle[0], triangle[1]), triangle[2]), 1.0 / 3.0)
}

fn meets_line(bounds: &Box3, from: V3, along: V3) -> bool {
    let (mut enter, mut leave) = (0.0f64, f64::INFINITY);
    for axis in 0..3 {
        // The three lines have no zero part, so this never divides by zero.
        let a = (bounds.min[axis] - from[axis]) / along[axis];
        let b = (bounds.max[axis] - from[axis]) / along[axis];
        enter = enter.max(a.min(b));
        leave = leave.min(a.max(b));
    }
    enter <= leave
}

fn pierces(from: V3, along: V3, [a, b, c]: &[V3; 3]) -> bool {
    let (ab, ac) = (sub(*b, *a), sub(*c, *a));
    let p = cross(along, ac);
    let det = dot(ab, p);
    if det.abs() < 1e-14 {
        return false;
    }
    let to = sub(from, *a);
    let u = dot(to, p) / det;
    let q = cross(to, ab);
    let v = dot(along, q) / det;
    u >= 0.0 && v >= 0.0 && u + v <= 1.0 && dot(ac, q) / det > 0.0
}

/// Squared distance from a point to a triangle.
pub(crate) fn distance2(p: V3, [a, b, c]: &[V3; 3]) -> f64 {
    let (ab, ac) = (sub(*b, *a), sub(*c, *a));
    let normal = cross(ab, ac);
    let long2 = dot(normal, normal);
    let to = sub(p, *a);
    if long2 > 0.0 {
        // Above the inside of the triangle: the distance to its plane.
        let v = dot(cross(to, ac), normal) / long2;
        let w = dot(cross(ab, to), normal) / long2;
        if v >= 0.0 && w >= 0.0 && v + w <= 1.0 {
            return dot(to, normal).powi(2) / long2;
        }
    }
    [(*a, *b), (*b, *c), (*c, *a)]
        .iter()
        .map(|(from, to)| {
            let along = sub(*to, *from);
            let part = dot(sub(p, *from), along) / dot(along, along).max(1e-300);
            let near = add(*from, scale(along, part.clamp(0.0, 1.0)));
            let gap = sub(p, near);
            dot(gap, gap)
        })
        .fold(f64::INFINITY, f64::min)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::block;

    #[test]
    fn a_box_knows_inside_from_outside_and_how_far() {
        let tree = TriangleTree::of(&block([10.0, 20.0, 30.0]).mesh);
        assert!(tree.holds([5.0, 5.0, 5.0]));
        assert!(tree.holds([0.01, 19.99, 0.01]));
        assert!(!tree.holds([-0.01, 5.0, 5.0]));
        assert!(!tree.holds([5.0, 5.0, 31.0]));
        assert!((tree.distance([4.0, 9.0, 12.0]) - 4.0).abs() < 1e-9);
        assert!((tree.distance([13.0, 24.0, 5.0]) - 5.0).abs() < 1e-9);
        assert!(tree.distance([10.0, 3.0, 3.0]).abs() < 1e-9);
    }

    #[test]
    fn an_empty_mesh_holds_nothing() {
        let tree = TriangleTree::of(&Mesh::default());
        assert!(!tree.holds([0.0; 3]));
        assert_eq!(tree.distance([0.0; 3]), f64::INFINITY);
    }
}
