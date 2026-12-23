import { compareDecimal, isDecimalString } from "@margaya/apps";
import {
  httpUrl,
  jsonToMarkdown,
  markdownToJson,
  type PageDocument,
} from "@margaya/editor-schema";
import { HTTPException } from "hono/http-exception";
import type {
  ItemOperationStepKind,
  StepAnswer,
  WorkInstructionMedia,
} from "../database/schema";
import { MAX_CONTENT, MAX_OPTIONS, MAX_TEXT_ANSWER } from "./types";

// What a step may hold and what answers its check. Pure.

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

const LINK_SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);

function safeLink(href: unknown): boolean {
  try {
    // The base only serves links without a scheme, such as /dashboard/….
    const url = new URL(String(href ?? ""), "https://local.invalid");
    return LINK_SCHEMES.has(url.protocol);
  } catch {
    return false;
  }
}

/** Without the links that run something instead of opening an address. */
function withoutUnsafeLinks<T extends PageDocument["content"]>(nodes: T): T {
  return nodes?.map((node) => ({
    ...node,
    ...(node.marks && {
      marks: node.marks.filter(
        (mark) => mark.type !== "link" || safeLink(mark.attrs?.href),
      ),
    }),
    ...(node.content && { content: withoutUnsafeLinks(node.content) }),
  })) as T;
}

/**
 * A step's text as the editor's own markdown: read into the editor schema
 * and written back, so a tag, attribute or address the editor doesn't know
 * never reaches the database.
 */
export function cleanContent(raw: string): string {
  if (!raw.trim()) return "";
  const read = markdownToJson(raw);
  const text = jsonToMarkdown({
    ...read,
    content: withoutUnsafeLinks(read.content),
  }).trim();
  if (text.length > MAX_CONTENT) {
    bad(`content: At most ${MAX_CONTENT} characters`);
  }
  return text;
}

/** A video's address: http(s) and nothing that signs someone in. */
export function cleanVideoUrl(raw: string | null): string | null {
  const text = raw?.trim() ?? "";
  if (!text) return null;
  const url = httpUrl(text);
  if (!url) bad("videoUrl: Use a web address that starts with https://");
  const parsed = new URL(url);
  if (parsed.username || parsed.password) {
    bad("videoUrl: Remove the sign-in details from the address");
  }
  return parsed.toString();
}

export function mediaKind(mimeType: string): WorkInstructionMedia["kind"] {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  return "file";
}

export type StepCheck = {
  checkKind: ItemOperationStepKind | null;
  checkLabel: string | null;
  min: string | null;
  max: string | null;
  unit: string | null;
  options: string[];
};

const trimmed = (value: string | null) => value?.trim() || null;

/** The check with only the fields its kind uses, or 400. */
export function cleanCheck(input: StepCheck): StepCheck {
  const none = { min: null, max: null, unit: null, options: [] as string[] };
  if (!input.checkKind) return { checkKind: null, checkLabel: null, ...none };
  const base = {
    checkKind: input.checkKind,
    checkLabel: trimmed(input.checkLabel),
    ...none,
  };
  if (input.checkKind === "number") {
    for (const [field, value] of [
      ["min", input.min],
      ["max", input.max],
    ] as const) {
      if (value !== null && !isDecimalString(value)) {
        bad(`${field}: Not a number`);
      }
    }
    if (
      input.min !== null &&
      input.max !== null &&
      compareDecimal(input.min, input.max) > 0
    ) {
      bad("min: Must not be above the highest value");
    }
    return {
      ...base,
      min: input.min,
      max: input.max,
      unit: trimmed(input.unit),
    };
  }
  if (input.checkKind === "list") {
    const options = [
      ...new Set(input.options.map((option) => option.trim()).filter(Boolean)),
    ];
    if (options.length < 2) bad("options: Add at least two choices");
    if (options.length > MAX_OPTIONS) {
      bad(`options: At most ${MAX_OPTIONS} choices`);
    }
    return { ...base, options };
  }
  return base;
}

export type AnswerInput = {
  value?: string | number | boolean | null;
  fileId?: string | null;
};

/**
 * Checks an answer against its step. `passed` is null where nothing can
 * fail: a text, a photo, a choice, or a number without limits. A step with
 * no check takes no answer; recording it says it was read.
 */
export function checkAnswer(
  step: Pick<StepCheck, "checkKind" | "min" | "max" | "options">,
  input: AnswerInput,
): { answer: StepAnswer | null; passed: boolean | null } {
  const value = input.value ?? null;
  switch (step.checkKind) {
    case null:
      return { answer: null, passed: null };
    case "pass_fail":
      if (typeof value !== "boolean") bad("value: Answer true or false");
      return { answer: { value }, passed: value };
    case "number": {
      const text = typeof value === "number" ? String(value) : value;
      if (typeof text !== "string" || !isDecimalString(text.trim())) {
        bad("value: Enter a number");
      }
      const number = text.trim();
      const limited = step.min !== null || step.max !== null;
      const inside =
        (step.min === null || compareDecimal(number, step.min) >= 0) &&
        (step.max === null || compareDecimal(number, step.max) <= 0);
      return { answer: { value: number }, passed: limited ? inside : null };
    }
    case "text": {
      const text = typeof value === "string" ? value.trim() : "";
      if (!text) bad("value: Write an answer");
      if (text.length > MAX_TEXT_ANSWER) {
        bad(`value: At most ${MAX_TEXT_ANSWER} characters`);
      }
      return { answer: { value: text }, passed: null };
    }
    case "list":
      if (typeof value !== "string" || !step.options.includes(value)) {
        bad("value: Choose one of the listed answers");
      }
      return { answer: { value }, passed: null };
    case "photo":
      if (!input.fileId) bad("fileId: Add a photo");
      return { answer: { fileId: input.fileId }, passed: null };
  }
}
