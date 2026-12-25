import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// routeTree.gen.ts isn't typechecked, and a build writes it anew from the
// files it finds. A page left out of the repository would vanish without a
// word, so every page the committed tree names has to be there.
describe("route tree", () => {
  it("names only pages that are in the repository", () => {
    const tree = readFileSync(resolve(__dirname, "routeTree.gen.ts"), "utf8");
    const pages = [...tree.matchAll(/from '(\.\/routes\/[^']+)'/g)].map(
      ([, path]) => path as string,
    );
    expect(pages.length).toBeGreaterThan(200);
    expect(
      pages.filter((path) => !existsSync(resolve(__dirname, `${path}.tsx`))),
    ).toEqual([]);
  });
});
