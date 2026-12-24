import { wrapUntrusted } from "../ai/prompt";
import { createRedactor } from "../ai/redact";
import { z } from "../openapi";
import { localYesNo, type YesNoWords } from "../record-import/yes-no";
import { answerJsonSchema, readAnswer } from "./answer";

// Matching the columns of someone's file to an importer's columns, and the
// words in a column with fixed choices to those choices. Code goes first:
// the importer's own names, then the same words in another spelling. Only
// what is left goes to the model, as header names with a few samples; for
// money, pay and personal columns the header name only. Pure functions: the
// calls are in imports.ts, and the import itself still checks every row.

export type Target = {
  key: string;
  aliases: readonly string[];
  required: boolean;
  /** The words the column takes; a yes/no column takes "true"/"false". */
  options: readonly string[] | null;
  /** Other words the importer already understands for a choice. */
  accepted: Readonly<Record<string, string>>;
  yesNo: boolean;
  /** What the column holds, where its name does not say. */
  hint: string | null;
};

export type SourceColumn = {
  header: string;
  /** A few cells, for the model to see what the column holds. */
  samples: string[];
  /** Every different value, when there are few; empty otherwise. */
  values: string[];
};

export type MatchHow = "same" | "code" | "ai";
export type ColumnMatch = {
  index: number;
  header: string;
  target: string | null;
  how: MatchHow | null;
  sure: boolean;
};
export type ValueMatch = {
  target: string;
  from: string;
  to: string | null;
  how: MatchHow | null;
  sure: boolean;
};

/** As the importers read a header or a choice. */
export const token = (raw: string) =>
  raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

// Words that mean the same in a header. Kept short on purpose: a wrong pair
// here is worse than one question to the model.
const SAME: Record<string, string> = {
  no: "number",
  nr: "number",
  num: "number",
  nbr: "number",
  id: "number",
  qty: "quantity",
  desc: "description",
  descr: "description",
  uom: "unit",
  loc: "location",
  mail: "email",
  tel: "phone",
  telephone: "phone",
  mobile: "phone",
  part: "item",
  sku: "item",
  article: "item",
  material: "item",
  vendor: "supplier",
  client: "customer",
  min: "minimum",
  max: "maximum",
  rev: "revision",
  addr: "address",
  dept: "department",
  days: "day",
};
const DROP = new Set(["the", "of", "a", "in", "is", "s"]);

/** "unitPrice" and "unit_price" as words. */
const spaced = (raw: string) =>
  raw
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
    .replace(/e-mail/gi, "email")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

const singular = (word: string) =>
  word.length > 3 && word.endsWith("s") && !word.endsWith("ss")
    ? word.slice(0, -1)
    : word;

/** A header's words, spelling differences gone: "Part No." → item number. */
export function headerWords(raw: string): string[] {
  const words = spaced(raw)
    .split(" ")
    .filter((word) => word && !DROP.has(word))
    .map((word) => singular(SAME[word] ?? word));
  return [...new Set(words)].sort();
}

const wordKey = (raw: string) => headerWords(raw).join(" ");
/** A choice's words: no synonyms, "part" and "material" are two choices. */
const choiceKey = (raw: string) =>
  spaced(raw).split(" ").map(singular).join(" ");

const MONEY_WORDS =
  /\b(price|cost|costing|rate|salary|salaries|pay|wage|wages|amount|amt|total|value|margin|markup|discount|fee|charge|budget|revenue|balance|credit|tax|bonus|stock value)\b|preis|kosten|gehalt|lohn|betrag|precio|coste|salario|sueldo|importe|prix|co[uû]t|salaire|montant|prezzo|costo|stipendio|importo|pre[cç]o|custo|sal[aá]rio|prijs|salaris|bedrag|cena|koszt|kwota|fiyat|maliyet|maa[sş]|ücret|цена|стоимость|зарплата|сумма|ціна|вартість|qiymət|maaş|价格|成本|工资|金额|価格|原価|給与|金額|가격|원가|급여|금액|कीमत|वेतन|राशि|harga|biaya|gaji|giá|lương|τιμή|κόστος|μισθός/iu;
const PERSON_WORDS =
  /\b(contact|person|employee|staff|worker|manager|owner|technician|operator|birth|birthday|dob|gender|age|home|bank|iban|passport|ssn|absence|sick|medical|notes?|comments?|remarks?)\b/i;
const CURRENCY_CELL = /[$€£¥₹₩₽₺₴₫]|\b(usd|eur|gbp|inr|jpy|cny|chf|aud|cad)\b/i;

