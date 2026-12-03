import open from "open";
import {
  fetchNoRedirect,
  MAX_AUTH_RESPONSE_BYTES,
  readBoundedJson,
} from "../utils/http.js";
import { pollDeviceAccessToken, requestDeviceCode } from "./device-flow.js";
import {
  clearCredentials,
  loadCredentials,
  type StoredCredentials,
  saveCredentials,
} from "./token-store.js";

export type AuthServiceOptions = {
  baseUrl: string;
  clientId: string;
  apiKey?: string;
};

type TokenValidationResult = "valid" | "invalid" | "unknown";

function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

export class AuthService {
  readonly baseUrl: string;
  readonly clientId: string;
  private readonly apiKey?: string;
  private activeGetAccessTokenPromise?: Promise<string>;

  constructor(options: AuthServiceOptions) {
    this.baseUrl = options.baseUrl;
    this.clientId = options.clientId;
    this.apiKey = options.apiKey;
  }

  /**
   * True when a pre-created Margaya API key is used instead of the interactive
   * device flow. Callers use this to avoid clearing/retrying auth on a 401.
   */
  get usingApiKey(): boolean {
    return Boolean(this.apiKey);
  }

  async clearToken(): Promise<void> {
    // Nothing to clear for API-key auth; the key is static config.
    if (this.apiKey) return;
    await clearCredentials();
  }

  private async validateAccessToken(
    token: string,
  ): Promise<TokenValidationResult> {
    try {
      const res = await fetchNoRedirect(
        `${this.baseUrl}/api/auth/get-session`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (res.status === 401) {
        return "invalid";
      }
      if (!res.ok) {
        return "unknown";
      }
      const data = (await readBoundedJson(
        res,
        MAX_AUTH_RESPONSE_BYTES,
        "get-session",
      )) as { user?: { id?: string } } | null;
      return data?.user?.id ? "valid" : "unknown";
    } catch {
      return "unknown";
    }
  }

  private log(msg: string): void {
    console.error(`[margaya-mcp] ${msg}`);
  }

  /**
   * Returns a valid access token, running the device authorization flow if needed.
   */
  async getAccessToken(): Promise<string> {
    // Non-interactive auth: a pre-created Margaya API key (MARGAYA_API_KEY) is sent
    // as a Bearer token, which the REST API already accepts. This skips the
    // device flow so the MCP server works in headless/Docker environments.
    if (this.apiKey) {
      return this.apiKey;
    }

    if (this.activeGetAccessTokenPromise) {
      return await this.activeGetAccessTokenPromise;
    }

    this.activeGetAccessTokenPromise = (async () => {
      const cached = await loadCredentials();
      if (
        cached &&
        cached.baseUrl === this.baseUrl &&
        cached.clientId === this.clientId &&
        cached.accessToken
      ) {
        const validation = await this.validateAccessToken(cached.accessToken);
        // Fail-open for "unknown": validateAccessToken returns "unknown" on transient HTTP/network
        // errors or ambiguous responses. Treating "unknown" like "valid" avoids clearToken() and a full
        // device re-auth so flaky connectivity does not wipe cached.accessToken; only "invalid" forces
        // a fresh login. Tests should cover both unknown and invalid paths.
        if (validation === "valid" || validation === "unknown") {
          return cached.accessToken;
        }
        await this.clearToken();
      }

      const code = await requestDeviceCode(this.baseUrl, this.clientId);
      const verifyUrl = code.verification_uri_complete || code.verification_uri;
      // The address comes from the server: only a web page is ever opened.
      if (!isWebUrl(verifyUrl)) {
        throw new Error(
          "The server sent a sign-in address that is not a web page; nothing was opened. Check MARGAYA_API_URL.",
        );
      }
      this.log(
        `Open ${verifyUrl} and approve this device. User code: ${code.user_code}`,
      );

      try {
        await open(verifyUrl);
      } catch {
        this.log("Could not open a browser automatically; use the URL above.");
      }

      const accessToken = await pollDeviceAccessToken(
        this.baseUrl,
        this.clientId,
        code.device_code,
        code.interval,
        { log: (m) => this.log(m) },
      );

      const toStore: StoredCredentials = {
        version: 1,
        baseUrl: this.baseUrl,
        clientId: this.clientId,
        accessToken,
      };
      await saveCredentials(toStore);
      return accessToken;
    })();

    try {
      return await this.activeGetAccessTokenPromise;
    } finally {
      this.activeGetAccessTokenPromise = undefined;
    }
  }
}
