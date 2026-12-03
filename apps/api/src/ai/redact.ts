// Optional PII redaction before a cloud call (B4). Emails, phone numbers,
// card and IBAN numbers and credential-looking tokens become placeholders
// like [EMAIL_1]; the same value always gets the same placeholder, so the
// model can still refer to it. The answer is restored before the user sees
// it, so redaction is invisible except to the provider.

import type { ChatContent } from "./types";

export type RedactionKind = "EMAIL" | "PHONE" | "CARD" | "IBAN" | "SECRET";

type Rule = {
  kind: RedactionKind;
  pattern: RegExp;
  accept?: (s: string) => boolean;
};

const TOKEN =
  /(?:\bBearer\s+[A-Za-z0-9._~+/=-]{12,}|\b(?:sk-[A-Za-z0-9_-]{8,}|sk_live_[A-Za-z0-9]{8,}|pk_live_[A-Za-z0-9]{8,}|rk_live_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|whsec_[A-Za-z0-9]{10,}|margaya_[A-Za-z0-9_-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}))/g;

const EMAIL =
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;

const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g;

const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;

// Candidates only; `isPhone` decides.
const PHONE =
  /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d{2,5}(?:[\s.-]?\d{2,5}){1,4}/g;

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

/** Luhn checksum, so ordinary long numbers are not taken for cards. */
export function passesLuhn(value: string): boolean {
  const d = digits(value);
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

function isPhone(value: string): boolean {
  const trimmed = value.trim();
  const count = digits(trimmed).length;
  if (count < 9 || count > 15) return false;
  // Dates and times are not phone numbers.
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(trimmed)) return false;
  if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/.test(trimmed)) return false;
  // A bare run of digits without separators or a "+" is more likely an id.
  return /[+\s().-]/.test(trimmed);
}

const RULES: Rule[] = [
  { kind: "SECRET", pattern: TOKEN },
  { kind: "EMAIL", pattern: EMAIL },
  { kind: "IBAN", pattern: IBAN, accept: (s) => digits(s).length >= 10 },
  { kind: "CARD", pattern: CARD, accept: passesLuhn },
  { kind: "PHONE", pattern: PHONE, accept: isPhone },
];

const PLACEHOLDER = /\[(EMAIL|PHONE|CARD|IBAN|SECRET)_(\d+)\]/g;
const MAX_PLACEHOLDER_LENGTH = 16;

export type Redactor = {
  /** Replaces sensitive values with placeholders. */
  redact(text: string): string;
  /** Puts the original values back. */
  restore(text: string): string;
  /** Restores a stream chunk by chunk; call `flush` at the end. */
  restoreStream(): { push(chunk: string): string; flush(): string };
  /** How many distinct values were replaced. */
  readonly count: number;
};

export function createRedactor(): Redactor {
  const byValue = new Map<string, string>();
  const byPlaceholder = new Map<string, string>();
  const counters: Record<RedactionKind, number> = {
    EMAIL: 0,
    PHONE: 0,
    CARD: 0,
    IBAN: 0,
    SECRET: 0,
  };

  const placeholderFor = (kind: RedactionKind, value: string) => {
    const existing = byValue.get(value);
    if (existing) return existing;
    counters[kind] += 1;
    const placeholder = `[${kind}_${counters[kind]}]`;
    byValue.set(value, placeholder);
    byPlaceholder.set(placeholder, value);
    return placeholder;
  };

  const restore = (text: string) =>
    text.replace(PLACEHOLDER, (match) => byPlaceholder.get(match) ?? match);

  return {
    get count() {
      return byValue.size;
    },
    redact(text) {
      let out = text;
      for (const rule of RULES) {
        out = out.replace(rule.pattern, (match) => {
          // Never re-redact a placeholder from an earlier rule.
          if (/^\[[A-Z]+_\d+\]$/.test(match)) return match;
          if (rule.accept && !rule.accept(match)) return match;
          return placeholderFor(rule.kind, match);
        });
      }
      return out;
    },
    restore,
    restoreStream() {
      let pending = "";
      return {
        push(chunk) {
          pending += chunk;
          // Hold back a possible placeholder that is still incomplete.
          const open = pending.lastIndexOf("[");
          const holdFrom =
            open !== -1 &&
            !pending.includes("]", open) &&
            pending.length - open <= MAX_PLACEHOLDER_LENGTH
              ? open
              : pending.length;
          const ready = pending.slice(0, holdFrom);
          pending = pending.slice(holdFrom);
          return restore(ready);
        },
        flush() {
          const rest = restore(pending);
          pending = "";
          return rest;
        },
      };
    },
  };
}

/** Redacts every string inside a JSON value and keeps its shape. */
function redactJson(value: unknown, redactor: Redactor): unknown {
  if (typeof value === "string") return redactor.redact(value);
  if (Array.isArray(value)) {
    return value.map((entry) => redactJson(entry, redactor));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        redactJson(entry, redactor),
      ]),
    );
  }
  return value;
}

const LOG_TEXT_CHARS = 120;
const LOG_ENTRIES = 50;
const LOG_DEPTH = 6;

/**
 * Tool arguments as a step log keeps them: emails, phone and card numbers
 * and secrets become placeholders at any depth, long text is cut, and wide
 * or deep values are bounded.
 */
export function redactLogArgs(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const redactor = createRedactor();
  const clean = (value: unknown, depth: number): unknown => {
    if (typeof value === "string") {
      const text = redactor.redact(value);
      return text.length > LOG_TEXT_CHARS
        ? `${text.slice(0, LOG_TEXT_CHARS)}… (${value.length} characters)`
        : text;
    }
    if (value === null || typeof value !== "object") return value;
    if (depth >= LOG_DEPTH) return "…";
    if (Array.isArray(value)) {
      return value
        .slice(0, LOG_ENTRIES)
        .map((entry) => clean(entry, depth + 1));
    }
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, LOG_ENTRIES)
        .map(([key, entry]) => [key, clean(entry, depth + 1)]),
    );
  };
  return clean(args, 0) as Record<string, unknown>;
}

/**
 * One message block as the provider may see it. A tool call's input counts
 * too: the gateway restores the real values in it for the tool, and the
 * call is sent back with the next turn.
 */
export function redactChatContent(
  block: ChatContent,
  redactor: Redactor,
): ChatContent {
  if (block.type === "text") {
    return { ...block, text: redactor.redact(block.text) };
  }
  if (block.type === "tool_result") {
    return { ...block, content: redactor.redact(block.content) };
  }
  if (block.type === "tool_use") {
    return { ...block, input: redactJson(block.input, redactor) };
  }
  return block;
}