/** Whether only the header's name may go to the model. */
export function headerOnly(column: SourceColumn): boolean {
  const header = spaced(column.header);
  return (
    MONEY_WORDS.test(header) ||
    PERSON_WORDS.test(header) ||
    column.samples.some((cell) => CURRENCY_CELL.test(cell))
  );
}

const DATE =
  /^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})([ T]\d{1,2}:\d{2}.*)?$/;
const EMAIL_CELL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NUMBER_CELL = /^[+-]?\d[\d.,' \u00a0]*%?$/;

/** What a column holds, in words, with samples only of plain text. */
export function describeCells(column: SourceColumn, namesOnly = false): string {
  const cells = column.samples.map((cell) => cell.trim()).filter(Boolean);
  if (cells.length === 0) return "(empty)";
  const all = (test: RegExp) => cells.every((cell) => test.test(cell));
  if (all(EMAIL_CELL)) return "(email addresses)";
  if (all(DATE)) return "(dates)";
  if (all(/^https?:\/\//i)) return "(links)";
  if (namesOnly || headerOnly(column)) return "(values not shown)";
  if (all(NUMBER_CELL)) return "(numbers)";
  const redactor = createRedactor();
  return cells
    .slice(0, 3)
    .map((cell) => JSON.stringify(redactor.redact(cell).slice(0, 60)))
    .join(", ");
}

/** Pure code matching: the importer's names first, then the same words. */
export function matchByCode(
  columns: readonly SourceColumn[],
  targets: readonly Target[],
): ColumnMatch[] {
  const taken = new Set<string>();
  const out: ColumnMatch[] = columns.map(({ header }, index) => ({
    index,
    header,
    target: null,
    how: null,
    sure: false,
  }));
  const pass = (how: "same" | "code", find: (header: string) => string[]) => {
    for (const match of out) {
      if (match.target || !match.header.trim()) continue;
      const free = [...new Set(find(match.header))].filter(
        (key) => !taken.has(key),
      );
      // Two that fit equally well: not for code to decide.
      const [only] = free;
      if (free.length !== 1 || !only) continue;
      taken.add(only);
      Object.assign(match, { target: only, how, sure: true });
    }
  };
  pass("same", (header) =>
    targets
      .filter((target) =>
        [target.key, ...target.aliases].some(
          (name) => token(name) === token(header),
        ),
      )
      .map((target) => target.key),
  );
  pass("code", (header) => {
    const key = wordKey(header);
    if (!key) return [];
    const own = targets.filter((target) => wordKey(target.key) === key);
    const near = own.length
      ? own
      : targets.filter((target) =>
          target.aliases.some((name) => wordKey(name) === key),
        );
    return near.map((target) => target.key);
  });
  return out;
}

// --- The model's part ----------------------------------------------------------

export const MATCH_INSTRUCTIONS = `You match the columns of a spreadsheet to the columns an import takes.
The user message lists the import's free columns and the file's columns that are still open, each with a reference (C1, C2, …), its header and what it holds. Headers can be in any language or be abbreviations.
- For each file column answer with its reference in "column" (C1, not the header) and the import column it means in "target", or null when none fits. Each import column at most once.
- "sure": true only when header and contents both point to it. Two likely choices, or a guess from the contents alone: false.
- Never match because something is left over: null is a good answer.`;

const matchSchema = z.object({
  matches: z.array(
    z.object({
      column: z.string(),
      target: z.string().nullable(),
      sure: z.boolean(),
    }),
  ),
});
export const MATCH_JSON = answerJsonSchema(matchSchema);

export function matchMessage(
  open: readonly { ref: string; column: SourceColumn }[],
  free: readonly Target[],
  namesOnly: boolean,
): string {
  const targets = free.map((target) =>
    [
      `- ${target.key}`,
      target.required ? "(required)" : "",
      target.aliases.length > 0
        ? `also called ${target.aliases.slice(0, 6).join(", ")}`
        : "",
      target.hint ?? "",
      target.yesNo ? "yes or no" : (target.options?.join(" | ") ?? ""),
    ]
      .filter(Boolean)
      .join("; "),
  );
  const columns = open.map(
    ({ ref, column }) =>
      `${ref} ${JSON.stringify(column.header.slice(0, 100))} ${describeCells(column, namesOnly)}`,
  );
  return `The import's free columns:\n${wrapUntrusted({ source: "import columns", text: targets.join("\n"), maxChars: 12_000 })}\n\nThe file's open columns:\n${wrapUntrusted({ source: "file columns", text: columns.join("\n"), maxChars: 24_000 })}`;
}

/**
 * What an answer names: its reference, or, as models do now and then, the
 * text itself when only one entry has it.
 */
function named<T>(
  refs: ReadonlyMap<string, T>,
  raw: string,
  textOf: (entry: T) => string | undefined,
): T | undefined {
  const ref = refs.get(raw.trim().toUpperCase());
  if (ref !== undefined) return ref;
  const text = token(raw);
  const same = [...refs.values()].filter(
    (entry) => text && token(textOf(entry) ?? "") === text,
  );
  return same.length === 1 ? same[0] : undefined;
}

/** Adds the model's matches; only free columns, each once. */
export function applyMatches(
  value: unknown,
  matches: ColumnMatch[],
  refs: ReadonlyMap<string, number>,
  free: ReadonlySet<string>,
): ColumnMatch[] {
  const answer = readAnswer(matchSchema, value);
  const left = new Set(free);
  const found = new Map<number, { target: string; sure: boolean }>();
  for (const one of answer.matches) {
    const index = named(refs, one.column, (at) => matches[at]?.header);
    if (index === undefined || !one.target || found.has(index)) continue;
    const target = token(one.target);
    if (!left.delete(target)) continue;
    found.set(index, { target, sure: one.sure });
  }
  return matches.map((match) => {
    const hit = found.get(match.index);
    return hit ? { ...match, ...hit, how: "ai" as const } : match;
  });
}

const YES = new Set(["true", "yes", "y", "1"]);
const NO = new Set(["false", "no", "n", "0"]);

/** Pure: the values of a matched column that code can or can't read. */
export function matchValues(
  target: Target,
  values: readonly string[],
  words: YesNoWords | null,
): ValueMatch[] {
  const options = target.yesNo ? ["true", "false"] : (target.options ?? []);
  if (options.length === 0) return [];
  const byWords = new Map(options.map((option) => [choiceKey(option), option]));
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].map(
    (from) => {
      const key = token(from);
      const own = target.yesNo
        ? YES.has(key) || localYesNo(from, words) === "true"
          ? "true"
          : NO.has(key) || localYesNo(from, words) === "false"
            ? "false"
            : null
        : options.includes(key)
          ? key
          : (target.accepted[key] ?? null);
      const near = own ? null : (byWords.get(choiceKey(from)) ?? null);
      const to = own ?? near;
      return {
        target: target.key,
        from,
        to,
        how: own ? "same" : near ? "code" : null,
        sure: Boolean(to),
      };
    },
  );
}

export const VALUE_INSTRUCTIONS = `You translate the words of a spreadsheet into the fixed choices an import takes.
The user message lists the import's columns with their choices, then the file's words, each with a reference (V1, V2, …) and its column. Words can be in any language, codes or abbreviations.
- For each word answer with its reference in "value" (V1, not the word) and one of its column's choices in "choice", exactly as written, or null when none fits.
- "sure": false when the word could mean another choice too, or is a code you only guess.`;

const valueSchema = z.object({
  values: z.array(
    z.object({
      value: z.string(),
      choice: z.string().nullable(),
      sure: z.boolean(),
    }),
  ),
});
export const VALUE_JSON = answerJsonSchema(valueSchema);

const choicesOf = (target: Target) =>
  target.yesNo ? ["true", "false"] : (target.options ?? []);

export function valueMessage(
  open: readonly { ref: string; match: ValueMatch }[],
  targets: readonly Target[],
): string {
  const used = new Set(open.map(({ match }) => match.target));
  const columns = targets
    .filter((target) => used.has(target.key))
    .map(
      (target) =>
        `- ${target.key}${target.hint ? ` (${target.hint})` : ""}: ${choicesOf(target).join(" | ")}`,
    );
  const words = open.map(
    ({ ref, match }) =>
      `${ref} ${match.target}: ${JSON.stringify(match.from.slice(0, 60))}`,
  );
  return `The import's choices:\n${columns.join("\n")}\n\nThe file's words:\n${wrapUntrusted({ source: "file words", text: words.join("\n"), maxChars: 24_000 })}`;
}

export function applyValues(
  value: unknown,
  matches: ValueMatch[],
  refs: ReadonlyMap<string, ValueMatch>,
  targets: readonly Target[],
): ValueMatch[] {
  const answer = readAnswer(valueSchema, value);
  const choices = new Map(targets.map((one) => [one.key, choicesOf(one)]));
  const found = new Map<ValueMatch, { to: string; sure: boolean }>();
  for (const one of answer.values) {
    const match = named(refs, one.value, (entry) => entry.from);
    if (!match || !one.choice || found.has(match)) continue;
    const to = token(one.choice);
    if (!choices.get(match.target)?.includes(to)) continue;
    found.set(match, { to, sure: one.sure });
  }
  return matches.map((match) => {
    const hit = found.get(match);
    return hit ? { ...match, ...hit, how: "ai" as const } : match;
  });
}
