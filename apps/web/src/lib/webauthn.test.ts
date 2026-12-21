import { describe, expect, it } from "vitest";
import {
  base64UrlToBuffer,
  bufferToBase64Url,
  isPasskeyCancel,
  passkeysSupported,
} from "./webauthn";

describe("webauthn helpers", () => {
  it("round-trips base64url without padding", () => {
    const bytes = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
    const text = bufferToBase64Url(bytes);
    expect(text).not.toMatch(/[+/=]/);
    expect(new Uint8Array(base64UrlToBuffer(text))).toEqual(bytes);
  });

  it("reads a view at its offset", () => {
    const bytes = new Uint8Array([9, 1, 2, 3]);
    expect(bufferToBase64Url(bytes.subarray(1))).toBe(
      bufferToBase64Url(new Uint8Array([1, 2, 3])),
    );
  });

  it("treats a closed prompt as no error", () => {
    expect(isPasskeyCancel(new DOMException("x", "NotAllowedError"))).toBe(
      true,
    );
    expect(isPasskeyCancel(new Error("x"))).toBe(false);
  });

  it("needs the WebAuthn API", () => {
    expect(
      passkeysSupported({ isSecureContext: true } as unknown as typeof window),
    ).toBe(false);
  });
});
