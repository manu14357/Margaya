// Small drawings made on the spot: item pictures, a signature, a technical
// drawing and a 3D model. Nothing is downloaded and no file is needed.

import { deflateSync } from "node:zlib";

class Canvas {
  constructor(width, height, background = [255, 255, 255, 255]) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1)
      this.data.set(background, i * 4);
  }

  /** Fills every pixel where `inside(x, y)` is true. */
  fill(inside, color) {
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        if (inside(x, y))
          this.data.set([...color, 255].slice(0, 4), (y * this.width + x) * 4);
      }
    }
  }

  rect(x, y, w, h, color) {
    this.fill(
      (px, py) => px >= x && px < x + w && py >= y && py < y + h,
      color,
    );
  }

  ring(cx, cy, outer, inner, color) {
    this.fill((x, y) => {
      const distance = Math.hypot(x - cx, y - cy);
      return distance <= outer && distance >= inner;
    }, color);
  }

  line(x0, y0, x1, y1, thick, color) {
    const length = Math.hypot(x1 - x0, y1 - y0) || 1;
    this.fill((x, y) => {
      const t = ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / length ** 2;
      if (t < 0 || t > 1) return false;
      return (
        Math.hypot(x - (x0 + t * (x1 - x0)), y - (y0 + t * (y1 - y0))) <=
        thick / 2
      );
    }, color);
  }

  png() {
    const rows = Buffer.alloc((this.width * 4 + 1) * this.height);
    for (let y = 0; y < this.height; y += 1) {
      Buffer.from(this.data.buffer, y * this.width * 4, this.width * 4).copy(
        rows,
        y * (this.width * 4 + 1) + 1,
      );
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(this.width, 0);
    header.writeUInt32BE(this.height, 4);
    header.set([8, 6, 0, 0, 0], 8);
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(rows)),
      chunk("IEND", Buffer.alloc(0)),
    ]);
  }
}

function chunk(type, body) {
  const out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8);
  return out;
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

const STEEL = [148, 163, 171];
const DARK = [71, 85, 92];
const GREEN = [63, 125, 94];
const SAND = [217, 190, 146];
const LIGHT = [241, 245, 243, 255];

/** A flat picture of an item, 320 x 320. */
export function itemPicture(kind) {
  const c = new Canvas(320, 320, LIGHT);
  const pump = (x, scale) => {
    c.ring(x, 170, 62 * scale, 0, GREEN);
    c.ring(x, 170, 30 * scale, 0, DARK);
    const top = 170 - 40 * scale;
    c.rect(x + 40 * scale, top, 120 * scale, 80 * scale, STEEL);
    for (let i = 0; i < 5; i += 1)
      c.rect(x + (56 + i * 20) * scale, top, 6 * scale, 80 * scale, DARK);
    c.rect(x - 16 * scale, 170 - 90 * scale, 32 * scale, 40 * scale, GREEN);
    c.rect(x - 50 * scale, 170 + 60 * scale, 210 * scale, 14 * scale, DARK);
  };
  if (kind === "pump") pump(110, 1);
  else if (kind === "set") {
    pump(70, 0.62);
    pump(205, 0.62);
    c.rect(26, 216, 270, 18, STEEL);
  } else if (kind === "impeller") {
    c.ring(160, 160, 112, 0, STEEL);
    for (let blade = 0; blade < 7; blade += 1) {
      const angle = (blade * 2 * Math.PI) / 7;
      c.line(
        160 + 34 * Math.cos(angle),
        160 + 34 * Math.sin(angle),
        160 + 104 * Math.cos(angle + 0.6),
        160 + 104 * Math.sin(angle + 0.6),
        11,
        DARK,
      );
    }
    c.ring(160, 160, 30, 13, GREEN);
  } else if (kind === "shaft") {
    c.rect(30, 138, 260, 44, STEEL);
    c.rect(30, 150, 60, 20, DARK);
    c.rect(210, 126, 34, 68, GREEN);
  } else if (kind === "housing") {
    c.ring(160, 160, 112, 66, GREEN);
    for (let bolt = 0; bolt < 8; bolt += 1) {
      const angle = (bolt * Math.PI) / 4;
      c.ring(
        160 + 90 * Math.cos(angle),
        160 + 90 * Math.sin(angle),
        9,
        0,
        DARK,
      );
    }
  } else if (kind === "ring") {
    c.ring(160, 160, 100, 78, DARK);
    c.ring(160, 160, 66, 46, STEEL);
  } else if (kind === "motor") {
    c.rect(60, 90, 180, 140, STEEL);
    for (let fin = 0; fin < 8; fin += 1)
      c.rect(72 + fin * 21, 90, 7, 140, DARK);
    c.rect(240, 148, 46, 24, DARK);
    c.rect(80, 230, 140, 16, DARK);
  } else if (kind === "crate") {
    c.rect(50, 80, 220, 170, SAND);
    for (let slat = 0; slat < 4; slat += 1)
      c.rect(50, 118 + slat * 40, 220, 5, DARK);
    c.line(54, 246, 266, 84, 10, DARK);
  }
  return c.png();
}

