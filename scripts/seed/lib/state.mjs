// What this computer has already made, per server and workspace, so a second
// run finishes what is missing instead of doubling the demo. The API has no
// "find by my own key" for every record, so the memory lives in a small file
// next to these scripts (git ignores it).

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".cache",
);

const fileFor = (apiURL) =>
  path.join(DIR, `${new URL(apiURL).host.replace(/[^a-z0-9.-]/gi, "_")}.json`);

export class SeedState {
  constructor(apiURL) {
    this.file = fileFor(apiURL);
    this.data = { workspaceId: null, done: {}, calls: {} };
    if (existsSync(this.file)) {
      try {
        this.data = {
          ...this.data,
          ...JSON.parse(readFileSync(this.file, "utf8")),
        };
      } catch {
        // A half-written file is as good as none.
      }
    }
    this.timer = null;
  }

  /** Starts over for a new workspace. */
  reset(workspaceId) {
    this.data = { workspaceId, done: {}, calls: {} };
    this.flush();
  }

  save() {
    this.timer ??= setTimeout(() => this.flush(), 400);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    mkdirSync(DIR, { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data));
  }

  remove() {
    clearTimeout(this.timer);
    this.timer = null;
    rmSync(this.file, { force: true });
  }
}
