import { describe, expect, it } from "vitest";
import { appNameList } from "./use-app-switch";

const t = (key: string) =>
  ({ "apps:quality.name": "Quality", "apps:maintenance.name": "Maintenance" })[
    key
  ] ?? key;

describe("appNameList", () => {
  it("joins the app names as a sentence in the reader's language", () => {
    expect(appNameList(["quality"], t, "en-US")).toBe("Quality");
    expect(appNameList(["quality", "maintenance"], t, "en-US")).toBe(
      "Quality and Maintenance",
    );
    expect(appNameList(["quality", "maintenance"], t, "de-DE")).toBe(
      "Quality und Maintenance",
    );
  });
});
