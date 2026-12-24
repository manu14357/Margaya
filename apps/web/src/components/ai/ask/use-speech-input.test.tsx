import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSpeechInput } from "./use-speech-input";

const input = { workspaceId: "w1", lang: "en-US", onText: vi.fn() };
const supported = (more: { server: boolean; blocked?: boolean }) =>
  renderHook(() => useSpeechInput({ ...input, ...more })).result.current
    .supported;

describe("whether there is a microphone", () => {
  beforeEach(() => {
    // A browser with speech recognition of its own.
    vi.stubGlobal("SpeechRecognition", class {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it("uses the browser's own recognition while the server has none", () => {
    expect(supported({ server: false })).toBe(true);
  });

  it("is gone when the workspace's policy leaves speech out", () => {
    expect(supported({ server: false, blocked: true })).toBe(false);
  });
});
