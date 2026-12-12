import { z } from "zod";

// Who can do which work (People app): read only. This file is kept
// byte-identical in apps/api/src/mcp/people-skill-tools.ts (the HTTP MCP
// server) and packages/mcp/src/tools/people-skill-tools.ts (the stdio
// package); it depends on zod only.
//
// The answer holds names, skills, levels and last days. No profile, contact,
// absence, note or certificate leaves through it, whatever the API adds: it
// is built from the named fields below. No tool gives or takes away a skill.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type PeopleSkillToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type PeopleSkillToolAdapters<Result> = {
  register: PeopleSkillToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Matrix = {
  skills?: { id: string; name: string }[];
  people?: {
    id: string;
    name: string;
    skills: {
      skillId: string;
      level: number;
      expiresOn: string | null;
      state: string;
    }[];
  }[];
  truncated?: boolean;
};

const id = z.string().trim().min(1).max(64);

export function registerPeopleSkillTools<Result>({
  register,
  client,
  run,
}: PeopleSkillToolAdapters<Result>) {
  register(
    "list_people_skills",
    {
      description:
        "Who can do which work: people with their skills, each with a level (1 in training, 2 works alone, 3 can train others), the last day it counts (expiresOn, null for good) and a state (valid, expiring or expired). Name a skill to list only the people who have it. Returns names only, no other personal details. Needs skill:read; the People app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        skill: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe("Part of a skill's name"),
        departmentId: id
          .optional()
          .describe("This department and the ones inside it"),
        workCenterId: id
          .optional()
          .describe("People who usually work at this work center"),
      }),
    },
    async ({ workspaceId, skill, ...filters }) =>
      run(async () => {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(filters)) {
          if (value) query.set(key, value);
        }
        const matrix = (await client.json(
          `/api/people/${encodeURIComponent(workspaceId)}/skills/matrix${query.size > 0 ? `?${query}` : ""}`,
          { method: "GET" },
        )) as Matrix;
        const wanted = skill?.toLowerCase();
        const names = new Map(
          (matrix.skills ?? [])
            .filter(
              ({ name }) => !wanted || name.toLowerCase().includes(wanted),
            )
            .map(({ id: skillId, name }) => [skillId, name]),
        );
        const people = (matrix.people ?? []).map((person) => ({
          id: person.id,
          name: person.name,
          skills: person.skills.flatMap((held) => {
            const name = names.get(held.skillId);
            return name
              ? [
                  {
                    id: held.skillId,
                    name,
                    level: held.level,
                    expiresOn: held.expiresOn,
                    state: held.state,
                  },
                ]
              : [];
          }),
        }));
        return {
          skills: [...names].map(([skillId, name]) => ({ id: skillId, name })),
          people: people.filter((person) => person.skills.length > 0),
          truncated: matrix.truncated === true,
        };
      }),
  );
}
