import { HTTPException } from "hono/http-exception";
import { aiCompleteJson, aiStream } from "../ai/gateway";
import { buildSystemPrompt, wrapUntrusted } from "../ai/prompt";
import { userLocale } from "../ai-translate/locale";
import { z } from "../openapi";
import { getSuggestion, listSuggestions } from "../suggestion/service";
import { answerJsonSchema, readAnswer } from "./answer";
import { scrubText, workspaceNames } from "./scrub";

// The suggestion box for reviewers: open ideas sorted into groups, and a
// first answer to one idea. The model gets titles and texts only. Who sent
// an idea, when, and whether it was anonymous never leave this file: not to
// the model, not in the answer, not in a log. Names of members are taken out
// of every idea alike, so nothing marks the anonymous ones.

export const MAX_IDEAS = 80;
const IDEA_CHARS = 700;
const MAX_GROUPS = 12;

type Idea = { id: string; title: string; body: string | null };
type Caller = { workspaceId: string; userId: string };

/** Pure: the ideas as the model sees them, and what each reference means. */
export function ideaLines(
  ideas: readonly Idea[],
  names: readonly string[],
): { refs: Map<string, string>; text: string } {
  // By title: the order of arrival says something about who sent what.
  const sorted = [...ideas].sort(
    (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
  );
  const refs = new Map(
    sorted.map((idea, index) => [`I${index + 1}`, idea.id] as const),
  );
  const text = sorted
    .map((idea, index) => {
      const body = idea.body?.replace(/\s+/g, " ").trim();
      const full = body ? `${idea.title}: ${body}` : idea.title;
      return `I${index + 1} ${scrubText(full, names).slice(0, IDEA_CHARS)}`;
    })
    .join("\n");
  return { refs, text };
}

const GROUP_INSTRUCTIONS = `You help a team sort its suggestion box. Each line of the user message is one idea: a reference (I1, I2, …) and its text.
- Put ideas that ask for the same thing, or for something one decision could settle, in one group. A group has at least two ideas.
- Leave an idea out when it fits no group. Never force one.
- "title": the group's subject in at most eight words. "summary": one sentence with what the ideas ask for together, from their texts only.
- "sure": false when you doubt that the ideas belong together.
- Never guess or say who wrote an idea.`;

const groupSchema = z.object({
  groups: z.array(
    z.object({
      title: z.string(),
      summary: z.string(),
      ideas: z.array(z.string()),
      sure: z.boolean(),
    }),
  ),
});
const GROUP_JSON = answerJsonSchema(groupSchema);

/** Pure: only known ideas, each once, and only groups of two or more. */
export function resolveIdeaGroups(
  value: unknown,
  refs: ReadonlyMap<string, string>,
) {
  const answer = readAnswer(groupSchema, value);
  const used = new Set<string>();
  return answer.groups.slice(0, MAX_GROUPS).flatMap((group) => {
    const ids = [...new Set(group.ideas)].flatMap((ref) => {
      const id = refs.get(ref.trim().toUpperCase());
      return id && !used.has(id) ? [id] : [];
    });
    const title = group.title.replace(/\s+/g, " ").trim().slice(0, 120);
    if (ids.length < 2 || !title) return [];
    for (const id of ids) used.add(id);
    return [
      {
        title,
        summary: group.summary.replace(/\s+/g, " ").trim().slice(0, 400),
        ideaIds: ids,
        sure: group.sure,
      },
    ];
  });
}

export async function groupIdeas(caller: Caller, locale: string | undefined) {
  const { suggestions } = await listSuggestions(
    caller,
    { scope: "all", status: "open" },
    [],
  );
  const ideas = suggestions.slice(0, MAX_IDEAS);
  if (ideas.length < 3) {
    throw new HTTPException(422, {
      message: "There are too few open ideas to sort",
    });
  }
  const { refs, text } = ideaLines(
    ideas,
    await workspaceNames(caller.workspaceId),
  );
  const { value } = await aiCompleteJson<unknown>({
    ...caller,
    feature: "people_assist",
    tier: "balanced",
    system: buildSystemPrompt({
      instructions: GROUP_INSTRUCTIONS,
      locale: locale ?? (await userLocale(caller.userId)),
    }),
    messages: [
      {
        role: "user",
        content: `Sort these ideas into groups.\n\n${wrapUntrusted({ source: "suggestion box", text, maxChars: MAX_IDEAS * (IDEA_CHARS + 10) })}`,
      },
    ],
    jsonSchema: GROUP_JSON,
    maxTokens: 3_000,
    effort: "low",
  });
  const groups = resolveIdeaGroups(value, refs);
  return {
    groups,
    read: ideas.length,
    leftOut: suggestions.length - ideas.length,
  };
}

const ANSWER_INSTRUCTIONS = `You draft a reply to an idea from a company's suggestion box. A reviewer reads it, changes it and sends it.
- Write in the language of the idea, two to five short sentences, warm and direct, speaking to the person as "you".
- Say thank you for the concrete idea, then what the reviewer's points say will happen, or that it will not and why.
- Without points, write a neutral reply: thanks, what was understood, and that it will be looked at. Decide nothing and promise nothing.
- Use only the idea and the points. Never invent a decision, a date, a cost or a person.
- Never guess or hint at who wrote the idea, their team, shift or role, even when the text gives clues. No name in the greeting.
- "[name]" stands for a name left out on purpose: write around it.
- Output only the reply.`;

export async function draftIdeaAnswer(
  caller: Caller,
  suggestionId: string,
  input: { points?: string; locale?: string },
) {
  // The route asked for suggestion:manage, so any idea may be read.
  const idea = await getSuggestion(caller, suggestionId, true, []);
  const names = await workspaceNames(caller.workspaceId);
  const text = scrubText([idea.title, idea.body ?? ""].join("\n"), names);
  // A reviewer may type a name here too; it is no business of the model's.
  const points = input.points?.trim()
    ? scrubText(input.points.trim(), names)
    : null;
  return aiStream({
    workspaceId: caller.workspaceId,
    userId: caller.userId,
    feature: "people_assist",
    tier: "fast",
    system: buildSystemPrompt({
      instructions: ANSWER_INSTRUCTIONS,
      locale: input.locale ?? (await userLocale(caller.userId)),
      extra: ["The reply's language is the language of the idea."],
    }),
    messages: [
      {
        role: "user",
        content: `Draft the reply.\n${points ? `The reviewer's points: ${points}` : "The reviewer gave no points."}\n\n${wrapUntrusted({ source: "idea", text, maxChars: 6_000 })}`,
      },
    ],
    maxTokens: 700,
    effort: "low",
  });
}
