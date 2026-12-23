pub type V3 = [f64; 3];

pub fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

pub fn scale(a: V3, by: f64) -> V3 {
    [a[0] * by, a[1] * by, a[2] * by]
}

pub fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn cross(a: V3, b: V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

pub fn length(a: V3) -> f64 {
    dot(a, a).sqrt()
}

/// The unit vector along `a`, or None for a vector without a direction.
pub fn unit(a: V3) -> Option<V3> {
    let long = length(a);
    (long.is_finite() && long > 1e-30).then(|| scale(a, 1.0 / long))
}

pub fn wide(a: [f32; 3]) -> V3 {
    [a[0] as f64, a[1] as f64, a[2] as f64]
}

/// Six decimals: a nanometre, below anything a CAD file means. Never -0.
pub fn tidy(value: f64) -> f64 {
    if !value.is_finite() {
        return 0.0;
    }
    (value * 1e6).round() / 1e6 + 0.0
}

/// A 4 x 4 affine transform, column by column as glTF stores it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mat4(pub [f64; 16]);

impl Mat4 {
    pub const IDENTITY: Mat4 = Mat4([
        1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
    ]);

    pub fn translation(by: V3) -> Mat4 {
        let mut m = Mat4::IDENTITY;
        m.0[12..15].copy_from_slice(&by);
        m
    }

    /// Turns Y up into Z up.
    pub fn y_up_to_z_up() -> Mat4 {
        Mat4([
            1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0,
        ])
    }

    pub fn from_parts(move_by: V3, turn: [f64; 4], stretch: V3) -> Mat4 {
        let [x, y, z, w] = turn;
        let mut m = Mat4::IDENTITY;
        let columns = [
            [
                1.0 - 2.0 * (y * y + z * z),
                2.0 * (x * y + z * w),
                2.0 * (x * z - y * w),
            ],
            [
                2.0 * (x * y - z * w),
                1.0 - 2.0 * (x * x + z * z),
                2.0 * (y * z + x * w),
            ],
            [
                2.0 * (x * z + y * w),
                2.0 * (y * z - x * w),
                1.0 - 2.0 * (x * x + y * y),
            ],
        ];
        for column in 0..3 {
            for row in 0..3 {
                m.0[column * 4 + row] = columns[column][row] * stretch[column];
            }
        }
        m.0[12..15].copy_from_slice(&move_by);
        m
    }

    pub fn then(&self, inner: &Mat4) -> Mat4 {
        let mut out = [0.0; 16];
        for column in 0..4 {
            for row in 0..4 {
                out[column * 4 + row] = (0..4)
                    .map(|k| self.0[k * 4 + row] * inner.0[column * 4 + k])
                    .sum();
            }
        }
        Mat4(out)
    }

    pub fn point(&self, p: V3) -> V3 {
        add(self.vector(p), [self.0[12], self.0[13], self.0[14]])
    }

    pub fn vector(&self, v: V3) -> V3 {
        let m = &self.0;
        [
            m[0] * v[0] + m[4] * v[1] + m[8] * v[2],
            m[1] * v[0] + m[5] * v[1] + m[9] * v[2],
            m[2] * v[0] + m[6] * v[1] + m[10] * v[2],
        ]
    }

    pub fn column(&self, at: usize) -> V3 {
        [self.0[at * 4], self.0[at * 4 + 1], self.0[at * 4 + 2]]
    }

    pub fn determinant(&self) -> f64 {
        dot(self.column(0), cross(self.column(1), self.column(2)))
    }

    /// Turns a surface normal: the cofactor matrix, so a stretch or a mirror
    /// keeps it at right angles and pointing outwards.
    pub fn normal(&self, n: V3) -> V3 {
        let (a, b, c) = (self.column(0), self.column(1), self.column(2));
        let turned = add(
            add(scale(cross(b, c), n[0]), scale(cross(c, a), n[1])),
            scale(cross(a, b), n[2]),
        );
        let outward = if self.determinant() < 0.0 { -1.0 } else { 1.0 };
        scale(unit(turned).unwrap_or([0.0, 0.0, 1.0]), outward)
    }

    pub fn inverse(&self) -> Option<Mat4> {
        let det = self.determinant();
        if !det.is_finite() || det.abs() < 1e-30 {
            return None;
        }
        let (a, b, c) = (self.column(0), self.column(1), self.column(2));
        let rows = [
            scale(cross(b, c), 1.0 / det),
            scale(cross(c, a), 1.0 / det),
            scale(cross(a, b), 1.0 / det),
        ];
        let mut out = Mat4::IDENTITY;
        for row in 0..3 {
            for column in 0..3 {
                out.0[column * 4 + row] = rows[row][column];
            }
        }
        let back = out.vector([self.0[12], self.0[13], self.0[14]]);
        out.0[12..15].copy_from_slice(&scale(back, -1.0));
        Some(out)
    }

    pub fn is_finite(&self) -> bool {
        self.0.iter().all(|value| value.is_finite())
    }
}

/// An axis-aligned box. Empty until a point is added.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Box3 {
    pub min: V3,
    pub max: V3,
}

