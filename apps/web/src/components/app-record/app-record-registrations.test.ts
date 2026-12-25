import { Boxes } from "lucide-react";
import { describe, expect, it } from "vitest";
import { DESTINATION_META } from "@/components/common/shell-destinations";
import { getEntityIcon, getEntityPath } from "@/lib/entity-links";
import "./app-record-registrations";

const record = (path?: string) =>
  ({
    type: "app_record",
    id: "item:i1",
    icon: null,
    projectId: null,
    details: path ? { path } : null,
  }) as unknown as Parameters<typeof getEntityIcon>[0];

describe("app records in favorites and recents", () => {
  it("wear their app's mark and open their own page", () => {
    expect(getEntityIcon(record("items/item/i1"))).toBe(
      DESTINATION_META.items.icon,
    );
    expect(getEntityPath(record("items/item/i1"), "w1")).toBe(
      "/dashboard/workspace/w1/items/item/i1",
    );
  });

  it("fall back to a plain mark", () => {
    expect(getEntityIcon(record("project/p1/task/t1"))).toBe(Boxes);
    expect(getEntityIcon(record())).toBe(Boxes);
  });
});
