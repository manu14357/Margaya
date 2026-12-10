// Downloads the CJK font collection that server PDFs use for Chinese,
// Japanese and Korean text. It is ~19 MB, so it stays out of git; the
// Docker images fetch the same pinned file at build time. Without it, PDFs
// still render and log one warning.
//
//   pnpm --filter @margaya/api pdf:fonts
//
// Set MARGAYA_PDF_FONTS_DIR to download somewhere other than assets/fonts.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FILE = "NotoSansCJK-Regular.ttc";
const URL =
  "https://github.com/notofonts/noto-cjk/raw/Sans2.004/Sans/OTC/NotoSansCJK-Regular.ttc";
const SHA256 =
  "b76b0433203017ca80401b2ee0dd69350349871c4b19d504c34dbdd80541690a";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir =
  process.env.MARGAYA_PDF_FONTS_DIR || path.resolve(here, "../assets/fonts");
const target = path.join(dir, FILE);

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

if (existsSync(target) && digest(await readFile(target)) === SHA256) {
  console.log(`${FILE} is already in ${dir}`);
  process.exit(0);
}

console.log(`Downloading ${FILE} (~19 MB)...`);
const response = await fetch(URL);
if (!response.ok) {
  console.error(`Download failed: HTTP ${response.status}`);
  process.exit(1);
}
const bytes = Buffer.from(await response.arrayBuffer());
if (digest(bytes) !== SHA256) {
  console.error("Download failed: the file's checksum does not match.");
  process.exit(1);
}
await mkdir(dir, { recursive: true });
await writeFile(`${target}.part`, bytes);
await rename(`${target}.part`, target);
console.log(`Saved ${target}`);
