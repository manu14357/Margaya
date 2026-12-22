import {
  FINDABLE_RECORD_TYPES,
  RECORD_VIEWS,
  recordFactType,
} from "../app-record/fact-types";
import { type AskPlan, searchTermsOf } from "./plan";

// What a question asks of the records of the apps: which records it names
// ("SO-12"), which kind it is about ("late work orders"), or a planning
// question answered by code ("why is SO-12 late?", "what can I build
// today?"). English keywords work without a model; the planner call covers
// the other languages (withPlannerRecords).

export const ASK_PLANNING_QUESTIONS = [
  "none",
  "why_late",
  "can_build",
  "runs_out",
] as const;

export type AskRecordPlan = {
  /** Record numbers as written; a task key looks the same and may be both. */
  codes: string[];
  types: string[];
  filter: string | null;
  planning: Exclude<(typeof ASK_PLANNING_QUESTIONS)[number], "none"> | null;
  /** "Which orders are late, and why?": the reasons of the first few too. */
  explain: boolean;
  /** How far ahead "runs out" looks. */
  days: number;
  /** How many "can I build" asks for. */
  quantity: string | null;
  /** What to look for among the types: a name, a customer, a part. */
  terms: string[];
  /** The question asks for prices or totals. */
  money: boolean;
  /** The question also asks about tasks, so their search stays as it is. */
  tasksToo: boolean;
};

// Read in this order: what a rule matched is taken out before the next one,
// so "supplier quotes" is not also a sales quote and a supplier.
const TYPE_RULES: [string, RegExp][] = [
  ["purchase_order", /\bpurchase orders?\b/gi],
  ["purchase_order", /\bPOs?\b/g],
  ["maintenance_order", /\bmaintenance orders?\b|\bbreakdowns?\b/gi],
  ["work_order", /\b(work|production|manufacturing) orders?\b/gi],
  ["work_order", /\bWOs?\b/g],
  ["sales_order", /\b(sales|customer) orders?\b/gi],
  ["supplier_quote", /\bsupplier (quotes?|quotations?)\b/gi],
  ["rfq", /\bRFQs?\b|\brequests? for quot(es?|ations?)\b/gi],
  ["sales_quote", /\b(sales )?(quotes?|quotations?)\b/gi],
  ["service_job", /\bservice (jobs?|calls?|visits?)\b/gi],
  ["service_unit", /\b(installed|serial) units?\b|\bwarrant(y|ies)\b/gi],
  [
    "maintenance_order",
    /\b(machines?|equipment) (is |are )?(broken )?down\b|\bmaintenance\b/gi,
  ],
  ["work_center", /\bwork cent(er|re)s?\b/gi],
  ["inspection_lot", /\binspections?( lots?)?\b/gi],
  [
    "quality_issue",
    /\b(quality (issues?|problems?|records?)|NCRs?|non-?conformances?)\b/gi,
  ],
  [
    "planning_action",
    /\b(planning|planned) (actions?|suggestions?|orders?)\b|\bshould (we|i) (order|buy|make|expedite)\b/gi,
  ],
  ["item_bom", /\bBOMs?\b|\bbills? of materials?\b/gi],
  ["lot", /\b(lots?|batch(es)?)\b(?! of)/gi],
  ["item_stock", /\b(stock|on hand|inventory)\b/gi],
  ["supplier", /\b(suppliers?|vendors?)\b/gi],
  ["customer", /\bcustomers?\b/gi],
  ["item", /\b(parts?|raw materials?|items?)\b/gi],
];

// "Orders" alone may be any kind; which one is said by what is on.
const ANY_ORDER_RULE = /\borders?\b/i;
const ORDER_TYPES = ["sales_order", "work_order", "purchase_order"];

const FILTER_RULES: [string, RegExp][] = [
  ["late", /\b(late|overdue|past due|behind schedule|delayed)\b/i],
  ["expired", /\bexpired\b/i],
  ["expiring", /\bexpir(e|es|ing)\b/i],
  ["below_minimum", /\b(below (the |its |their )?minimum|low|reorder)\b/i],
  ["negative", /\bnegative\b/i],
  ["critical", /\bcritical\b/i],
  ["not_contained", /\b(not|un)[- ]?contained\b/i],
  ["machine_down", /\bdown\b/i],
  ["on_hold", /\bon hold\b/i],
  ["rejected", /\brejected\b/i],
  ["in_review", /\bin review\b/i],
  ["not_approved", /\b(not|un)[- ]?approved\b/i],
  ["approved", /\bapproved\b/i],
  ["warranty_ending", /\bwarrant(y|ies)\b.*\b(end|ends|ending|expir\w+)\b/i],
  ["in_warranty", /\b(in|under) warranty\b/i],
  ["expedite", /\b(expedite|speed up)\b/i],
  ["order", /\bshould (we|i) (order|buy)\b/i],
  ["make", /\bshould (we|i) make\b/i],
  ["submitted", /\bsubmitted\b/i],
  ["draft", /\bdrafts?\b/i],
  ["won", /\bwon\b/i],
  ["closed", /\bclosed\b/i],
  ["open", /\b(open|outstanding|unfinished|active|in progress|current)\b/i],
  ["in_stock", /\b(in stock|on hand|available)\b/i],
];

