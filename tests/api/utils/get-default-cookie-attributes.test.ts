import { createCookieGetter, getCookies } from "better-auth/cookies";
import { describe, expect, it } from "vitest";
import {
  getAuthCookieOptions,
  getDefaultCookieAttributes,
  isHostPrefixRequested,
} from "../../../apps/api/src/utils/get-default-cookie-attributes";

describe("getDefaultCookieAttributes", () => {
  it("marks same-domain HTTPS cookies as secure", () => {
    const attributes = getDefaultCookieAttributes({
      apiUrl: "https://margaya.example.com/api",
      clientUrl: "https://margaya.example.com",
    });

    expect(attributes).toEqual({
      sameSite: "lax",
      secure: true,
      partitioned: false,
      domain: undefined,
    });
  });

  it("uses cross-subdomain attributes for HTTPS deployments", () => {
    const attributes = getDefaultCookieAttributes({
      apiUrl: "https://api.example.com",
      clientUrl: "https://app.example.com",
      cookieDomain: ".example.com",
    });

    expect(attributes).toEqual({
      sameSite: "none",
      secure: true,
      partitioned: true,
      domain: ".example.com",
    });
  });

  it("keeps local HTTP cookies compatible with development", () => {
    const attributes = getDefaultCookieAttributes({
      apiUrl: "http://localhost:1337",
      clientUrl: "http://localhost:5173",
    });

    expect(attributes).toEqual({
      sameSite: "lax",
      secure: false,
      partitioned: false,
      domain: undefined,
    });
  });

  it("handles uppercase HTTPS schemes", () => {
    const attributes = getDefaultCookieAttributes({
      apiUrl: "HTTPS://api.example.com",
      clientUrl: "HTTPS://app.example.com",
    });

    expect(attributes).toEqual({
      sameSite: "none",
      secure: true,
      partitioned: true,
      domain: undefined,
    });
  });
});

// The cookies Better Auth itself derives from the options, as auth.ts passes
// them (baseURL is the API origin).
function cookiesFor(settings: Parameters<typeof getAuthCookieOptions>[0]) {
  const { hostPrefixIgnored, ...advanced } = getAuthCookieOptions(settings);
  const options = { baseURL: new URL(settings.apiUrl).origin, advanced };
  const createCookie = createCookieGetter(options);
  return {
    hostPrefixIgnored,
    ...getCookies(options),
    state: createCookie("state"),
    sharedDevice: createCookie("shared_device"),
  };
}

describe("getAuthCookieOptions", () => {
  const sameOrigin = {
    apiUrl: "https://margaya.example.com/api",
    clientUrl: "https://margaya.example.com",
  };
  const separateHosts = {
    apiUrl: "https://api.example.org",
    clientUrl: "https://app.example.net",
  };
  const localHttp = {
    apiUrl: "http://localhost:1337",
    clientUrl: "http://localhost:5173",
  };

  it("keeps today's cookie names unless the prefix is asked for", () => {
    for (const hostPrefix of [undefined, "", "false", "1", "yes"]) {
      const cookies = cookiesFor({ ...sameOrigin, hostPrefix });
      expect(cookies.sessionToken.name).toBe(
        "__Secure-better-auth.session_token",
      );
      expect(cookies.sessionToken.attributes).toMatchObject({
        sameSite: "lax",
        secure: true,
        httpOnly: true,
        path: "/",
      });
      expect(cookies.hostPrefixIgnored).toBeUndefined();
    }
    expect(cookiesFor(localHttp).sessionToken.name).toBe(
      "better-auth.session_token",
    );
  });

  it("uses __Host- session cookies on a same-origin HTTPS install", () => {
    const cookies = cookiesFor({ ...sameOrigin, hostPrefix: "true" });
    for (const cookie of [
      cookies.sessionToken,
      cookies.sessionData,
      cookies.sharedDevice,
    ]) {
      expect(cookie.name).toMatch(/^__Host-better-auth\./);
      expect(cookie.attributes).toMatchObject({
        sameSite: "lax",
        secure: true,
        path: "/",
      });
      expect(cookie.attributes.domain).toBeUndefined();
    }
    expect(cookies.sessionToken.name).toBe("__Host-better-auth.session_token");
    // The other cookies keep their names and stay Secure.
    expect(cookies.state.name).toBe("__Secure-better-auth.state");
    expect(cookies.state.attributes.secure).toBe(true);
    expect(cookies.dontRememberToken.name).toBe(
      "__Secure-better-auth.dont_remember",
    );
  });

  it("uses __Host- with SameSite=None on separately hosted HTTPS installs", () => {
    const cookies = cookiesFor({ ...separateHosts, hostPrefix: "TRUE" });
    expect(cookies.sessionToken.name).toBe("__Host-better-auth.session_token");
    expect(cookies.sessionToken.attributes).toMatchObject({
      sameSite: "none",
      secure: true,
      partitioned: true,
      path: "/",
    });
    expect(cookies.sessionToken.attributes.domain).toBeUndefined();
  });

  it("ignores the prefix on plain HTTP, where a __Host- cookie can't be set", () => {
    const cookies = cookiesFor({ ...localHttp, hostPrefix: "true" });
    expect(cookies.hostPrefixIgnored).toBe("the API URL is not HTTPS");
    expect(cookies.sessionToken.name).toBe("better-auth.session_token");
    expect(cookies.sessionToken.attributes).toMatchObject({
      sameSite: "lax",
      secure: false,
    });
  });

  it("ignores the prefix when COOKIE_DOMAIN shares the cookie across hosts", () => {
    const cookies = cookiesFor({
      apiUrl: "https://api.example.com",
      clientUrl: "https://app.example.com",
      cookieDomain: ".example.com",
      hostPrefix: "true",
    });
    expect(cookies.hostPrefixIgnored).toBe("COOKIE_DOMAIN is set");
    expect(cookies.sessionToken.name).toBe(
      "__Secure-better-auth.session_token",
    );
    expect(cookies.sessionToken.attributes.domain).toBe(".example.com");
  });

  it("reads the setting as a plain true or false", () => {
    expect(isHostPrefixRequested(" True ")).toBe(true);
    expect(isHostPrefixRequested("false")).toBe(false);
    expect(isHostPrefixRequested(undefined)).toBe(false);
  });
});
