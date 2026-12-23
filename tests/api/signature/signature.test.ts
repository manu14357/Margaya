import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import {
  isSignatureKind,
  SIGNATURE_KIND_KEYS,
  SIGNATURE_KINDS,
} from "../../../apps/api/src/signature/kinds";
import { signatureBodySchema } from "../../../apps/api/src/signature/schema";
import {
  canonicalJson,
  contentHash,
} from "../../../apps/api/src/signature/service";

describe("signature content hash", () => {
  it("is the same whatever the key order", () => {
    const a = { b: 1, a: { d: [1, { y: 2, x: 1 }], c: "x" } };
    const b = { a: { c: "x", d: [1, { x: 1, y: 2 }] }, b: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(contentHash(a)).toBe(contentHash(b));
  });

  it("writes dates as ISO text and leaves undefined out", () => {
    expect(
      canonicalJson({ at: new Date("2026-12-12T10:00:00Z"), gone: undefined }),
    ).toBe('{"at":"2026-12-12T10:00:00.000Z"}');
  });

  it("is SHA-256 hex of the canonical JSON and changes with the content", () => {
    const content = { stage: "approved", items: [1, 2] };
    expect(contentHash(content)).toBe(
      createHash("sha256").update(canonicalJson(content)).digest("hex"),
    );
    expect(contentHash(content)).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHash({ ...content, stage: "released" })).not.toBe(
      contentHash(content),
    );
  });
});

describe("signature kinds and input", () => {
  it("names an app for every kind", () => {
    for (const kind of SIGNATURE_KIND_KEYS) {
      expect(SIGNATURE_KINDS[kind].appKey).toBeTruthy();
      expect(isSignatureKind(kind)).toBe(true);
    }
    expect(isSignatureKind("anything")).toBe(false);
  });

  it("needs a password and a known meaning", () => {
    expect(
      signatureBodySchema.safeParse({ password: "x", meaning: "approved" })
        .success,
    ).toBe(true);
    expect(
      signatureBodySchema.safeParse({ password: "", meaning: "approved" })
        .success,
    ).toBe(false);
    expect(
      signatureBodySchema.safeParse({ password: "x", meaning: "liked" })
        .success,
    ).toBe(false);
  });
});