const WHY_RULE =
  /\bwhy\b.{0,80}\b(late|delayed|overdue|behind|slipp\w+|not (ready|shipped|done|finished))\b|\bwhat(?:'s| is) (holding up|delaying|keeping)\b/i;
const BUILD_RULE =
  /\b(can|could) (i|we) (build|make|assemble|produce)\b|\benough (parts|material|stock) (to|for)\b/i;
const RUNS_OUT_RULE =
  /\b(runs?|running) (out|short)\b|\bshortages?\b|\bstock ?-?outs?\b/i;
const MONEY_RULE =
  /\b(prices?|priced|worth|value|values|amounts?|totals?|revenue|spend|spent|quoted at|how much (is|are|does|do|did) .{0,40}\b(worth|cost|costs|charge|quote))\b/i;

/** A record number: letters, then digits, with dashes ("SO-12", "QI-0004"). */
const CODE_RULE =
  /(?<![\p{L}\p{N}-])(\p{L}[\p{L}\p{N}]{0,9}(?:-[\p{L}\p{N}]{1,10}){0,2}-\d{1,8})(?![\p{L}\p{N}-])/gu;

const MAX_CODES = 3;
const MAX_TYPES = 3;
const MAX_TERMS = 3;

// Words of a planning or stock question that name no record.
const RECORD_WORDS = new Set(
  `order orders build make assemble produce enough run runs running out short
shortage shortages next month days expired expiring expire expires minimum
below low hold machine machines down stock supplier suppliers customer
customers item items part parts material materials quote quotes lot lots
batch batches many much list all current active draft drafts available
quantity number numbers record records price prices value worth total amount
company plant factory shop floor outstanding waiting coming arrive arriving
ship shipped shipping deliver delivery promised happening status holding
delaying buy expedite need needs needed`.split(/\s+/),
);

function daysAhead(question: string): number {
  const named = /\b(?:in|next|within) (\d{1,3}) (day|week)s?\b/i.exec(question);
  if (named) {
    const count = Number(named[1]) * (named[2] === "week" ? 7 : 1);
    return Math.min(Math.max(count, 1), 90);
  }
  if (/\b(today|tomorrow)\b/i.test(question)) return 2;
  if (/\bthis week\b/i.test(question)) return 7;
  if (/\b(this|next) month\b/i.test(question)) return 60;
  return 14;
}

const typesWith = (types: readonly string[], filter: string) =>
  types.filter((type) => recordFactType(type)?.list?.views[filter]);

/**
 * The record side of a question, or null when it is not about records.
 * `available` are the types this workspace uses and the person may read.
 */
export function recordPlanOf(
  question: string,
  available: readonly string[],
  /** Numbers of the records the person pointed at with "@". */
  pointedAt: readonly string[] = [],
): AskRecordPlan | null {
  if (available.length === 0) return null;
  const codes = [
    ...new Set([
      ...pointedAt,
      ...[...question.matchAll(CODE_RULE)].map((match) =>
        (match[1] ?? "").toUpperCase(),
      ),
    ]),
  ].slice(0, MAX_CODES);
  let rest = question.replace(CODE_RULE, " ");
  const planning = WHY_RULE.test(question)
    ? codes.length > 0
      ? "why_late"
      : null
    : BUILD_RULE.test(question)
      ? "can_build"
      : RUNS_OUT_RULE.test(question)
        ? "runs_out"
        : null;
  const types: string[] = [];
  for (const [type, rule] of TYPE_RULES) {
    // A type this workspace does not use still takes its words out, so
    // "service jobs" never turns into something else.
    const found = rest.search(rule) >= 0;
    if (!found) continue;
    rest = rest.replace(rule, " ");
    if (available.includes(type) && !types.includes(type)) types.push(type);
  }
  if (types.length === 0 && !planning && ANY_ORDER_RULE.test(rest)) {
    types.push(...ORDER_TYPES.filter((type) => available.includes(type)));
  }
  if (types.length === 0 && codes.length === 0 && !planning) return null;
  const filter =
    FILTER_RULES.find(
      ([name, rule]) =>
        rule.test(question) && typesWith(types, name).length > 0,
    )?.[0] ?? null;
  return {
    codes,
    types: types.slice(0, MAX_TYPES),
    filter,
    planning,
    explain: !planning && filter === "late" && /\bwhy\b/i.test(question),
    days: daysAhead(question),
    quantity:
      planning === "can_build"
        ? (/(?<![\p{L}\p{N}.-])(\d{1,6}(?:\.\d{1,3})?)(?![\p{L}\p{N}-])/u.exec(
            rest,
          )?.[1] ?? null)
        : null,
    terms: searchTermsOf(rest)
      .filter((term) => !RECORD_WORDS.has(term) && !/^\d+$/.test(term))
      .slice(0, MAX_TERMS),
    money: MONEY_RULE.test(question),
    tasksToo: /\b(tasks?|to-?dos?|pages?|comments?)\b/i.test(question),
  };
}

/** The planner's extra answers, asked for only where records are in use. */
export function recordPlannerProperties(
  available: readonly string[],
): Record<string, unknown> {
  return {
    recordTypes: {
      type: "array",
      items: {
        type: "string",
        enum: FINDABLE_RECORD_TYPES.filter((type) => available.includes(type)),
      },
      description:
        "Kinds of business records the question asks about; empty when it is about tasks, pages or projects.",
    },
    recordFilter: {
      type: "string",
      enum: ["all", ...RECORD_VIEWS],
      description: "The state those records should be in; all when not said.",
    },
    recordName: {
      type: "string",
      description:
        "The part, customer, supplier or machine the question names, as written, or empty.",
    },
    planningQuestion: {
      type: "string",
      enum: [...ASK_PLANNING_QUESTIONS],
      description:
        "why_late: why a named order is late. can_build: what can be made from the stock there is. runs_out: which stock runs out soon. Otherwise none.",
    },
    asksPrices: {
      type: "boolean",
      description: "True when the question asks for prices, values or totals.",
    },
  };
}

/**
 * The planner's record answers, used only where the English rules found no
 * kind and no planning question: small models guess, and the rules don't.
 */
export function withPlannerRecords(
  plan: AskRecordPlan | null,
  answer: Record<string, unknown> | null,
  question: string,
  available: readonly string[],
): AskRecordPlan | null {
  if (!answer || available.length === 0) return plan;
  if (plan && (plan.types.length > 0 || plan.planning)) return plan;
  const types = (
    Array.isArray(answer.recordTypes) ? answer.recordTypes : []
  ).filter((type): type is string => available.includes(type));
  const codes = plan?.codes ?? [];
  const asked = answer.planningQuestion;
  const planning =
    asked === "can_build" || asked === "runs_out"
      ? asked
      : asked === "why_late" && codes.length > 0
        ? "why_late"
        : null;
  if (types.length === 0 && !planning) return plan;
  const name =
    typeof answer.recordName === "string"
      ? answer.recordName.replace(/\s+/g, " ").trim().slice(0, 80)
      : "";
  // A name the question doesn't hold was made up.
  const named =
    name && question.toLowerCase().includes(name.toLowerCase()) ? [name] : [];
  const filter =
    typeof answer.recordFilter === "string" &&
    typesWith(types, answer.recordFilter).length > 0
      ? answer.recordFilter
      : null;
  return {
    codes,
    types: types.slice(0, MAX_TYPES),
    filter,
    planning,
    // The model saw a "why" for orders it could not name.
    explain: asked === "why_late" && !planning && filter === "late",
    days: daysAhead(question),
    quantity: null,
    terms: named,
    money: plan?.money === true || answer.asksPrices === true,
    tasksToo: plan?.tasksToo ?? false,
  };
}

const CITED_RECORD_RULE = /\[R:([^\]\n]{1,100})\]/g;

