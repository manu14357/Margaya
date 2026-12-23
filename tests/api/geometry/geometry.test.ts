import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { failureOf, readResult } = await import(
  "../../../apps/api/src/geometry/client"
);
const { groupParts, partName, partRows } = await import(
  "../../../apps/api/src/geometry/parts"
);
const { retryDelayMs } = await import("../../../apps/api/src/geometry/runner");
const { geometryReads, geometrySettings, geometrySourceBase } = await import(
  "../../../apps/api/src/geometry/settings"
);
const {
  signSourceToken,
  signUploadToken,
  verifySourceToken,
  verifyUploadToken,
} = await import("../../../apps/api/src/storage/upload-token");

type PartNode = Parameters<typeof partRows>[0];

afterEach(() => vi.unstubAllEnvs());

const part = (
  id: string,
  name: string,
  shape: string | null,
  children: PartNode[] = [],
): PartNode => ({
  id,
  name,
  shape,
  color: null,
  count: 1,
  transform: null,
  bounds: { min: [0, 0, 0], max: [1, 2, 3] },
  volumeMm3: 6,
  children,
});

describe("the switch", () => {
  it("is off without an address or a token, and reads CAD files only", () => {
    vi.stubEnv("GEOMETRY_SERVICE_URL", "");
    vi.stubEnv("GEOMETRY_SERVICE_TOKEN", "t");
    expect(geometrySettings()).toBeNull();
    expect(geometryReads({ fileName: "a.step" })).toBe(false);
    vi.stubEnv("GEOMETRY_SERVICE_URL", "ftp://geometry");
    expect(geometrySettings()).toBeNull();
    vi.stubEnv("GEOMETRY_SERVICE_URL", "http://geometry:8090/");
    vi.stubEnv("GEOMETRY_SERVICE_TOKEN", "");
    expect(geometrySettings()).toBeNull();
    vi.stubEnv("GEOMETRY_SERVICE_TOKEN", "t");
    expect(geometrySettings()).toMatchObject({ url: "http://geometry:8090" });
    expect(geometryReads({ fileName: "a.STEP" })).toBe(true);
    expect(geometryReads({ fileName: "a.step", kind: "thumbnail" })).toBe(
      false,
    );
    expect(geometryReads({ fileName: "a.stl" })).toBe(false);
  });

  it("names this API as the service reaches it", () => {
    vi.stubEnv("MARGAYA_API_URL", "https://plant.example/api");
    vi.stubEnv("GEOMETRY_SOURCE_URL", "");
    expect(geometrySourceBase()).toBe("https://plant.example/api");
    vi.stubEnv("GEOMETRY_SOURCE_URL", "http://api:1337");
    expect(geometrySourceBase()).toBe("http://api:1337/api");
  });
});

describe("source addresses", () => {
  it("open one file until they expire, and are no upload grant", () => {
    vi.stubEnv("AUTH_SECRET", "x".repeat(40));
    const now = 1_000_000;
    const token = signSourceToken("workspace/w/a.step", now + 1000);
    expect(verifySourceToken(token, now)).toBe("workspace/w/a.step");
    expect(verifySourceToken(token, now + 1000)).toBeNull();
    expect(verifySourceToken(`${token}x`, now)).toBeNull();
    const [, signature] = token.split(".");
    const other = Buffer.from(
      JSON.stringify({ k: "workspace/other/b.step", e: now + 1000 }),
    ).toString("base64url");
    expect(verifySourceToken(`${other}.${signature}`, now)).toBeNull();
    expect(verifyUploadToken(token, now)).toBeNull();
    const upload = signUploadToken({
      key: "workspace/w/a.step",
      contentType: "x/y",
      size: 1,
      expiresAt: now + 1000,
    });
    expect(verifySourceToken(upload, now)).toBeNull();
  });
});

