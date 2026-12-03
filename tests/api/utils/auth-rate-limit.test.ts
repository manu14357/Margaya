import { afterEach, describe, expect, it, vi } from "vitest";
import {
  accountCreationMax,
  authRateLimitConfig,
  isAuthRateLimitEnabled,
} from "../../../apps/api/src/utils/auth-rate-limit";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("auth rate limit settings", () => {
  it("is on unless explicitly turned off", () => {
    expect(isAuthRateLimitEnabled(undefined)).toBe(true);
    expect(isAuthRateLimitEnabled("")).toBe(true);
    expect(isAuthRateLimitEnabled("true")).toBe(true);
    expect(isAuthRateLimitEnabled("FALSE")).toBe(false);
    expect(isAuthRateLimitEnabled(" false ")).toBe(false);
  });

  it("limits credential paths, sign-up and guest sessions on every install", () => {
    vi.stubEnv("MARGAYA_CLOUD", "false");
    const selfHosted = authRateLimitConfig();
    expect(selfHosted.storage).toBe("memory");
    expect(selfHosted.customRules["/sign-in/email"]).toEqual({
      window: 60,
      max: 10,
    });
    expect(selfHosted.customRules["/request-password-reset"]).toBeDefined();
    for (const path of [
      "/change-password",
      "/verify-password",
      "/delete-user",
    ]) {
      expect(selfHosted.customRules[path], path).toEqual({
        window: 60,
        max: 5,
      });
    }
    expect(selfHosted.customRules["/get-session"]).toBe(false);
    expect(selfHosted.customRules["/organization/has-permission"]).toBe(false);
    expect(selfHosted.customRules["/sign-up/email"]).toEqual({
      window: 60,
      max: 3,
    });
    expect(selfHosted.customRules["/sign-in/anonymous"]).toEqual({
      window: 60,
      max: 3,
    });

    vi.stubEnv("MARGAYA_CLOUD", "true");
    const cloud = authRateLimitConfig();
    expect(cloud.customRules["/sign-up/email"]).toEqual({ window: 60, max: 3 });
    expect(cloud.customRules["/sign-in/anonymous"]).toEqual({
      window: 60,
      max: 3,
    });
  });

  it("limits invitations only on the hosted service", () => {
    vi.stubEnv("MARGAYA_CLOUD", "false");
    expect(authRateLimitConfig().customRules).not.toHaveProperty(
      "/organization/invite-member",
    );

    vi.stubEnv("MARGAYA_CLOUD", "true");
    expect(
      authRateLimitConfig().customRules["/organization/invite-member"],
    ).toEqual({ window: 60, max: 5 });
  });

  it("reads the sign-up and guest limits from the environment", () => {
    vi.stubEnv("AUTH_RATE_LIMIT_SIGN_UP_MAX", "20");
    vi.stubEnv("AUTH_RATE_LIMIT_GUEST_MAX", " 1 ");
    const rules = authRateLimitConfig().customRules;
    expect(rules["/sign-up/email"]).toEqual({ window: 60, max: 20 });
    expect(rules["/sign-in/anonymous"]).toEqual({ window: 60, max: 1 });
  });

  it("keeps the default for a limit that is not a whole number from 1 to 600", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(accountCreationMax("LIMIT", undefined, 3)).toBe(3);
    expect(accountCreationMax("LIMIT", "  ", 3)).toBe(3);
    expect(warn).not.toHaveBeenCalled();

    for (const value of ["0", "-1", "2.5", "1e2", "ten", "601", "0x10"]) {
      expect(accountCreationMax("LIMIT", value, 3)).toBe(3);
    }
    expect(warn).toHaveBeenCalledTimes(7);
    expect(warn.mock.calls[0]?.[0]).toContain("LIMIT");
    expect(accountCreationMax("LIMIT", "600", 3)).toBe(600);
    warn.mockRestore();
  });
});