impl Default for Box3 {
    fn default() -> Self {
        Self {
            min: [f64::INFINITY; 3],
            max: [f64::NEG_INFINITY; 3],
        }
    }
}

impl Box3 {
    pub fn add(&mut self, p: V3) {
        for axis in 0..3 {
            self.min[axis] = self.min[axis].min(p[axis]);
            self.max[axis] = self.max[axis].max(p[axis]);
        }
    }

    pub fn join(&mut self, other: &Box3) {
        for axis in 0..3 {
            self.min[axis] = self.min[axis].min(other.min[axis]);
            self.max[axis] = self.max[axis].max(other.max[axis]);
        }
    }

    pub fn is_empty(&self) -> bool {
        (0..3).any(|axis| self.min[axis] > self.max[axis])
    }

    pub fn size(&self) -> V3 {
        if self.is_empty() {
            [0.0; 3]
        } else {
            sub(self.max, self.min)
        }
    }

    pub fn centre(&self) -> V3 {
        scale(add(self.min, self.max), 0.5)
    }

    pub fn meets(&self, other: &Box3) -> bool {
        (0..3).all(|axis| self.min[axis] <= other.max[axis] && other.min[axis] <= self.max[axis])
    }

    pub fn moved(&self, by: V3) -> Box3 {
        Box3 {
            min: add(self.min, by),
            max: add(self.max, by),
        }
    }

    pub fn holds(&self, p: V3) -> bool {
        (0..3).all(|axis| self.min[axis] <= p[axis] && p[axis] <= self.max[axis])
    }

    /// Squared distance from `p` to the box, zero inside.
    pub fn distance2(&self, p: V3) -> f64 {
        (0..3)
            .map(|axis| {
                (self.min[axis] - p[axis])
                    .max(p[axis] - self.max[axis])
                    .max(0.0)
                    .powi(2)
            })
            .sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_transform_and_its_inverse_cancel() {
        let half = std::f64::consts::FRAC_1_SQRT_2;
        let m = Mat4::from_parts([10.0, -4.0, 2.5], [0.0, 0.0, half, half], [2.0, 3.0, 1.0]);
        let there = m.point([1.0, 1.0, 1.0]);
        assert!((there[0] - 7.0).abs() < 1e-9 && (there[1] + 2.0).abs() < 1e-9);
        let back = m.inverse().unwrap().point(there);
        assert!(back.iter().all(|value| (value - 1.0).abs() < 1e-9));
        assert!((m.determinant() - 6.0).abs() < 1e-9);
    }

    #[test]
    fn a_mirrored_normal_still_points_outwards() {
        let mirror = Mat4::from_parts([0.0; 3], [0.0, 0.0, 0.0, 1.0], [-1.0, 1.0, 1.0]);
        assert_eq!(mirror.normal([1.0, 0.0, 0.0]), [-1.0, 0.0, 0.0]);
        assert_eq!(mirror.normal([0.0, 1.0, 0.0]), [0.0, 1.0, 0.0]);
    }

    #[test]
    fn tidy_drops_noise_and_minus_zero() {
        assert_eq!(tidy(-1e-12).to_string(), "0");
        assert_eq!(tidy(f64::NAN), 0.0);
        assert_eq!(tidy(1.000_000_4), 1.0);
    }
}
