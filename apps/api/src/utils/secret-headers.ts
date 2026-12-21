const SECRET_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "x-share-token",
  // The supplier portal's session and invite tokens.
  "x-supplier-session",
  "x-portal-invite",
]);

/** Takes credentials out of the request an error report carries. */
export function withoutSecretHeaders<
  Event extends { request?: { headers?: Record<string, string> } },
>(event: Event): Event {
  const headers = event.request?.headers;
  for (const name of Object.keys(headers ?? {})) {
    if (SECRET_HEADERS.has(name.toLowerCase())) delete headers?.[name];
  }
  return event;
}
