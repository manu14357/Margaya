import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { taskFingerprints } = await import(
  "../../../apps/api/src/task-approval/fingerprint"
);
const { fingerprintToken } = await import(
  "../../../apps/api/src/task-approval/state"
);

const dialect = new PgDialect();

function capture() {
  const queries: string[] = [];
  const reader = {
    execute: vi.fn(async (query: SQL) => {
      queries.push(dialect.sqlToQuery(query).sql);
      return {
        rows: [
          {
            id: "t1",
            title: "a",
            description: "b",
            fields: "c",
            attachments: "d",
          },
        ],
      };
    }),
  };
  return { queries, reader };
}

describe("task approval fingerprint", () => {
  it("leaves formula field values out, since they are derived", async () => {
    const { queries, reader } = capture();
    // biome-ignore lint/suspicious/noExplicitAny: a stand-in reader
    await taskFingerprints(["t1"], reader as any);
    const [query] = queries;
    expect(query).toContain("custom_field_definition");
    expect(query).toMatch(/d\.type <> 'formula'/);
  });

  // Lane C: an MRB approval covers the NCR's material and dispositions.
  it("counts NCR lines as fields, adding nothing when there are none", async () => {
    const { queries, reader } = capture();
    // biome-ignore lint/suspicious/noExplicitAny: a stand-in reader
    await taskFingerprints(["t1"], reader as any);
    const [query] = queries;
    expect(query).toContain("from quality_issue_line l");
    expect(query).toContain("l.disposition");
    // '#ncr:' || null is null, so a task without lines keeps its old hash.
    expect(query).toMatch(/coalesce\('#ncr:' \|\| \(/);
  });

  it("reads nothing for no tasks", async () => {
    const { reader } = capture();
    // biome-ignore lint/suspicious/noExplicitAny: a stand-in reader
    expect((await taskFingerprints([], reader as any)).size).toBe(0);
    expect(reader.execute).not.toHaveBeenCalled();
  });

  it("joins the parts into one token in a fixed order", () => {
    expect(
      fingerprintToken({
        attachments: "d",
        fields: "c",
        description: "b",
        title: "a",
      }),
    ).toBe("a.b.c.d");
  });
});