/** A pen stroke on a clear ground. */
export function signature() {
  const c = new Canvas(360, 120, [255, 255, 255, 0]);
  let before = [18, 70];
  for (let step = 1; step <= 60; step += 1) {
    const x = 18 + step * 5.3;
    const y =
      64 +
      Math.sin(step * 0.72) * (34 - step * 0.42) +
      Math.cos(step * 0.31) * 9;
    c.line(before[0], before[1], x, y, 3.2, [24, 40, 72]);
    before = [x, y];
  }
  return c.png();
}

/** A one-page PDF with the drawing of a stepped shaft and real dimensions. */
export function shaftDrawing() {
  const text = (x, y, size, words) =>
    `BT /F1 ${size} Tf ${x} ${y} Td (${words}) Tj ET`;
  const line = (...points) =>
    `${points.map(([x, y], i) => `${x} ${y} ${i ? "l" : "m"}`).join(" ")} S`;
  const body = [
    "1.2 w",
    "40 40 762 515 re S",
    "600 40 202 90 re S",
    line([600, 85], [802, 85]),
    text(612, 104, 14, "PUMP SHAFT 25 MM"),
    text(612, 60, 11, "SH-25   Rev A   Scale 1:1"),
    // The part: three diameters on one axis.
    "2 w",
    "150 280 130 60 re S",
    "280 265 220 90 re S",
    "500 285 120 50 re S",
    "0.6 w [8 4 2 4] 0 d",
    line([130, 310], [640, 310]),
    "[] 0 d",
    line([150, 250], [150, 200]),
    line([620, 270], [620, 200]),
    line([150, 210], [620, 210]),
    text(360, 216, 12, "164 \\2610.2"),
    line([280, 360], [280, 410]),
    line([500, 360], [500, 410]),
    line([280, 400], [500, 400]),
    text(368, 406, 12, "78 \\2610.1"),
    line([465, 355], [465, 440]),
    text(473, 432, 12, "\\33025 h6"),
    line([210, 340], [180, 440]),
    text(150, 446, 12, "M20 x 1.5"),
    line([560, 335], [600, 430]),
    text(596, 436, 12, "\\33020 \\2610.05"),
    text(
      60,
      80,
      10,
      "General tolerances: medium. Edges 0.5 x 45 deg. Material: stainless steel.",
    ),
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** The pump as a binary STL in millimetres: housing, pipe, motor, foot. */
export function pumpModel() {
  const triangles = [];
  const quad = (a, b, c, d) => triangles.push([a, b, c], [a, c, d]);
  const box = ([x0, y0, z0], [x1, y1, z1]) => {
    const p = (x, y, z) => [x, y, z];
    quad(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0));
    quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1));
    quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1));
    quad(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1));
    quad(p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1));
    quad(p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1));
  };
  // A closed cylinder from `from` to `to` along x (axis 0) or z (axis 2).
  const cylinder = (axis, [cx, cy, cz], radius, from, to, steps = 48) => {
    const at = (step, along) => {
      const angle = (2 * Math.PI * step) / steps;
      const [u, v] = [radius * Math.cos(angle), radius * Math.sin(angle)];
      return axis === 0 ? [along, cy + u, cz + v] : [cx + u, cy + v, along];
    };
    const middle = (along) => (axis === 0 ? [along, cy, cz] : [cx, cy, along]);
    for (let i = 0; i < steps; i += 1) {
      quad(at(i, from), at(i + 1, from), at(i + 1, to), at(i, to));
      triangles.push([middle(from), at(i + 1, from), at(i, from)]);
      triangles.push([middle(to), at(i, to), at(i + 1, to)]);
    }
  };
  cylinder(0, [0, 0, 110], 78, -40, 22);
  cylinder(0, [0, 0, 110], 40, -72, -40);
  cylinder(0, [0, 0, 110], 52, -84, -72);
  cylinder(2, [-8, 0, 0], 26, 180, 236);
  cylinder(2, [-8, 0, 0], 42, 236, 248);
  cylinder(0, [0, 0, 110], 20, 22, 60);
  cylinder(0, [0, 0, 110], 62, 60, 214);
  for (let fin = 0; fin < 7; fin += 1)
    cylinder(0, [0, 0, 110], 69, 72 + fin * 20, 78 + fin * 20);
  box([-60, -70, 0], [220, 70, 12]);
  box([-30, -34, 12], [10, 34, 50]);
  box([84, -40, 12], [190, 40, 56]);
  const data = Buffer.alloc(84 + triangles.length * 50);
  data.writeUInt32LE(triangles.length, 80);
  triangles.forEach((triangle, index) => {
    triangle.flat().forEach((value, part) => {
      data.writeFloatLE(value, 84 + index * 50 + 12 + part * 4);
    });
  });
  return data;
}
