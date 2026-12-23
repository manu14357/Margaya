import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectAgentSection, mcpAddress } from "./connect-agent-section";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("ConnectAgentSection", () => {
  it("names this server's MCP address, for a separate or a same-origin API", () => {
    vi.stubEnv("VITE_API_URL", "https://api.plant.example.test");
    expect(mcpAddress("https://app.plant.example.test")).toBe(
      "https://api.plant.example.test/api/mcp",
    );
    vi.stubEnv("VITE_API_URL", "/api");
    expect(mcpAddress("https://plant.example.test")).toBe(
      "https://plant.example.test/api/mcp",
    );
  });

  it("puts the address in the setup prompt", () => {
    vi.stubEnv("VITE_API_URL", "https://api.plant.example.test");
    render(<ConnectAgentSection />);
    expect(
      (
        screen.getByLabelText(
          "settings:connectAgent.address",
        ) as HTMLInputElement
      ).value,
    ).toBe("https://api.plant.example.test/api/mcp");
    expect(
      (
        screen.getByLabelText(
          "settings:connectAgent.promptLabel",
        ) as HTMLTextAreaElement
      ).value,
    ).toContain("https://api.plant.example.test/api/mcp");
  });
});
