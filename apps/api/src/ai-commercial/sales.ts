import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  type AiScope,
  loadTaskContext,
  projectDataTier,
  resolveAiScope,
} from "../ai/context";
import { AiError } from "../ai/errors";
import { aiCompleteJson } from "../ai/gateway";
import { buildSystemPrompt, wrapUntrusted } from "../ai/prompt";
import { modelJsonSchema } from "../ai-rule/vocabulary";
import { userLocale } from "../ai-translate/locale";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import { z } from "../openapi";
import { quoteReader } from "../sales-quote";
import { quoteDetail } from "../sales-quote/queries";
import { workspaceToday } from "../utils/timezone";
import { FACT_RULES, type Facts, label } from "./ask";
import { personName } from "./people";

// Help with a quote: text for the cover message and the scope, and what the
// request or the quote still leaves open. Prices, costs and internal notes
// never reach the model: the quote's PDF states the prices.

export const COVER_INSTRUCTIONS = `You draft the message that goes with a quote to a customer. A person edits it before sending.
Rules:
${FACT_RULES}
- Greet the contact by name when there is one. Say what is quoted, the lead time when it is given, until when the quote is valid, and that the quote is attached. End with the sender's name and company.
- Do not mention prices, discounts, conditions or promises that are not in the facts.
- Friendly, businesslike and short: at most 120 words. Plain text without Markdown, a subject or placeholders.`;

export const SCOPE_INSTRUCTIONS = `You draft the scope text that a customer reads on a quote. A person edits it before it is used.
Rules:
${FACT_RULES}
- Say what is included: each item with its quantity, and the work or material named in its description. Then say what is not quoted when the facts name it.
- When the customer's request is given, use it only to describe what the quote covers. Never promise anything that is only in the request.
- No prices. Plain text without Markdown: one short paragraph, then one line per item starting with "- ".`;

type Quote = Awaited<ReturnType<typeof quoteDetail>>;

const days = (value: number | null) =>
  value === null ? null : `${value} days`;

export function quoteLines(quote: Quote): string[] {
  return [
    `Quote: ${quote.revision > 0 ? `${quote.number} revision ${quote.revision}` : quote.number}`,
    `Customer: ${quote.customer.name}`,
    ...label("Contact", quote.contact?.name),
    ...label("The customer's reference", quote.reference),
    ...label("Valid until", quote.expiresOn),
    ...label(
      "Valid for",
      quote.expiresOn ? null : `${quote.validDays} days after sending`,
    ),
    "Lines:",
    ...quote.lines.slice(0, 60).map((line) => {
      const name = [line.item?.number, line.description]
        .filter(Boolean)
        .join(", ");
      if (line.noQuote) {
        return `- Not quoted: ${name}${line.noQuoteReason ? ` (${line.noQuoteReason.name})` : ""}`;
      }
      if (line.kind === "charge") return `- One-off charge: ${name}`;
      const breaks = line.breaks
        .map((entry) =>
          [
            `${entry.quantity} ${line.unitCode ?? line.item?.unitCode ?? ""}`.trim(),
            entry.leadTimeDays === null
              ? null
              : `ready in ${days(entry.leadTimeDays)}`,
          ]
            .filter(Boolean)
            .join(" "),
        )
        .join("; ");
      return `- ${name}: ${breaks || "no quantity yet"}${line.note ? ` (note for the customer: ${line.note})` : ""}`;
    }),
    ...(quote.lines.length > 60
      ? [`and ${quote.lines.length - 60} more lines`]
      : []),
  ];
}

/** The request behind the quote, when AI may read its project. */
async function requestText(scope: AiScope, quote: Quote) {
  const taskId = quote.requestTask?.id;
  if (!taskId || !scope.can.readTasks) return null;
  const [task] = await loadTaskContext(scope, taskId, {
    comments: 0,
    maxChars: 12_000,
  });
  return task?.projectId
    ? {
        text: task.text,
        projectIds: [task.projectId],
        dataTier: projectDataTier(scope, task.projectId),
      }
    : null;
}

async function orNull<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    // A request AI may not read is left out; the quote itself is enough.
    if (error instanceof HTTPException) return null;
    throw error;
  }
}

export async function draftFacts(
  c: Context,
  quoteId: string,
  kind: "cover" | "scope",
) {
  const quote = await quoteDetail(await quoteReader(c), quoteId);
  if (quote.lines.length === 0) {
    throw new HTTPException(409, { message: "Add a line to the quote first" });
  }
  const scope = await resolveAiScope(c);
  const [company, sender, request] = await Promise.all([
    loadCompanyProfile(db, scope.workspaceId),
    personName(scope.userId),
    kind === "scope" ? orNull(requestText(scope, quote)) : null,
  ]);
  const facts: Facts = {
    lines: [
      ...quoteLines(quote),
      ...label("Sender", sender),
      ...label("Our company", company.displayName),
    ],
    texts: request
      ? [{ source: "The customer's request", text: request.text }]
      : [],
  };
  return {
    facts,
    projectIds: request?.projectIds ?? [],
    dataTier: request?.dataTier ?? ("private" as const),
  };
}

// --- What is still open -----------------------------------------------------

export const QUOTE_CHECKS = [
  "lines",
  "quantities",
  "prices",
  "lead_times",
  "contact",
  "ship_to",
  "reference",
  "valid_until",
  "terms",
] as const;
export type QuoteCheck = (typeof QUOTE_CHECKS)[number];

