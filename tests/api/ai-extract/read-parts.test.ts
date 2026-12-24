import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentContent } from "../../../apps/api/src/ai-extract/document-types";
import {
  type AiCaller,
  readFields,
} from "../../../apps/api/src/ai-extract/reading";

type Call = {
  prompt: string;
  signal: AbortSignal;
  answer: (value: unknown) => void;
  fail: (error: Error) => void;
};
const gateway = vi.hoisted(() => ({ calls: [] as unknown[], free: 2 }));
const calls = gateway.calls as Call[];

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/ai/gateway", () => ({
  freeAiSlots: () => gateway.free,
  aiCompleteJson: (input: {
    messages: { content: { text?: string }[] }[];
    signal: AbortSignal;
  }) =>
    new Promise((resolve, reject) => {
      input.signal.addEventListener("abort", () =>
        reject(new Error("cancelled")),
      );
      calls.push({
        prompt: input.messages[0]?.content.map((c) => c.text).join("\n") ?? "",
        signal: input.signal,
        answer: (value) => resolve({ value }),
        fail: reject,
      });
    }),
}));

/** Pages of 60 rows: one part each. */
const document = (pages: number): DocumentContent => ({
  kind: "pdf",
  pageCount: pages,
  truncated: false,
  pages: Array.from({ length: pages }, (_, at) => ({
    page: at + 1,
    width: 595,
    height: 842,
    image: null,
    lines: Array.from({ length: 60 }, (_, index) => {
      const words = [`P-${at + 1}-${index}`, "Bar", "10", "1.50"];
      const box = { x: 0, y: index / 60, w: 0.5, h: 0.01 };
      return {
        id: `${at + 1}:${index + 1}`,
        text: words.join(" "),
        box,
        words: words.map((text) => ({ text, box, angle: 0 })),
      };
    }),
  })),
});
const answerOf = (page: number, rows = 60) => ({
  documentType: "supplier_bill",
  dateOrder: "dmy",
  decimalMark: ".",
  fields: [],
  lines: Array.from({ length: rows }, (_, index) => ({
    at: [`${page}:${index + 1}`],
    page: 0,
    box: [],
    cells: [{ key: "part_number", text: `P-${page}-${index}`, sure: true }],
  })),
});
const caller = {
  scope: { workspaceId: "w1", userId: "u1" },
  app: "purchasing",
  projectIds: [],
  dataTier: "private",
} as unknown as AiCaller;
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  calls.length = 0;
  gateway.free = 2;
});

describe("reading a long document in parts", () => {
  it("asks one part after the other while the person has only two calls", async () => {
    const reading = readFields(caller, "supplier_bill", document(2));
    await settle();
    expect(calls).toHaveLength(1);
    calls[0]?.answer(answerOf(1));
    await settle();
    expect(calls).toHaveLength(2);
    calls[1]?.answer(answerOf(2));
    expect((await reading).lines).toHaveLength(120);
  });

  it("asks two at once when one call stays free, and keeps the rows in order", async () => {
    gateway.free = 3;
    const progress: string[] = [];
    const reading = readFields(
      caller,
      "supplier_bill",
      document(3),
      ({ done, total }) => progress.push(`${done}/${total}`),
    );
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.prompt).toContain("part 2 of 3");
    // The second is quicker.
    calls[1]?.answer(answerOf(2));
    await settle();
    calls[0]?.answer(answerOf(1));
    await settle();
    expect(calls).toHaveLength(3);
    calls[2]?.answer(answerOf(3));
    const { lines, truncated } = await reading;
    const parts = lines.map((line) => line.cells[0]?.value);
    expect([parts[0], parts[60], parts[179]]).toEqual([
      "P-1-0",
      "P-2-0",
      "P-3-59",
    ]);
    expect(truncated).toBe(false);
    expect(progress).toEqual(["0/3", "1/3", "2/3", "3/3"]);
  });

  it("fails once, with the first reason, and stops the other part", async () => {
    gateway.free = 3;
    const reading = readFields(caller, "supplier_bill", document(2));
    const refused = expect(reading).rejects.toThrow("The budget is used up");
    await settle();
    calls[1]?.fail(new Error("The budget is used up"));
    await refused;
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("stops asking once 200 rows are read", async () => {
    const reading = readFields(caller, "supplier_bill", document(6));
    for (const page of [1, 2, 3, 4]) {
      await settle();
      calls[page - 1]?.answer(answerOf(page));
    }
    const { lines, truncated } = await reading;
    expect(calls).toHaveLength(4);
    expect(lines).toHaveLength(200);
    expect(truncated).toBe(true);
  });
});
