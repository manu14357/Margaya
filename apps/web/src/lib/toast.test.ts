import { afterEach, describe, expect, it, vi } from "vitest";

const { add } = vi.hoisted(() => ({ add: vi.fn(() => "id") }));
vi.mock("@/components/ui/toast", () => ({ toastManager: { add } }));
vi.mock("i18next", () => ({ default: { t: (key: string) => key } }));

import { toast } from "./toast";

afterEach(() => vi.clearAllMocks());

function shown(title: string) {
  toast.error(title);
  return add.mock.lastCall?.[0 as never] as unknown as { title: string };
}

describe("toast.error", () => {
  it.each([
    ["", "common:error.messages.server"],
    ["  ", "common:error.messages.server"],
    ["Internal Server Error", "common:error.messages.server"],
    [
      '{"message":"Internal Server Error","requestId":"r1"}',
      "common:error.messages.server",
    ],
    ["<!DOCTYPE html><title>502</title>", "common:error.messages.server"],
    ["Failed to fetch", "common:error.messages.cors"],
    [
      "Failed to connect to API server at http://x. This might be due to CORS",
      "common:error.messages.cors",
    ],
  ])("says %j in plain words", (title, expected) => {
    expect(shown(title).title).toBe(expected);
  });

  it("keeps a message written for people", () => {
    expect(shown("Enter a name").title).toBe("Enter a name");
    expect(shown('{"message":"Enter a name"}').title).toBe("Enter a name");
    expect(shown("{name} is taken").title).toBe("{name} is taken");
    expect(shown("unitPrice: a number").title).toBe("Unit price: a number");
  });
});
