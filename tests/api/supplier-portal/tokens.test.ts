import { describe, expect, it } from "vitest";
import {
  emailKey,
  hashToken,
  inviteUrl,
  newToken,
  normalEmail,
  wellFormed,
} from "../../../apps/api/src/supplier-portal/tokens";

describe("supplier portal tokens", () => {
  it("makes 43-character tokens and keeps only their hash", () => {
    const { token, hash } = newToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toBe(hashToken(token));
    expect(hash).not.toContain(token);
    expect(newToken().token).not.toBe(token);
  });

  it("looks up only well-formed tokens", () => {
    const { token } = newToken();
    expect(wellFormed(token)).toBe(token);
    for (const bad of [
      null,
      undefined,
      "",
      "short",
      `${token}x`,
      `${token.slice(1)}=`,
    ]) {
      expect(wellFormed(bad)).toBeNull();
    }
  });

  it("keys rate limits by a hash of the normalised email, never the address", () => {
    expect(normalEmail("  Ana@Alpha.Example ")).toBe("ana@alpha.example");
    expect(emailKey("Ana@Alpha.example")).toBe(emailKey(" ana@alpha.EXAMPLE"));
    expect(emailKey("ana@alpha.example")).not.toContain("ana");
  });

  it("puts the invite token in the address's fragment", () => {
    const url = new URL(inviteUrl("abc"));
    expect(url.pathname).toBe("/supplier-portal/accept");
    expect(url.hash).toBe("#abc");
    expect(url.search).toBe("");
  });
});
