type CookieAttributeUrls = {
  apiUrl: string;
  clientUrl: string;
  cookieDomain?: string;
};

export function getDefaultCookieAttributes({
  apiUrl,
  clientUrl,
  cookieDomain,
}: CookieAttributeUrls) {
  const parsedApiUrl = (() => {
    try {
      return new URL(apiUrl);
    } catch {
      return undefined;
    }
  })();
  const isHttps = parsedApiUrl?.protocol === "https:";
  const isCrossSubdomain = (() => {
    try {
      const apiHost = parsedApiUrl?.hostname;
      const clientHost = new URL(clientUrl).hostname;
      return (
        apiHost !== undefined &&
        apiHost !== clientHost &&
        apiHost !== "localhost" &&
        clientHost !== "localhost"
      );
    } catch {
      return false;
    }
  })();

  return {
    sameSite:
      isCrossSubdomain && isHttps ? ("none" as const) : ("lax" as const),
    secure: isHttps,
    partitioned: isCrossSubdomain && isHttps,
    domain: cookieDomain || undefined,
  };
}

// Cookies that carry a credential and are always set on Path=/ with no
// Domain, the two things a __Host- cookie must have. Better Auth's other
// cookies (sign-in state, the cross-site hand-off mark on /api/auth, SAML
// request bindings on their own path) keep their names.
const HOST_PREFIX_COOKIES = [
  "session_token",
  "session_data",
  "shared_device",
] as const;

type AuthCookieSettings = CookieAttributeUrls & {
  /** AUTH_COOKIE_HOST_PREFIX: opt in to __Host- session cookie names. */
  hostPrefix?: string;
};

export function isHostPrefixRequested(value: string | undefined) {
  return value?.trim().toLowerCase() === "true";
}

/**
 * Better Auth's `advanced` cookie options. Without AUTH_COOKIE_HOST_PREFIX
 * the cookie names stay exactly as before (`__Secure-better-auth.*` over
 * HTTPS, `better-auth.*` over HTTP), so nobody is signed out by an upgrade.
 *
 * With it, on HTTPS and without COOKIE_DOMAIN, the session cookies are named
 * `__Host-better-auth.*`: the browser then refuses them unless they are
 * Secure, host-only and on Path=/, so no other host of the site can plant or
 * overwrite one. Plain HTTP or a shared cookie domain can't satisfy that, so
 * the setting is ignored there (`hostPrefixIgnored` says why).
 */
export function getAuthCookieOptions({
  hostPrefix,
  ...urls
}: AuthCookieSettings) {
  const defaultCookieAttributes = getDefaultCookieAttributes(urls);
  if (!isHostPrefixRequested(hostPrefix)) {
    return { defaultCookieAttributes };
  }
  if (!defaultCookieAttributes.secure) {
    return {
      defaultCookieAttributes,
      hostPrefixIgnored: "the API URL is not HTTPS",
    };
  }
  if (defaultCookieAttributes.domain) {
    return {
      defaultCookieAttributes,
      hostPrefixIgnored: "COOKIE_DOMAIN is set",
    };
  }
  return {
    defaultCookieAttributes,
    // Better Auth puts its __Secure- prefix in front of custom names too, so
    // it is switched off and written into the prefix instead: every other
    // cookie keeps its current `__Secure-better-auth.*` name, and Secure
    // still comes from defaultCookieAttributes.
    useSecureCookies: false,
    cookiePrefix: "__Secure-better-auth",
    cookies: Object.fromEntries(
      HOST_PREFIX_COOKIES.map((cookie) => [
        cookie,
        {
          name: `__Host-better-auth.${cookie}`,
          attributes: { secure: true, path: "/", domain: undefined },
        },
      ]),
    ),
  };
}
