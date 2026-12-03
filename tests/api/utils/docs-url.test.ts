import { afterEach, describe, expect, it, vi } from "vitest";
import { protectedResourceMetadata } from "../../../apps/api/src/mcp/metadata";
import {
  DEFAULT_DOCS_URL,
  docsUrl,
} from "../../../apps/api/src/utils/docs-url";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("docsUrl", () => {
  it("uses the project's own site when MARGAYA_DOCS_URL is unset", () => {
    vi.stubEnv("MARGAYA_DOCS_URL", "");
    expect(docsUrl()).toBe(DEFAULT_DOCS_URL);
    expect(docsUrl("/core/integrations/mcp")).toBe(
      `${DEFAULT_DOCS_URL}/core/integrations/mcp`,
    );
  });

  it("follows MARGAYA_DOCS_URL, without a trailing slash", () => {
    vi.stubEnv("MARGAYA_DOCS_URL", " https://docs.example.com/margaya/ ");
    expect(docsUrl("/core")).toBe("https://docs.example.com/margaya/core");
    expect(
      protectedResourceMetadata("https://pm.example.com", "a2a")
        .resource_documentation,
    ).toBe("https://docs.example.com/margaya/core/integrations/a2a");
  });
});