/** "And why is it late?": the records the previous answer cited, when few. */
export function withEarlierRecords(
  plan: AskRecordPlan | null,
  question: string,
  followUp: boolean,
  last: { question: string; answer: string } | null | undefined,
  available: readonly string[],
): AskRecordPlan | null {
  if (!followUp || !last || available.length === 0) return plan;
  if (plan && plan.codes.length > 0) return plan;
  const cited = [
    ...new Set(
      [...last.answer.matchAll(CITED_RECORD_RULE)].map((match) =>
        (match[1] ?? "").trim(),
      ),
    ),
  ].filter(Boolean);
  if (cited.length === 0 || cited.length > MAX_CODES) return plan;
  // Asked again with the number in place, so "why is it late" is read as such.
  const again = recordPlanOf(`${question} ${cited.join(" ")}`, available);
  return {
    ...(plan ?? {
      types: [],
      filter: null,
      planning: null,
      explain: false,
      days: 14,
      quantity: null,
      terms: [],
      money: false,
      tasksToo: false,
    }),
    planning: plan?.planning ?? (WHY_RULE.test(question) ? "why_late" : null),
    money: plan?.money ?? again?.money ?? false,
    codes: cited,
  };
}

/**
 * The task side of a question about records. "Which sales orders are late?"
 * must not list every overdue task, and "how many work orders" must not
 * count tasks: only the search for words stays, unless tasks are named too.
 */
export function taskPlanFor(
  plan: AskPlan,
  records: AskRecordPlan | null,
): AskPlan {
  if (
    !records ||
    records.tasksToo ||
    (records.types.length === 0 && !records.planning)
  ) {
    return plan;
  }
  return {
    ...plan,
    intents: new Set(),
    intentsGuessed: false,
    terms: plan.terms.filter((term) => !RECORD_WORDS.has(term.toLowerCase())),
  };
}
