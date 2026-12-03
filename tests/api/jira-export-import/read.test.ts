import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { JiraExportIssue } from "../../../apps/api/src/jira-export-import/issue";
import {
  linksByIssue,
  openExport,
  READ_MESSAGES,
} from "../../../apps/api/src/jira-export-import/read";
import { XML_MESSAGES } from "../../../apps/api/src/jira-export-import/xml";
import { API_JSON, FLAT_JSON, LIST_XML } from "./fixtures";

const folder = mkdtempSync(join(tmpdir(), "margaya-export-test-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

let files = 0;
function fileOf(content: string) {
  files += 1;
  const path = join(folder, `export-${files}`);
  writeFileSync(path, content);
  return path;
}

async function readAll(content: string) {
  const truncated: string[] = [];
  const reader = await openExport(fileOf(content), {
    truncated: (what) => truncated.push(what),
  });
  const issues: JiraExportIssue[] = [];
  const batchSizes: number[] = [];
  for await (const batch of reader.batches) {
    batchSizes.push(batch.issues.length);
    issues.push(...batch.issues);
  }
  return { reader, issues, batchSizes, truncated };
}

describe("openExport", () => {
  it("reads a JSON export of issues with fields", async () => {
    const { reader, issues } = await readAll(JSON.stringify(API_JSON, null, 2));
    expect(reader.format).toBe("json");
    expect(issues.map((issue) => issue.key)).toEqual([
      "OPS-1",
      "OPS-2",
      "OPS-3",
    ]);
    expect(issues.map((issue) => issue.line)).toEqual([1, 2, 3]);
    expect(issues[0]?.history).toHaveLength(3);
  });

  it("reads a flat JSON export, with its users and loose links", async () => {
    const { reader, issues } = await readAll(`﻿${JSON.stringify(FLAT_JSON)}`);
    expect(issues.map((issue) => issue.key)).toEqual([
      "OPS-11",
      "OPS-12",
      "OPS-13",
    ]);
    expect(issues[0]?.assignee).toBe("ada@example.com");
    expect(issues[0]?.reporter).toBe("Sam Outside");
    expect(reader.looseLinks).toHaveLength(3);
    const links = linksByIssue(reader.looseLinks);
    expect(links.get("2")).toEqual([{ parent: true, link: null, target: "1" }]);
    expect(links.get("3")).toEqual([
      {
        parent: false,
        target: "1",
        link: { kind: "duplicate", direction: "outward", key: "1" },
      },
    ]);
  });

  it("reads the XML view of an issue list", async () => {
    const { reader, issues } = await readAll(LIST_XML);
    expect(reader.format).toBe("xml");
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatchObject({
      key: "OPS-21",
      id: "20021",
      summary: "Export fails & hangs",
      description: "Run the **export** twice.\n\n- first\n- second",
      issueType: "Bug",
      priority: "Critical",
      status: "In Progress",
      statusCategory: "In Progress",
      assignee: "Ada Lovelace",
      reporter: "Sam Outside",
      labels: ["export", "data"],
      components: ["API"],
      sprints: ["Sprint 7"],
      storyPoints: 3,
      originalEstimateSeconds: 3600,
      links: [{ kind: "related", direction: "outward", key: "OPS-22" }],
      attachments: [{ name: "dump.zip", url: null }],
      history: [],
      markdown: true,
    });
    expect(issues[0]?.created?.date.toISOString()).toBe(
      "2024-01-15T10:00:00.000Z",
    );
    expect(issues[0]?.updated?.date.toISOString()).toBe(
      "2024-01-16T10:30:00.000Z",
    );
    expect(issues[0]?.comments.map(({ hash: _hash, ...rest }) => rest)).toEqual(
      [
        {
          author: "Sam Outside",
          createdAt: new Date("2024-01-15T12:00:00.000Z"),
          body: "Also on _staging_.",
        },
        {
          author: "Ada Lovelace",
          createdAt: new Date("2024-01-15T13:00:00.000Z"),
          body: "Fixed in [this change](https://example.com/c/1).",
        },
      ],
    );
    expect(issues[1]).toMatchObject({
      key: "OPS-22",
      assignee: "",
      statusCategory: "To Do",
      parent: "OPS-21",
      description: "",
    });
  });

  it("hands on a large file in batches", async () => {
    const issues = Array.from({ length: 120 }, (_, n) => ({
      key: `BIG-${n + 1}`,
      fields: { summary: `Issue ${n + 1}`, description: "d".repeat(5000) },
    }));
    const json = await readAll(JSON.stringify({ issues }));
    expect(json.issues).toHaveLength(120);
    expect(json.batchSizes.every((size) => size <= 50)).toBe(true);
    expect(json.batchSizes.length).toBeGreaterThanOrEqual(3);

    const items = issues
      .map(
        (issue) =>
          `<item><key id="${issue.key}">${issue.key}</key><summary>${issue.fields.summary}</summary><description>${issue.fields.description}</description></item>`,
      )
      .join("\n");
    const xml = await readAll(`<rss><channel>${items}</channel></rss>`);
    expect(xml.issues.map((issue) => issue.key)).toEqual(
      issues.map((issue) => issue.key),
    );
    expect(xml.batchSizes.every((size) => size <= 50)).toBe(true);
  });

  it("refuses an XML file with a document type", async () => {
    const bomb = `<?xml version="1.0"?>
<!DOCTYPE rss [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]>
<rss><channel><item><key>X-1</key><summary>&b;</summary></item></channel></rss>`;
    await expect(readAll(bomb)).rejects.toThrow(XML_MESSAGES.doctype);
  });

  it("refuses files that are no issue export", async () => {
    await expect(readAll("Summary,Status\nA,B\n")).rejects.toThrow(
      READ_MESSAGES.unknown,
    );
    await expect(readAll("<backup><Issue id='1'/></backup>")).rejects.toThrow(
      READ_MESSAGES.notIssues,
    );
    await expect(readAll("<rss><channel></channel></rss>")).rejects.toThrow(
      READ_MESSAGES.notIssues,
    );
    await expect(readAll('{"issues":[]}')).rejects.toThrow(
      READ_MESSAGES.noIssues,
    );
    await expect(readAll('{"total":3,"values":[1,2,3]}')).rejects.toThrow(
      READ_MESSAGES.noIssues,
    );
  });
});
