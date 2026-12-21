import { z } from "zod";

// "Which tool do I need?": search_tools ranks this server's own tools by the
// words of a question, so a client with a long tool list can find the right
// one without reading every description. It calls no API route and reads no
// workspace data: it searches only the names and descriptions this server
// registered. This file is kept byte-identical in
// apps/api/src/mcp/tool-search-tools.ts (the HTTP MCP server) and
// packages/mcp/src/tools/tool-search-tools.ts (the stdio package); it
// depends on zod only.

export type ToolEntry = { name: string; description: string };

export type ToolHints = { readOnlyHint: boolean; destructiveHint: boolean };

type ToolSearchRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type ToolSearchAdapters<Result> = {
  register: ToolSearchRegistrar<Result>;
  /** Wraps a JSON answer (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
  /** Every tool registered on this server so far. */
  tools: () => readonly ToolEntry[];
  /** The safety hints of a tool by name. */
  hints: (name: string) => ToolHints;
};

export const TOOL_SEARCH_NAME = "search_tools";
export const TOOL_SEARCH_DEFAULT_LIMIT = 8;
export const TOOL_SEARCH_MAX_LIMIT = 25;

// Everyday words for what tool names call by another name. Both sides are
// single lower-case words after normalising.
const SYNONYMS: Record<string, readonly string[]> = {
  ncr: ["quality", "issue"],
  nonconformance: ["quality", "issue"],
  po: ["purchase", "order"],
  so: ["sales", "order"],
  wo: ["work", "order"],
  job: ["work", "order", "service"],
  bom: ["method", "item"],
  part: ["item"],
  product: ["item"],
  stock: ["inventory", "lot"],
  batch: ["lot"],
  serial: ["lot"],
  ticket: ["task", "intake"],
  issue: ["task"],
  todo: ["task"],
  sprint: ["cycle"],
  milestone: ["module"],
  doc: ["page"],
  document: ["page"],
  note: ["page", "comment"],
  board: ["whiteboard", "column"],
  status: ["column", "state"],
  assign: ["assignee", "assignees"],
  owner: ["assignee"],
  people: ["member", "skill"],
  person: ["member"],
  user: ["member", "whoami"],
  team: ["member", "workspace"],
  equipment: ["machine", "asset"],
  customer: ["customer", "sales"],
  client: ["customer"],
  estimate: ["quote", "estimate"],
  supplier: ["purchase"],
  vendor: ["purchase"],
  hours: ["time"],
  timesheet: ["time"],
  remove: ["delete"],
  find: ["search", "list", "get"],
  show: ["get", "list"],
  read: ["get", "list"],
  new: ["create", "add"],
  make: ["create"],
  edit: ["update", "set"],
  change: ["update", "set"],
};

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "the",
  "of",
  "to",
  "for",
  "in",
  "on",
  "with",
  "my",
  "me",
  "i",
  "is",
  "it",
  "do",
  "how",
  "can",
  "which",
  "what",
  "tool",
  "tools",
  "please",
  "all",
]);

/** Lower-case words of a text, with plural endings taken off long words. */
export function toolSearchWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0 && !STOP_WORDS.has(word))
    .map((word) => {
      if (word.length > 4 && word.endsWith("ies")) {
        return `${word.slice(0, -3)}y`;
      }
      if (word.length > 4 && /(ch|sh|x|ss)es$/.test(word)) {
        return word.slice(0, -2);
      }
      return word.length > 3 && word.endsWith("s") && !word.endsWith("ss")
        ? word.slice(0, -1)
        : word;
    });
}

/** The first sentence of a description, at most 240 characters. */
function summaryOf(description: string): string {
  const first = description.split(/(?<=[.!?])\s/)[0] ?? description;
  return first.length > 240 ? `${first.slice(0, 237)}...` : first;
}

/**
 * The tools that best fit a question, best first. A word in the name counts
 * most, a word in the description less, an everyday synonym least. Ties
 * keep the registration order, so the answer is the same every time.
 */
export function rankTools(
  tools: readonly ToolEntry[],
  query: string,
  limit: number = TOOL_SEARCH_DEFAULT_LIMIT,
): ToolEntry[] {
  const words = toolSearchWords(query);
  if (words.length === 0) return [];
  const scored = tools
    .filter((tool) => tool.name !== TOOL_SEARCH_NAME)
    .map((tool, index) => {
      const nameWords = new Set(toolSearchWords(tool.name.replace(/_/g, " ")));
      const descriptionWords = new Set(toolSearchWords(tool.description));
      let score = 0;
      let matched = 0;
      for (const word of words) {
        let best = 0;
        if (nameWords.has(word)) best = 6;
        else if (tool.name.includes(word) && word.length > 2) best = 4;
        else if (descriptionWords.has(word)) best = 2;
        else {
          for (const synonym of SYNONYMS[word] ?? []) {
            if (nameWords.has(synonym)) best = Math.max(best, 3);
            else if (descriptionWords.has(synonym)) best = Math.max(best, 1);
          }
        }
        if (best > 0) matched += 1;
        score += best;
      }
      // Tools that match every word of the question come first.
      if (matched === words.length) score += 2 * words.length;
      return { tool, index, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((entry) => entry.tool);
}

export function registerToolSearch<Result>(
  adapters: ToolSearchAdapters<Result>,
): void {
  const { register, run, tools, hints } = adapters;

  register(
    TOOL_SEARCH_NAME,
    {
      description:
        "Find the right Margaya tool for a job by describing it in a few words (for example 'raise an NCR', 'stock of a lot', 'move a task to done'). Returns the best-fitting tool names, best first, each with its one-line purpose and whether it only reads or also changes data. It searches this server's own tool list only; it reads no workspace data. Call the returned tool by its name next.",
      inputSchema: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe("What you want to do, in plain words."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(TOOL_SEARCH_MAX_LIMIT)
          .optional()
          .describe(
            `How many tools to return (default ${TOOL_SEARCH_DEFAULT_LIMIT}, at most ${TOOL_SEARCH_MAX_LIMIT}).`,
          ),
      }),
    },
    async (args) =>
      run(async () => {
        const found = rankTools(
          tools(),
          args.query,
          args.limit ?? TOOL_SEARCH_DEFAULT_LIMIT,
        );
        return {
          query: args.query,
          tools: found.map((tool) => {
            const hint = hints(tool.name);
            return {
              name: tool.name,
              summary: summaryOf(tool.description),
              readOnly: hint.readOnlyHint,
              destructive: hint.destructiveHint,
            };
          }),
        };
      }),
  );
}
