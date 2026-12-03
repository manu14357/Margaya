import { describe, expect, it } from "vitest";
import {
  createJsonSplitter,
  JSON_LIMITS,
  JSON_MESSAGES,
  type JsonPath,
} from "../../../apps/api/src/jira-export-import/json-stream";

const isIssue = (path: JsonPath) =>
  (path.length === 2 && path[0] === "issues") ||
  (path.length === 1 && typeof path[0] === "number");

function split(source: string, size = source.length || 1, wants = isIssue) {
  const found: Array<[string, unknown]> = [];
  const splitter = createJsonSplitter(wants, (path, value) =>
    found.push([path.join("."), value]),
  );
  for (let index = 0; index < source.length; index += size) {
    splitter.write(source.slice(index, index + size));
  }
  splitter.end();
  return found;
}

const FILE = JSON.stringify(
  {
    expand: "names,schema",
    total: 2,
    nested: { issues: [{ key: "NOT-1" }], 'a"b': [1, 2.5e3, true, null] },
    issues: [
      {
        key: "OPS-1",
        fields: { summary: 'Braces } ] " in \\ text', n: [1, [2]] },
      },
      "skipped",
      { key: "OPS-2", fields: { summary: "Zweite ✓ é" } },
    ],
    tail: "}{][",
  },
  null,
  2,
);

describe("createJsonSplitter", () => {
  it("hands on only the objects at wanted places, parsed", () => {
    expect(split(FILE)).toEqual([
      [
        "issues.0",
        {
          key: "OPS-1",
          fields: { summary: 'Braces } ] " in \\ text', n: [1, [2]] },
        },
      ],
      ["issues.2", { key: "OPS-2", fields: { summary: "Zweite ✓ é" } }],
    ]);
  });

  it("finds the same whatever the size of the pieces it is fed", () => {
    const whole = split(FILE);
    for (const size of [1, 2, 3, 7, 16, 100]) {
      expect(split(FILE, size)).toEqual(whole);
    }
  });

  it("reads a file that is a list of issues", () => {
    expect(split('﻿ [ {"key":"A-1"} , {"key":"A-2"} ] \n', 4)).toEqual([
      ["0", { key: "A-1" }],
      ["1", { key: "A-2" }],
    ]);
  });

  it("tells keys apart from the same text as a value", () => {
    const found = split(
      '{"a":"issues","issues":[{"k":1}],"b":{"issues":[{"k":2}]}}',
    );
    expect(found).toEqual([["issues.0", { k: 1 }]]);
  });

  it("refuses a file nested too deeply", () => {
    const deep = `${"[".repeat(JSON_LIMITS.depth + 1)}${"]".repeat(JSON_LIMITS.depth + 1)}`;
    expect(() => split(deep, 50, () => false)).toThrow(JSON_MESSAGES.tooDeep);
  });

  it("refuses one entry that is too large, before parsing it", () => {
    const splitter = createJsonSplitter(isIssue, () => {});
    splitter.write('[{"text":"');
    const piece = "x".repeat(1024 * 1024);
    expect(() => {
      for (let sent = 0; sent <= JSON_LIMITS.valueChars; sent += piece.length) {
        splitter.write(piece);
      }
    }).toThrow(JSON_MESSAGES.tooLarge);
  });

  it("refuses a key that is too long", () => {
    expect(() =>
      split(`{"${"k".repeat(JSON_LIMITS.keyChars + 1)}":1}`),
    ).toThrow(JSON_MESSAGES.tooLarge);
  });

  it("refuses what is not JSON", () => {
    for (const bad of [
      "",
      "   ",
      "{",
      '{"issues":[{"key":"A-1"}',
      '{"issues":[{"key":}]}',
      "[1,2]]",
      "[}",
      '{"a":1}{"b":2}',
      '{"a"',
      "{1:2}",
    ]) {
      expect(() => split(bad), bad).toThrow(JSON_MESSAGES.malformed);
    }
  });
});