describe("the service's answers", () => {
  it("keeps codes and drops everything it can't trust", () => {
    const read = readResult({
      format: "step",
      bounds: { min: [0, 0, 0], max: [1, 2, 3] },
      tree: {
        id: "r",
        name: "A\u0000\nB",
        colour: "red;}",
        children: [{ id: "r/a", name: null }],
      },
      warnings: [{ code: "names_missing" }, { code: "/etc/passwd leaked" }],
      somethingNew: true,
    });
    expect(read.tree).toMatchObject({ name: "A B", color: null });
    expect(read.tree?.children[0]).toMatchObject({ name: "", shape: null });
    expect(read.summary).toMatchObject({
      size: [1, 2, 3],
      volume: null,
      dimensions: 0,
      warnings: ["names_missing"],
    });
    expect(() => readResult({ tree: { id: 4 } })).toThrow("unreadable");
    let deep: object = { id: "x" };
    for (let i = 0; i < 80; i++) deep = { id: "x", children: [deep] };
    expect(() => readResult({ tree: deep })).toThrow("too_large");
  });

  it("tells a broken file from a service to try again", () => {
    const of = (status: number, code = "", after: string | null = null) => {
      const { reason, retry, retryAfterMs } = failureOf(status, code, after);
      return [reason, retry, retryAfterMs];
    };
    expect(of(401)).toEqual(["refused", true, null]);
    expect(of(400, "host_not_allowed")).toEqual(["refused", true, null]);
    expect(of(413)).toEqual(["too_large", false, null]);
    expect(of(415)).toEqual(["unsupported", false, null]);
    expect(of(422, "crashed")).toEqual(["unreadable", false, null]);
    expect(of(422, "source_unavailable")).toEqual(["storage", true, null]);
    expect(of(429, "busy", "7")).toEqual(["unavailable", true, 7000]);
    expect(of(429, "busy", "soon")).toEqual(["unavailable", true, 15_000]);
    expect(of(504)).toEqual(["timeout", false, null]);
    expect(of(502)).toEqual(["unavailable", true, null]);
  });

  it("waits longer after each failure, an hour at most", () => {
    expect([1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([
      30_000, 120_000, 480_000, 1_920_000, 3_600_000, 3_600_000,
    ]);
  });
});

describe("the parts of a model", () => {
  const cart = part("c", "Cart", null, [
    part("c/w1", "Wheel:1", null, [
      part("c/w1/r", "Rim", "rim"),
      part("c/w1/b", "Bolt<1>", "bolt"),
    ]),
    part("c/w2", "Wheel:2", null, [
      part("c/w2/b", "Bolt<2>", "bolt"),
      part("c/w2/r", "Rim", "rim"),
    ]),
    part("c/b", "Bolt", "bolt"),
    part("c/long", "Bolt", "bolt-long"),
  ]);

  it("lists them parents first", () => {
    expect(
      partRows(cart).map((row) => [row.id, row.parentId, row.assembly]),
    ).toEqual([
      ["c", null, true],
      ["c/w1", "c", true],
      ["c/w1/r", "c/w1", false],
      ["c/w1/b", "c/w1", false],
      ["c/w2", "c", true],
      ["c/w2/b", "c/w2", false],
      ["c/w2/r", "c/w2", false],
      ["c/b", "c", false],
      ["c/long", "c", false],
    ]);
  });

  it("counts equal sub-assemblies and parts as one line", () => {
    const lines = (levels: "top" | "parts") =>
      groupParts(cart, levels).map((g) => [g.name, g.quantity, g.assembly]);
    expect(lines("top")).toEqual([
      ["Wheel", 2, true],
      ["Bolt", 1, false],
      ["Bolt", 1, false],
    ]);
    expect(lines("parts")).toEqual([
      ["Rim", 2, false],
      ["Bolt", 3, false],
      ["Bolt", 1, false],
    ]);
    // A wrapper around the real assembly is not a line of its own.
    expect(groupParts(part("w", "File", null, [cart]), "top")).toHaveLength(3);
    expect(groupParts(part("p", "Plate", "x"), "top")).toEqual([]);
  });

  it("drops only a design program's counter from a name", () => {
    expect(partName("Bracket:12")).toBe("Bracket");
    expect(partName("Bracket <3>")).toBe("Bracket");
    expect(partName("DIN 912 M5x10")).toBe("DIN 912 M5x10");
    expect(partName("A-2")).toBe("A-2");
    expect(partName("  ")).toBe("Part");
  });
});