/** What the quote itself still leaves open, by code; needs no AI. */
export function quoteChecks(
  quote: Pick<
    Quote,
    "contact" | "shipTo" | "reference" | "expiresOn" | "terms" | "lines"
  >,
  today: string,
): { check: QuoteCheck; ok: boolean; count: number }[] {
  const quoted = quote.lines.filter((line) => !line.noQuote);
  const goods = quoted.filter((line) => line.kind !== "charge");
  const missing = {
    lines: quoted.length === 0 ? 1 : 0,
    quantities: goods.filter(
      (line) => !line.breaks.some((entry) => Number(entry.quantity) > 0),
    ).length,
    prices: quoted.filter((line) => line.breaks.some((entry) => !entry.priced))
      .length,
    lead_times: goods.filter((line) =>
      line.breaks.some((entry) => entry.leadTimeDays === null),
    ).length,
    contact: quote.contact?.email ? 0 : 1,
    ship_to: quote.shipTo ? 0 : 1,
    reference: quote.reference ? 0 : 1,
    // Without a day the workspace's usual validity counts from sending.
    valid_until: quote.expiresOn !== null && quote.expiresOn < today ? 1 : 0,
    terms: quote.terms ? 0 : 1,
  } satisfies Record<QuoteCheck, number>;
  return QUOTE_CHECKS.map((check) => ({
    check,
    ok: missing[check] === 0,
    count: missing[check],
  }));
}

export async function quoteChecklist(c: Context, quoteId: string) {
  const reader = await quoteReader(c);
  const [quote, today] = await Promise.all([
    quoteDetail(reader, quoteId),
    workspaceToday(reader.workspaceId),
  ]);
  return {
    checks: quoteChecks(quote, today),
    requestTask: quote.requestTask,
  };
}

/** What a request for a made part should say. */
export const REQUEST_TOPICS = [
  "quantity",
  "material",
  "drawing",
  "dimensions",
  "finish",
  "delivery_date",
  "delivery_place",
  "certificates",
  "packaging",
  "repeat_orders",
] as const;
export type RequestTopic = (typeof REQUEST_TOPICS)[number];

const TOPIC_TEXT: Record<RequestTopic, string> = {
  quantity: "how many are wanted",
  material: "the material or its grade",
  drawing: "a drawing, model or other file with its revision",
  dimensions: "sizes or tolerances",
  finish: "surface, coating, heat treatment or colour",
  delivery_date: "when it is wanted",
  delivery_place: "where it goes or the delivery terms",
  certificates: "certificates, inspection or test reports",
  packaging: "packing or marking",
  repeat_orders: "whether it is one order or repeats",
};

export const REQUEST_INSTRUCTIONS = `You check which topics a customer's request for a quote mentions, so that a sales person knows what to ask.
Topics:
${REQUEST_TOPICS.map((topic) => `- ${topic}: ${TOPIC_TEXT[topic]}`).join("\n")}
Rules:
- Answer for every topic exactly once.
- When the request states it, copy the shortest passage that does, letter by letter from the request, into "quote". Otherwise leave "quote" empty.
- Never fill in what a request usually says, and never answer from knowledge of the customer.`;

const requestAnswer = z.object({
  topics: z.array(
    z.object({ topic: z.enum(REQUEST_TOPICS), quote: z.string() }),
  ),
});

const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Only what stands in the request word for word counts as stated. */
export function readTopics(
  answer: z.output<typeof requestAnswer>,
  request: string,
): { topic: RequestTopic; quote: string | null }[] {
  const text = squash(request);
  const stated = new Map<RequestTopic, string>();
  for (const { topic, quote } of answer.topics) {
    const passage = quote.replace(/\s+/g, " ").trim();
    if (!passage || !text.includes(squash(passage))) continue;
    if (!stated.has(topic)) stated.set(topic, passage.slice(0, 200));
  }
  return REQUEST_TOPICS.map((topic) => ({
    topic,
    quote: stated.get(topic) ?? null,
  }));
}

export async function checkRequest(
  c: Context,
  quoteId: string,
  input: { text?: string; locale?: string },
) {
  const quote = await quoteDetail(await quoteReader(c), quoteId);
  const scope = await resolveAiScope(c);
  const typed = input.text?.trim();
  const request = typed
    ? { text: typed, projectIds: [], dataTier: "private" as const }
    : await requestText(scope, quote);
  if (!request) {
    throw new HTTPException(409, {
      message: "This quote has no request to read. Paste its text.",
    });
  }
  const { value } = await aiCompleteJson<unknown>({
    workspaceId: scope.workspaceId,
    userId: scope.userId,
    feature: "sales_assist",
    tier: "fast",
    projectIds: request.projectIds,
    dataTier: request.dataTier,
    system: buildSystemPrompt({
      instructions: REQUEST_INSTRUCTIONS,
      locale: input.locale ?? (await userLocale(scope.userId)),
    }),
    messages: [
      {
        role: "user",
        content: [
          "The request:",
          wrapUntrusted({
            source: "request",
            text: request.text,
            maxChars: 12_000,
          }),
          "Check the topics.",
        ].join("\n\n"),
      },
    ],
    jsonSchema: modelJsonSchema(requestAnswer),
    maxTokens: 1_500,
    effort: "low",
    signal: c.req.raw.signal,
  });
  const parsed = requestAnswer.safeParse(value);
  if (!parsed.success) {
    throw new AiError(
      "AI_PROVIDER_ERROR",
      "The AI model did not answer in the expected format",
    );
  }
  return { topics: readTopics(parsed.data, request.text) };
}
