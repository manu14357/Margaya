import { describe, expect, it } from "vitest";
import {
  createRedactor,
  passesLuhn,
  redactChatContent,
  redactLogArgs,
} from "../../../apps/api/src/ai/redact";

describe("PII redaction", () => {
  it("replaces emails, phones, cards, IBANs and tokens, and restores them", () => {
    const redactor = createRedactor();
    const text = [
      "Mail ana@example.com or call +49 30 1234 5678.",
      "Card 4111 1111 1111 1111, IBAN DE89 3704 0044 0532 0130 00.",
      "Token sk-ant-abcdefghijklmnop and ghp_abcdefghijklmnopqrstuvwxyz0123.",
    ].join("\n");
    const redacted = redactor.redact(text);
    expect(redacted).not.toContain("ana@example.com");
    expect(redacted).not.toContain("1234 5678");
    expect(redacted).not.toContain("4111 1111");
    expect(redacted).not.toContain("DE89");
    expect(redacted).not.toContain("sk-ant-");
    expect(redacted).not.toContain("ghp_");
    expect(redacted).toContain("[EMAIL_1]");
    expect(redacted).toContain("[PHONE_1]");
    expect(redacted).toContain("[CARD_1]");
    expect(redacted).toContain("[IBAN_1]");
    expect(redacted).toContain("[SECRET_1]");
    expect(redacted).toContain("[SECRET_2]");
    expect(redactor.restore(redacted)).toBe(text);
    expect(redactor.count).toBe(6);
  });

  it("gives the same value the same placeholder", () => {
    const redactor = createRedactor();
    expect(redactor.redact("a@b.io, a@b.io and c@d.io")).toBe(
      "[EMAIL_1], [EMAIL_1] and [EMAIL_2]",
    );
  });

  it("leaves dates, task keys, short numbers and plain ids alone", () => {
    const redactor = createRedactor();
    const text =
      "WEB-12 is due 2026-10-21 at 14:30; estimate 13 points; id 1234567890123.";
    expect(redactor.redact(text)).toBe(text);
    expect(redactor.count).toBe(0);
  });

  it("only takes Luhn-valid numbers for cards", () => {
    expect(passesLuhn("4111 1111 1111 1111")).toBe(true);
    expect(passesLuhn("4111 1111 1111 1112")).toBe(false);
  });

  it("restores placeholders split across stream chunks", () => {
    const redactor = createRedactor();
    redactor.redact("ana@example.com");
    const stream = redactor.restoreStream();
    const out = [
      stream.push("Write to [EMA"),
      stream.push("IL_1] to"),
      stream.push("day [unrelated"),
      stream.flush(),
    ].join("");
    expect(out).toBe("Write to ana@example.com today [unrelated");
  });

  it("redacts a replayed tool call's input, in every nested string", () => {
    const redactor = createRedactor();
    // The same person was named earlier in the conversation.
    const text = redactChatContent(
      { type: "text", text: "Assign it to ana@example.com" },
      redactor,
    );
    const call = redactChatContent(
      {
        type: "tool_use",
        id: "call-1",
        name: "update_task",
        input: {
          taskId: "task-1",
          note: "Ask ana@example.com or +49 30 1234 5678",
          watchers: [{ email: "ben@example.com" }],
          points: 3,
          done: false,
          parent: null,
        },
      },
      redactor,
    );
    expect(text).toEqual({ type: "text", text: "Assign it to [EMAIL_1]" });
    expect(call).toEqual({
      type: "tool_use",
      id: "call-1",
      name: "update_task",
      input: {
        taskId: "task-1",
        note: "Ask [EMAIL_1] or [PHONE_1]",
        watchers: [{ email: "[EMAIL_2]" }],
        points: 3,
        done: false,
        parent: null,
      },
    });
    expect(JSON.stringify(call)).not.toContain("example.com");
  });

  it("redacts tool results and leaves images alone", () => {
    const redactor = createRedactor();
    expect(
      redactChatContent(
        {
          type: "tool_result",
          toolUseId: "call-1",
          content: "ana@example.com",
        },
        redactor,
      ),
    ).toEqual({
      type: "tool_result",
      toolUseId: "call-1",
      content: "[EMAIL_1]",
    });
    const image = {
      type: "image",
      mediaType: "image/png",
      data: "AAAA",
    } as const;
    expect(redactChatContent(image, redactor)).toBe(image);
  });

  it("keeps step log arguments redacted at any depth, short and bounded", () => {
    const deep = {
      a: { b: { c: { d: { e: { f: { g: "ana@example.com" } } } } } },
    };
    const logged = redactLogArgs({
      title: "x".repeat(300),
      contact: { email: "ana@example.com", notes: ["call +49 30 1234 5678"] },
      // Built at run time so secret scanners don't take the fake key for a
      // real one.
      headers: [
        {
          authorization: `Bearer ${["sk", "live", "abcdefghijklmnopqrstuvwx"].join("_")}`,
        },
      ],
      many: Array.from({ length: 80 }, (_, i) => i),
      deep,
      count: 3,
      none: null,
    });
    const text = JSON.stringify(logged);
    expect(text).not.toContain("example.com");
    expect(text).not.toContain("1234 5678");
    expect(text).not.toContain("sk_live_");
    expect(logged.title).toBe(`${"x".repeat(120)}… (300 characters)`);
    expect(logged.contact).toEqual({
      email: "[EMAIL_1]",
      notes: ["call [PHONE_1]"],
    });
    expect(logged.many).toHaveLength(50);
    expect(logged.count).toBe(3);
    expect(logged.none).toBeNull();
  });
});
