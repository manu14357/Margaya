import { z } from "zod";

// Work instruction tool (Production app), read only. This file is kept
// byte-identical in apps/api/src/mcp/work-instruction-tools.ts (the HTTP MCP
// server) and packages/mcp/src/tools/work-instruction-tools.ts (the stdio
// package); it depends on zod only.
//
// Answers are built from the named fields below, so a new field of the API
// stays out until it is added here.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type WorkInstructionToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type WorkInstructionToolAdapters<Result> = {
  register: WorkInstructionToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);

const INSTRUCTION_FIELDS = [
  "id",
  "number",
  "name",
  "description",
  "status",
  "item",
] as const;
const VERSION_FIELDS = [
  "id",
  "version",
  "status",
  "note",
  "stepCount",
  "publishedAt",
] as const;
const STEP_FIELDS = [
  "id",
  "title",
  "content",
  "videoUrl",
  "checkKind",
  "checkLabel",
  "required",
  "min",
  "max",
  "unit",
  "options",
] as const;

const asJson = (value: unknown): Json =>
  value !== null && typeof value === "object" ? (value as Json) : {};
const asList = (value: unknown): Json[] =>
  Array.isArray(value) ? value.map(asJson) : [];
const pick = (value: unknown, fields: readonly string[]): Json =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const found = asJson(value)[field];
      return found === undefined ? [] : [[field, found]];
    }),
  );

export function registerWorkInstructionTools<Result>({
  register,
  client,
  run,
}: WorkInstructionToolAdapters<Result>) {
  register(
    "get_work_instruction",
    {
      description:
        "One work instruction by ID or by its number (such as WI-00012): its name, item, versions, and the steps of the published version in order, each with its text as markdown, the names of its photos and files, a video address, and the check to answer (pass_fail, number with limits, text, photo or list) and whether it is required. Name a versionId to read another version. Needs work_instruction:read; the Production app must be on.",
      inputSchema: z
        .object({
          workspaceId: id,
          instructionId: id.optional(),
          number: z
            .string()
            .trim()
            .min(1)
            .max(64)
            .optional()
            .describe("The number instead of the ID, such as WI-00012"),
          versionId: id
            .optional()
            .describe("A version from `versions`; the published one if unsaid"),
        })
        .refine((value) => value.instructionId || value.number, {
          message: "Give an instructionId or a number",
        }),
    },
    async ({ workspaceId, instructionId, number, versionId }) =>
      run(async () => {
        const base = `/api/work-instructions/${encodeURIComponent(workspaceId)}/instructions`;
        const get = async (path: string) =>
          asJson(await client.json(`${base}${path}`, { method: "GET" }));
        let found = instructionId;
        if (!found && number) {
          const wanted = number.toLowerCase();
          for (const status of ["", "&status=archived"]) {
            const page = await get(
              `?q=${encodeURIComponent(number)}&limit=100${status}`,
            );
            found = asList(page.instructions)
              .filter((row) => String(row.number).toLowerCase() === wanted)
              .map((row) => String(row.id))[0];
            if (found) break;
          }
          if (!found) {
            throw new Error(`No work instruction has the number ${number}`);
          }
        }
        const one = `/${encodeURIComponent(found ?? "")}`;
        const instruction = await get(one);
        const versions = asList(instruction.versions);
        const shown =
          versionId ??
          versions.find((version) => version.status === "published")?.id;
        const version = shown
          ? await get(`${one}/versions/${encodeURIComponent(String(shown))}`)
          : null;
        return {
          ...pick(instruction, INSTRUCTION_FIELDS),
          versions: versions.map((row) => pick(row, VERSION_FIELDS)),
          version: version && {
            ...pick(version, ["id", "version", "status", "note"]),
            steps: asList(version.steps).map((step, index) => ({
              number: index + 1,
              ...pick(step, STEP_FIELDS),
              media: asList(step.media).map((media) => ({
                ...pick(media, ["kind", "caption"]),
                fileName: asJson(media.file).fileName,
              })),
            })),
          },
        };
      }),
  );
}
